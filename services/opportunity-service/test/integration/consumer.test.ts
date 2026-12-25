import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { createServer, connect as connectTcp, type Socket } from "node:net";
import { keepConsumer, redeliveryDelayMs } from "@hamsu/shared";
import { createPublisher, outboxSender, startConsumer } from "../../src/infra/amqp";
import { getPool, query } from "../../src/infra/db";
import { enqueueEvent, publishPending, type Envelope } from "../../src/infra/outbox";
import { test } from "../harness";

test("event consumer, real broker: one connection at a time; a connection closed from outside is replaced by one consumer; a closed channel ends no process; stop waits; a failed start leaves no connection; a broker that stops answering during declaration or connect holds neither the retry nor the shutdown", async () => {
  // A check that cannot run is a failure, not a pass.
  assert.ok(process.env.RABBITMQ_URL, "RABBITMQ_URL is required: this test needs a real broker");
  assert.ok(process.env.RABBITMQ_MANAGEMENT_URL, "RABBITMQ_MANAGEMENT_URL is required: the test closes a connection from outside");
  const broker = new URL(process.env.RABBITMQ_URL);
  const authorization = `Basic ${Buffer.from(`${decodeURIComponent(broker.username)}:${decodeURIComponent(broker.password)}`).toString("base64")}`;
  type Listed = { name: string; user_provided_name?: string };
  const connectionsNamed = async (name: string) => {
    const res = await fetch(`${process.env.RABBITMQ_MANAGEMENT_URL}/api/connections`, { headers: { authorization } });
    assert.equal(res.status, 200);
    return ((await res.json()) as Listed[]).filter((c) => c.user_provided_name === name);
  };
  const run = randomUUID();
  const inbox = `opportunity-service.inbox.test-${run}`;
  const eventType = `test.reconnect.${run}`;
  const name = `test consumer ${run}`;
  const savedTtl = process.env.EVENT_DEDUP_TTL_SECONDS;
  process.env.EVENT_DEDUP_TTL_SECONDS = "600";
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const connection = await require("amqplib").connect(process.env.RABBITMQ_URL);
  const admin = await connection.createChannel();
  admin.on("error", () => undefined);
  connection.on("error", () => undefined);
  // Declared here exactly as the consumer declares them, so that the queue can be inspected before the consumer is up.
  await admin.assertQueue(`${inbox}.dlq`, { durable: true });
  await admin.assertQueue(inbox, {
    durable: true,
    arguments: { "x-dead-letter-exchange": "", "x-dead-letter-routing-key": `${inbox}.dlq`, "x-queue-type": "quorum", "x-delivery-limit": 5 },
  });
  const consumers = async () => (await admin.checkQueue(inbox)).consumerCount as number;
  const until = async (what: string, check: () => Promise<boolean> | boolean, tries = 300) => {
    for (let i = 0; i < tries; i++) {
      if (await check()) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.fail(`timed out waiting for: ${what}`);
  };
  const rejections: unknown[] = [];
  const onRejection = (reason: unknown) => rejections.push(reason);
  process.on("unhandledRejection", onRejection);
  const publisher = await createPublisher();
  const event = (): Envelope => ({
    event_id: randomUUID(), event_type: eventType, timestamp: new Date().toISOString(), aggregate_id: randomUUID(),
    actor_id: "system", anonymous_alias: null, correlation_id: null, schema_version: 1, payload: {},
  });
  const handled: string[] = [];
  let hold: { id: string; entered: () => void; release: Promise<void> } | null = null;
  let starts = 0;
  let closed = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let consumerChannel: any = null;
  const errors: string[] = [];
  const start = (slowMs: number) => async (onClosed: () => void) => {
    starts++;
    // Slower than the retry interval: ticks arrive while this attempt is still running.
    await new Promise((resolve) => setTimeout(resolve, slowMs));
    return startConsumer({
      queue: inbox, connectionName: name, bindings: [eventType], maxDeliveries: 5,
      handlers: {
        [eventType]: async (envelope) => {
          if (hold && hold.id === envelope.event_id) {
            hold.entered();
            await hold.release;
          }
          handled.push(envelope.event_id);
        },
      },
      onClosed: () => { closed++; onClosed(); },
      onChannel: (channel) => { consumerChannel = channel; },
    });
  };
  let stop: (() => Promise<void>) | null = null;
  let frozen = false;
  const relay = createServer((client: Socket) => {
    const upstream = connectTcp(Number(broker.port || 5672), broker.hostname);
    const end = () => { client.destroy(); upstream.destroy(); };
    client.on("data", (chunk) => { if (!frozen) upstream.write(chunk); });
    upstream.on("data", (chunk) => { if (!frozen) client.write(chunk); });
    for (const socket of [client, upstream]) socket.on("close", end).on("error", end);
  });
  await new Promise<void>((resolve) => relay.listen(0, "127.0.0.1", resolve));
  const relayed = new URL(process.env.RABBITMQ_URL);
  relayed.hostname = "127.0.0.1";
  relayed.port = String((relay.address() as { port: number }).port);
  const directUrl = process.env.RABBITMQ_URL;
  try {
    // 1. A start slower than the retry interval still gives one attempt and one consumer.
    stop = keepConsumer(start(400), (err) => errors.push(err.message), 100);
    await until("the consumer is on the queue", async () => (await consumers()) === 1);
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.deepEqual([starts, await consumers()], [1, 1]);
    const a = event();
    await publisher.publish(a);
    await until("the first event is handled", () => handled.includes(a.event_id));

    // 2. The connection is closed from outside while a handler is running. Its acknowledgement then meets a
    //    closed channel; that must not become an unhandled rejection, which would end the process.
    const b = event();
    let release = () => undefined as void;
    const entered = new Promise<void>((resolve) => {
      hold = { id: b.event_id, entered: resolve, release: new Promise<void>((free) => { release = free; }) };
    });
    await publisher.publish(b);
    await entered;
    let listed: Listed[] = [];
    await until("the broker lists the consumer's connection", async () => (listed = await connectionsNamed(name)).length === 1);
    const removed = await fetch(`${process.env.RABBITMQ_MANAGEMENT_URL}/api/connections/${encodeURIComponent(listed[0].name)}`, { method: "DELETE", headers: { authorization } });
    assert.equal(removed.status, 204);
    await until("the consumer notices the closed connection", () => closed >= 1);
    release();

    // 3. Consumption resumes with exactly one consumer, and later events are handled.
    await until("a new consumer is on the queue", async () => starts === 2 && (await consumers()) === 1);
    const c = event();
    await publisher.publish(c);
    await until("an event after the reconnect is handled", () => handled.includes(c.event_id));
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.deepEqual([starts, await consumers()], [2, 1]);
    assert.ok(handled.includes(b.event_id));
    assert.deepEqual(rejections, []);
    assert.deepEqual(errors, []);

    // 3b. The broker closes the channel alone (a lookup of a queue that does not exist is answered with a
    //     channel close). The connection behind it is closed too, and one new consumer takes over.
    const closedBefore = closed;
    await consumerChannel.checkQueue(`missing-${run}`).then(() => assert.fail("the lookup should fail"), () => undefined);
    await until("the consumer notices the closed channel", () => closed === closedBefore + 1);
    await until("a new consumer is on the queue after the channel close", async () => starts === 3 && (await consumers()) === 1);
    const d = event();
    await publisher.publish(d);
    await until("an event after the channel close is handled", () => handled.includes(d.event_id));
    // The management listing is refreshed every few seconds: the old connection would still be listed if it were open.
    await new Promise((resolve) => setTimeout(resolve, 8000));
    assert.equal((await connectionsNamed(name)).length, 1, "exactly one connection of the consumer is open");
    assert.deepEqual([starts, await consumers(), rejections.length, errors.length], [3, 1, 0, 0]);

    // 4. Stop closes the consumer.
    await stop();
    stop = null;
    await until("the consumer has left the queue", async () => (await consumers()) === 0);

    // 5. Stop during a connection attempt waits for it and closes what it produced.
    const before = starts;
    const stopEarly = keepConsumer(start(600), (err) => errors.push(err.message), 100);
    await until("the attempt has begun", () => starts === before + 1);
    await stopEarly();
    await new Promise((resolve) => setTimeout(resolve, 800));
    assert.deepEqual([starts, await consumers()], [before + 1, 0]);

    // 6. A start that fails at a declaration (the queue exists with other arguments) leaves no connection behind.
    const clash = `opportunity-service.inbox.test-clash-${run}`;
    const clashName = `test clash ${run}`;
    await admin.assertQueue(clash, { durable: true });
    for (let i = 0; i < 3; i++) {
      await assert.rejects(startConsumer({ queue: clash, connectionName: clashName, bindings: [], handlers: {}, maxDeliveries: 5 }));
    }
    // The management listing is refreshed every few seconds: a connection left open would be listed by then.
    await new Promise((resolve) => setTimeout(resolve, 8000));
    assert.deepEqual(await connectionsNamed(clashName), []);
    await admin.deleteQueue(clash).catch(() => undefined);
    await admin.deleteQueue(`${clash}.dlq`).catch(() => undefined);
    assert.deepEqual(rejections, []);

    // The next steps reach the broker through a relay that can stop passing bytes in both directions
    // while it keeps every socket open: a broker that no longer answers.
    process.env.RABBITMQ_URL = relayed.toString();
    const limits = { connectMs: 3000, setupMs: 1500, closeMs: 500 };
    const viaRelay = (connectionName: string, onChannel?: () => void) => (onClosed: () => void, signal: AbortSignal) =>
      startConsumer({
        queue: inbox, connectionName, bindings: [eventType], maxDeliveries: 5, limits, signal, onClosed, onChannel,
        handlers: { [eventType]: async (envelope) => { handled.push(envelope.event_id); } },
      });

    // 7. The broker stops answering after the channel is open: the declaration is given up at its deadline, the
    //    connection is ended without the broker's answer, and the next attempt consumes.
    const stallName = `test stall ${run}`;
    const stallErrors: string[] = [];
    let freezeNext = true;
    const stopStalled = keepConsumer(
      viaRelay(stallName, () => { if (freezeNext) { freezeNext = false; frozen = true; } }),
      (err) => { stallErrors.push(err.message); frozen = false; },
      200,
    );
    await until("the stalled declaration is given up", () => stallErrors.length === 1);
    assert.match(stallErrors[0], /declaring the queues did not finish within 1500 ms/);
    await until("a consumer is on the queue after the stall", async () => (await consumers()) === 1);
    const e = event();
    await publisher.publish(e);
    await until("an event after the stall is handled", () => handled.includes(e.event_id));
    await new Promise((resolve) => setTimeout(resolve, 8000));
    assert.equal((await connectionsNamed(stallName)).length, 1, "the stalled connection is gone and one consumer is connected");
    assert.deepEqual(stallErrors.length, 1);
    // Stop may be asked twice; both wait for the same single close.
    await Promise.all([stopStalled(), stopStalled()]);
    await until("the consumer has left the queue after the stall", async () => (await consumers()) === 0);

    // 8. Shutdown while the declaration is stalled: stop does not wait for the broker.
    const lateName = `test late ${run}`;
    let declaring = false;
    const lateErrors: string[] = [];
    const stopDeclaring = keepConsumer(viaRelay(lateName, () => { frozen = true; declaring = true; }), (err) => lateErrors.push(err.message), 60_000);
    await until("the declaration has begun", () => declaring);
    let began = Date.now();
    await stopDeclaring();
    assert.ok(Date.now() - began < 4000, `stop during a stalled declaration took ${Date.now() - began} ms`);
    assert.equal(lateErrors.length, 1, "the abandoned start is reported once");

    // 9. Shutdown while the connection itself is being established against a broker that does not answer.
    const stopConnecting = keepConsumer(viaRelay(lateName), (err) => lateErrors.push(err.message), 60_000);
    await new Promise((resolve) => setTimeout(resolve, 300));
    began = Date.now();
    await stopConnecting();
    assert.ok(Date.now() - began < limits.connectMs + 2000, `stop during connect took ${Date.now() - began} ms`);
    assert.equal(lateErrors.length, 2);
    frozen = false;
    await new Promise((resolve) => setTimeout(resolve, 8000));
    assert.deepEqual([await connectionsNamed(lateName), await consumers()], [[], 0]);
    assert.deepEqual(rejections, []);

    // 10. The broker stays connected and stops confirming (as under a resource alarm): the publish of the outbox
    //     fails at its deadline, the pass ends with its transaction, the row stays pending, and the same row is
    //     delivered when the broker answers again. A second copy is allowed, a loss is not.
    await query("UPDATE outbox_message SET status = 'published', published_at = clock_timestamp() WHERE status = 'pending'");
    await admin.purgeQueue(inbox);
    const openConnections = async () => {
      const res = await fetch(`${process.env.RABBITMQ_MANAGEMENT_URL}/api/connections`, { headers: { authorization } });
      assert.equal(res.status, 200);
      return ((await res.json()) as Listed[]).length;
    };
    await new Promise((resolve) => setTimeout(resolve, 8000));
    const connectionsBefore = await openConnections();
    const slow = await createPublisher({ ...limits, publishMs: 1500 });
    try {
      const aggregateId = randomUUID();
      const eventId = await enqueueEvent(getPool(), { eventType, aggregateId, payload: {}, actorId: "system" });
      const row = async () => (await query<{ status: string; attempt_count: number; last_error: string | null }>(
        "SELECT status, attempt_count, last_error FROM outbox_message WHERE event_id = $1", [eventId],
      ))[0];
      frozen = true;
      began = Date.now();
      // The pass commits what it has, records the failure on the row and throws it to the worker.
      await assert.rejects(publishPending(slow.publish), /confirmation of a publish did not finish within 1500 ms/);
      const took = Date.now() - began;
      assert.ok(took >= 1400 && took < 6000, `the unconfirmed publish ended after ${took} ms`);
      // Read on another connection: the pass committed and holds no lock on the row.
      const waiting = await row();
      assert.deepEqual([waiting.status, waiting.attempt_count], ["pending", 1]);
      assert.match(String(waiting.last_error), /confirmation of a publish did not finish within 1500 ms/);
      await query("SELECT 1 FROM outbox_message WHERE event_id = $1 FOR UPDATE NOWAIT", [eventId]);
      assert.equal((await admin.checkQueue(inbox)).messageCount, 0);
      frozen = false;
      assert.equal(await publishPending(slow.publish), 1);
      assert.deepEqual([(await row()).status, (await row()).attempt_count], ["published", 2]);
      await until("the event is on the queue", async () => (await admin.checkQueue(inbox)).messageCount >= 1);
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const copies: string[] = [];
      for (let m = await admin.get(inbox, { noAck: true }); m; m = await admin.get(inbox, { noAck: true })) copies.push(m.properties.messageId);
      assert.ok(copies.length >= 1 && copies.length <= 2 && copies.every((id) => id === eventId), `copies on the queue: ${copies.join(",")}`);
    } finally {
      frozen = false;
      await slow.close();
    }
    // The connection given up at the deadline is gone at the broker too, and so is the one that replaced it.
    await new Promise((resolve) => setTimeout(resolve, 8000));
    assert.equal(await openConnections(), connectionsBefore, "no connection of the publisher is left at the broker");
    assert.deepEqual(rejections, []);
  } finally {
    await stop?.().catch(() => undefined);
    process.off("unhandledRejection", onRejection);
    process.env.RABBITMQ_URL = directUrl;
    frozen = false;
    relay.close();
    await publisher.close();
    for (const queue of [inbox, `${inbox}.dlq`]) await admin.deleteQueue(queue).catch(() => undefined);
    await connection.close().catch(() => undefined);
    if (savedTtl === undefined) delete process.env.EVENT_DEDUP_TTL_SECONDS; else process.env.EVENT_DEDUP_TTL_SECONDS = savedTtl;
  }
});

test("event consumer, real broker: a refused event is handed back after a pause, so a dependency of seconds is met before the delivery limit; without the pause it is dead-lettered; a stop does not wait for the pause", async () => {
  assert.ok(process.env.RABBITMQ_URL, "RABBITMQ_URL is required: this test needs a real broker");
  const savedTtl = process.env.EVENT_DEDUP_TTL_SECONDS;
  const savedDelay = process.env.EVENT_REDELIVERY_DELAY_MS;
  process.env.EVENT_DEDUP_TTL_SECONDS = "600";
  // The setting: 3000 ms when unset, refused when it is not a number of milliseconds in range.
  delete process.env.EVENT_REDELIVERY_DELAY_MS;
  assert.equal(redeliveryDelayMs(), 3000);
  for (const bad of ["abc", "-1", "1.5", "60001", " ", " 250", "1e3"]) {
    process.env.EVENT_REDELIVERY_DELAY_MS = bad;
    assert.throws(() => redeliveryDelayMs(), /EVENT_REDELIVERY_DELAY_MS/);
  }
  process.env.EVENT_REDELIVERY_DELAY_MS = "250";
  assert.equal(redeliveryDelayMs(), 250);
  delete process.env.EVENT_REDELIVERY_DELAY_MS;

  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const connection = await require("amqplib").connect(process.env.RABBITMQ_URL);
  const admin = await connection.createChannel();
  admin.on("error", () => undefined);
  connection.on("error", () => undefined);
  const publisher = await createPublisher();
  const queues: string[] = [];
  const stops: Array<() => Promise<void>> = [];
  const LIMIT = 5;
  const READY_AFTER_MS = 1500;
  const until = async (what: string, check: () => Promise<boolean> | boolean, tries = 200) => {
    for (let i = 0; i < tries; i++) {
      if (await check()) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.fail(`timed out waiting for: ${what}`);
  };
  /** One consumer whose handler refuses its event until `READY_AFTER_MS` after the first delivery. */
  const scenario = async (delayMs: number | undefined) => {
    const run = randomUUID();
    const inbox = `opportunity-service.inbox.test-${run}`;
    const eventType = `test.redelivery.${run}`;
    queues.push(inbox, `${inbox}.dlq`);
    const attempts: number[] = [];
    let applied = 0;
    const stop = await startConsumer({
      queue: inbox, bindings: [eventType], maxDeliveries: LIMIT, redeliveryDelayMs: delayMs,
      handlers: {
        [eventType]: async () => {
          attempts.push(Date.now());
          if (Date.now() - attempts[0] < READY_AFTER_MS) throw new Error("what this event depends on is not there yet");
          applied++;
        },
      },
    });
    stops.push(stop);
    const envelope: Envelope = {
      event_id: randomUUID(), event_type: eventType, timestamp: new Date().toISOString(), aggregate_id: randomUUID(),
      actor_id: "system", anonymous_alias: null, correlation_id: null, schema_version: 1, payload: {},
    };
    await publisher.publish(envelope);
    const deadLetters = async () => (await admin.checkQueue(`${inbox}.dlq`)).messageCount as number;
    const waiting = async () => (await admin.checkQueue(inbox)).messageCount as number;
    return { attempts, applied: () => applied, deadLetters, waiting, stop };
  };
  try {
    // Without a pause the broker redelivers at once: the limit is used up long before the dependency is met.
    const immediate = await scenario(0);
    await until("the event is dead-lettered without a pause", async () => (await immediate.deadLetters()) === 1);
    assert.equal(immediate.applied(), 0);
    assert.ok(immediate.attempts.length >= LIMIT, `deliveries: ${immediate.attempts.length}`);
    assert.ok(immediate.attempts[immediate.attempts.length - 1] - immediate.attempts[0] < READY_AFTER_MS, "the limit was reached before the dependency could be met");

    // With a pause of 500 ms the same event is applied on a later delivery and nothing is dead-lettered.
    const paused = await scenario(500);
    await until("the event is applied after its dependency is met", () => paused.applied() === 1);
    assert.ok(paused.attempts.length >= 3 && paused.attempts.length <= LIMIT, `deliveries: ${paused.attempts.length}`);
    for (let i = 1; i < paused.attempts.length; i++) {
      assert.ok(paused.attempts[i] - paused.attempts[i - 1] >= 450, `delivery ${i + 1} came ${paused.attempts[i] - paused.attempts[i - 1]} ms after the one before`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
    assert.deepEqual([paused.applied(), await paused.deadLetters(), await paused.waiting()], [1, 0, 0]);

    // A stop during a long pause returns promptly; the event was not acknowledged and stays in the queue.
    const stopping = await scenario(30_000);
    await until("the first delivery of the third event", () => stopping.attempts.length === 1);
    const before = Date.now();
    await stopping.stop();
    assert.ok(Date.now() - before < 5000, `the stop took ${Date.now() - before} ms`);
    await until("the unacknowledged event is back in its queue", async () => (await stopping.waiting()) === 1);
    assert.deepEqual([stopping.applied(), await stopping.deadLetters()], [0, 0]);
  } finally {
    for (const stop of stops) await stop().catch(() => undefined);
    await publisher.close();
    for (const queue of queues) await admin.deleteQueue(queue).catch(() => undefined);
    await connection.close().catch(() => undefined);
    if (savedTtl === undefined) delete process.env.EVENT_DEDUP_TTL_SECONDS; else process.env.EVENT_DEDUP_TTL_SECONDS = savedTtl;
    if (savedDelay === undefined) delete process.env.EVENT_REDELIVERY_DELAY_MS; else process.env.EVENT_REDELIVERY_DELAY_MS = savedDelay;
  }
});

test("event consumer, real broker: a refused event is handed back to the head of its queue, so an event behind it is not delivered before the first is dead-lettered", async () => {
  assert.ok(process.env.RABBITMQ_URL, "RABBITMQ_URL is required: this test needs a real broker");
  const savedTtl = process.env.EVENT_DEDUP_TTL_SECONDS;
  process.env.EVENT_DEDUP_TTL_SECONDS = "600";
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const connection = await require("amqplib").connect(process.env.RABBITMQ_URL);
  const admin = await connection.createChannel();
  admin.on("error", () => undefined);
  connection.on("error", () => undefined);
  const publisher = await createPublisher();
  const run = randomUUID();
  const inbox = `opportunity-service.inbox.test-${run}`;
  const [early, needed] = [`test.order.early.${run}`, `test.order.needed.${run}`];
  const LIMIT = 4;
  const seen: string[] = [];
  let neededApplied = false;
  let bothQueued: () => void = () => undefined;
  const queued = new Promise<void>((resolve) => { bothQueued = resolve; });
  const stop = await startConsumer({
    queue: inbox, bindings: [early, needed], maxDeliveries: LIMIT, redeliveryDelayMs: 200,
    handlers: {
      // Depends on the event behind it in the same queue.
      [early]: async () => {
        await queued;
        seen.push("early");
        if (!neededApplied) throw new Error("what this event depends on has not been applied");
      },
      [needed]: async () => {
        seen.push("needed");
        neededApplied = true;
      },
    },
  });
  const event = (eventType: string): Envelope => ({
    event_id: randomUUID(), event_type: eventType, timestamp: new Date().toISOString(), aggregate_id: randomUUID(),
    actor_id: "system", anonymous_alias: null, correlation_id: null, schema_version: 1, payload: {},
  });
  try {
    await publisher.publish(event(early));
    await publisher.publish(event(needed));
    bothQueued();
    for (let i = 0; i < 300 && !(neededApplied && (await admin.checkQueue(inbox)).messageCount === 0 && seen[seen.length - 1] === "needed"); i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const deadLetters = (await admin.checkQueue(`${inbox}.dlq`)).messageCount as number;
    // The pause does not help here: the event behind is only reached after the first is dead-lettered.
    assert.deepEqual({ seen: seen.join(","), deadLetters }, { seen: [...Array(seen.length - 1).fill("early"), "needed"].join(","), deadLetters: 1 });
    assert.ok(seen.length - 1 >= LIMIT, `deliveries of the first event: ${seen.length - 1}`);
  } finally {
    await stop().catch(() => undefined);
    await publisher.close();
    for (const queue of [inbox, `${inbox}.dlq`]) await admin.deleteQueue(queue).catch(() => undefined);
    await connection.close().catch(() => undefined);
    if (savedTtl === undefined) delete process.env.EVENT_DEDUP_TTL_SECONDS; else process.env.EVENT_DEDUP_TTL_SECONDS = savedTtl;
  }
});

test("outbox: when sending an event fails, no later event is sent before it; the next pass sends them in their order", async () => {
  const aggregateId = randomUUID();
  const [first, second] = [`test.outbox.first.${aggregateId}`, `test.outbox.second.${aggregateId}`];
  for (const eventType of [first, second]) await enqueueEvent(getPool(), { aggregateId, eventType, payload: {} });
  const sent: string[] = [];
  let failed = false;
  const publish = async (envelope: Envelope) => {
    if (envelope.aggregate_id !== aggregateId) return; // rows left by other tests
    if (envelope.event_type === first && !failed) {
      failed = true;
      throw new Error("the broker did not confirm");
    }
    sent.push(envelope.event_type);
  };
  await assert.rejects(publishPending(publish), /the broker did not confirm/);
  // The pass stops at the failure: the second event has not overtaken the first.
  assert.deepEqual([failed, sent], [true, []]);
  await publishPending(publish);
  assert.deepEqual(sent, [first, second]);
  // One sender only. With two at once the second skips the rows the first holds and can send a newer
  // event first; that is not covered here and nothing prevents it.
});

test("outbox sender, real broker: after its connection is closed from outside the next event still goes out, once, over a new connection", async () => {
  assert.ok(process.env.RABBITMQ_URL, "RABBITMQ_URL is required: this test needs a real broker");
  assert.ok(process.env.RABBITMQ_MANAGEMENT_URL, "RABBITMQ_MANAGEMENT_URL is required: the test closes a connection from outside");
  const broker = new URL(process.env.RABBITMQ_URL);
  const authorization = `Basic ${Buffer.from(`${decodeURIComponent(broker.username)}:${decodeURIComponent(broker.password)}`).toString("base64")}`;
  type Listed = { name: string; user_provided_name?: string };
  const run = randomUUID();
  const name = `test sender ${run}`;
  const connectionsNamed = async () => {
    const res = await fetch(`${process.env.RABBITMQ_MANAGEMENT_URL}/api/connections`, { headers: { authorization } });
    assert.equal(res.status, 200);
    return ((await res.json()) as Listed[]).filter((c) => c.user_provided_name === name);
  };
  const until = async (what: string, check: () => Promise<boolean> | boolean, tries = 300) => {
    for (let i = 0; i < tries; i++) {
      if (await check()) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.fail(`timed out waiting for: ${what}`);
  };
  const savedTtl = process.env.EVENT_DEDUP_TTL_SECONDS;
  process.env.EVENT_DEDUP_TTL_SECONDS = "600";
  const inbox = `opportunity-service.inbox.test-${run}`;
  const eventType = `test.sender.${run}`;
  const handled: string[] = [];
  const stopConsumer = await startConsumer({
    queue: inbox, bindings: [eventType], maxDeliveries: 5,
    handlers: { [eventType]: async (envelope) => { handled.push(String(envelope.payload.n)); } },
  });
  const sender = outboxSender(name);
  const failures: string[] = [];
  const tick = () => sender.tick().catch((err: Error) => { failures.push(String(err.message)); });
  const status = async (n: string) =>
    (await getPool().query("SELECT status FROM outbox_message WHERE event_type = $1 AND payload->>'n' = $2", [eventType, n])).rows[0]?.status;
  try {
    await enqueueEvent(getPool(), { aggregateId: randomUUID(), eventType, payload: { n: "first" } });
    // Rows other tests left pending go out first, a batch a pass.
    await until("the first event arrives", async () => {
      await tick();
      return handled.includes("first");
    }, 100);
    assert.deepEqual([failures, await status("first")], [[], "published"]);

    // The broker closes the sender's connection, as after a restart of the broker or a forced close.
    let listed: Listed[] = [];
    await until("the broker lists the sender's connection", async () => (listed = await connectionsNamed()).length === 1);
    const removed = await fetch(`${process.env.RABBITMQ_MANAGEMENT_URL}/api/connections/${encodeURIComponent(listed[0].name)}`, { method: "DELETE", headers: { authorization } });
    assert.equal(removed.status, 204);
    await new Promise((resolve) => setTimeout(resolve, 1000));

    await enqueueEvent(getPool(), { aggregateId: randomUUID(), eventType, payload: { n: "second" } });
    // The passes of the worker loop: the first one meets the closed connection and fails, a later one sends.
    await until("the second event arrives", async () => {
      await tick();
      return handled.includes("second");
    }, 100);
    // The publisher notices the closed connection by itself and opens a new one for the next event,
    // so a pass need not fail; what counts is that the event went out, once.
    assert.equal(await status("second"), "published");
    await new Promise((resolve) => setTimeout(resolve, 1000));
    assert.deepEqual(handled.filter((n) => n === "first" || n === "second").sort(), ["first", "second"]);
  } finally {
    await sender.close();
    await stopConsumer().catch(() => undefined);
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const connection = await require("amqplib").connect(process.env.RABBITMQ_URL);
    const admin = await connection.createChannel();
    for (const queue of [inbox, `${inbox}.dlq`]) await admin.deleteQueue(queue).catch(() => undefined);
    await connection.close().catch(() => undefined);
    if (savedTtl === undefined) delete process.env.EVENT_DEDUP_TTL_SECONDS; else process.env.EVENT_DEDUP_TTL_SECONDS = savedTtl;
  }
});
