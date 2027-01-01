import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { createHash } from "node:crypto";
import { keepConsumer, readDeadLetters } from "@hamsu/shared";
import { createPublisher, outboxSender, startConsumer } from "../../src/infra/amqp";
import { getPool } from "../../src/infra/db";
import { enqueueEvent, publishPending, type Envelope } from "../../src/infra/outbox";
import { test } from "../harness";

test("event consumer, real broker: a channel closed from outside is replaced by one consumer and the next event is handled", async () => {
  // A check that cannot run is a failure, not a pass.
  assert.ok(process.env.RABBITMQ_URL, "RABBITMQ_URL is required: this test needs a real broker");
  const run = randomUUID();
  const inbox = `competition-service.inbox.test-${run}`;
  const eventType = `test.reconnect.${run}`;
  const savedTtl = process.env.EVENT_DEDUP_TTL_SECONDS;
  process.env.EVENT_DEDUP_TTL_SECONDS = "600";
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const connection = await require("amqplib").connect(process.env.RABBITMQ_URL);
  const admin = await connection.createChannel();
  admin.on("error", () => undefined);
  connection.on("error", () => undefined);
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
  const errors: string[] = [];
  let starts = 0;
  let closed = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let consumerChannel: any = null;
  // The same keeper and the same consumer the worker uses, on a queue of this test.
  const stop = keepConsumer(
    (onClosed) => {
      starts++;
      return startConsumer({
        queue: inbox, bindings: [eventType], maxDeliveries: 5,
        handlers: { [eventType]: async (envelope) => { handled.push(envelope.event_id); } },
        onClosed: () => { closed++; onClosed(); },
        onChannel: (channel) => { consumerChannel = channel; },
      });
    },
    (err) => errors.push(err.message),
    100,
  );
  try {
    // The consumer creates the queue itself, so a look can come first. The broker answers a lookup of a
    // missing queue with 404 and closes the channel it was asked on: each look uses a channel of its own,
    // and "no such queue yet" counts as no consumer. Any other answer still fails the test.
    const consumers = async (): Promise<number> => {
      const look = await connection.createChannel();
      look.on("error", () => undefined);
      try {
        const count = (await look.checkQueue(inbox)).consumerCount as number;
        await look.close().catch(() => undefined);
        return count;
      } catch (err) {
        if ((err as { code?: number }).code === 404) return 0;
        throw err;
      }
    };
    await until("the consumer has started", () => consumerChannel !== null && starts === 1);
    await until("the consumer is on the queue", async () => (await consumers()) === 1);
    const a = event();
    await publisher.publish(a);
    await until("the first event is handled", () => handled.includes(a.event_id));

    // The broker closes the channel (a lookup of a queue that does not exist is answered with a channel close).
    await consumerChannel.checkQueue(`missing-${run}`).then(() => assert.fail("the lookup should fail"), () => undefined);
    await until("the consumer notices the closed channel", () => closed === 1);
    await until("one new consumer is on the queue", async () => starts === 2 && (await consumers()) === 1);
    const b = event();
    await publisher.publish(b);
    await until("an event after the channel close is handled", () => handled.includes(b.event_id));
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.deepEqual([starts, await consumers(), rejections, errors], [2, 1, [], []]);
  } finally {
    await stop().catch(() => undefined);
    process.off("unhandledRejection", onRejection);
    await publisher.close();
    for (const queue of [inbox, `${inbox}.dlq`]) await admin.deleteQueue(queue).catch(() => undefined);
    await connection.close().catch(() => undefined);
    if (savedTtl === undefined) delete process.env.EVENT_DEDUP_TTL_SECONDS; else process.env.EVENT_DEDUP_TTL_SECONDS = savedTtl;
  }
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
  const inbox = `competition-service.inbox.test-${run}`;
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
    // Rows other tests left pending are set aside: one of a kind no queue is bound for would hold back everything behind it.
    await getPool().query("UPDATE outbox_message SET status = 'published', published_at = clock_timestamp() WHERE status = 'pending'");
    await enqueueEvent(getPool(), { aggregateId: randomUUID(), eventType, payload: { n: "first" } });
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

test("outbox: one sender at a time; a second pass during a first sends nothing, so no newer event overtakes an older one", async () => {
  await getPool().query("UPDATE outbox_message SET status = 'published', published_at = clock_timestamp() WHERE status = 'pending'");
  const aggregateId = randomUUID();
  const [first, second] = [`test.senders.first.${aggregateId}`, `test.senders.second.${aggregateId}`];
  for (const eventType of [first, second]) await enqueueEvent(getPool(), { aggregateId, eventType, payload: {} });
  const sent: string[] = [];
  let entered = () => undefined as void;
  let release = () => undefined as void;
  const isIn = new Promise<void>((resolve) => { entered = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  // The first sender is held while it sends the older event, as during a slow confirmation.
  const running = publishPending(async (envelope) => {
    if (envelope.event_type === first) {
      entered();
      await gate;
    }
    sent.push(`one:${envelope.event_type}`);
  });
  await isIn;
  // A second instance, or an overlapping pass: it would skip the held row and send the newer event.
  assert.equal(await publishPending(async (envelope) => { sent.push(`two:${envelope.event_type}`); }), 0);
  assert.deepEqual(sent, []);
  release();
  assert.equal(await running, 2);
  assert.deepEqual(sent, [`one:${first}`, `one:${second}`]);
});

test("outbox sender, real broker: an event no queue is bound for is not marked sent and holds back the event behind it; once a queue is bound both go out in their order", async () => {
  assert.ok(process.env.RABBITMQ_URL, "RABBITMQ_URL is required: this test needs a real broker");
  const run = randomUUID();
  const [lonely, bound] = [`test.unbound.${run}`, `test.bound.${run}`];
  const inbox = `competition-service.inbox.test-${run}`;
  const late = `test-late-${run}`;
  const savedTtl = process.env.EVENT_DEDUP_TTL_SECONDS;
  process.env.EVENT_DEDUP_TTL_SECONDS = "600";
  const handled: string[] = [];
  const stopConsumer = await startConsumer({
    queue: inbox, bindings: [bound], maxDeliveries: 5,
    handlers: { [bound]: async (envelope) => { handled.push(envelope.event_type); } },
  });
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const connection = await require("amqplib").connect(process.env.RABBITMQ_URL);
  const admin = await connection.createChannel();
  const sender = outboxSender(`test sender ${run}`, { pollMs: 50 });
  const failures: string[] = [];
  const tick = () => sender.tick().catch((err: Error) => { failures.push(String(err.message)); });
  const row = async (eventType: string) =>
    (await getPool().query("SELECT status, last_error, published_at FROM outbox_message WHERE event_type = $1", [eventType])).rows[0];
  try {
    await getPool().query("UPDATE outbox_message SET status = 'published', published_at = clock_timestamp() WHERE status = 'pending'");
    await enqueueEvent(getPool(), { aggregateId: randomUUID(), eventType: lonely, payload: {} });
    await enqueueEvent(getPool(), { aggregateId: randomUUID(), eventType: bound, payload: {} });
    for (let i = 0; i < 20; i++) {
      await tick();
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.ok(failures.length >= 1 && failures.every((f) => /no queue is bound/.test(f)), `failures: ${failures.join(" | ")}`);
    const [a, b] = [await row(lonely), await row(bound)];
    // The broker confirmed the first event and kept it nowhere: it is not sent, and nothing overtakes it.
    assert.deepEqual([a.status, /no queue is bound/.test(a.last_error), b.status, handled], ["pending", true, "pending", []]);

    await admin.assertQueue(late, { durable: false });
    await admin.bindQueue(late, "hamsu.domain", lonely);
    for (let i = 0; i < 300 && handled.length === 0; i++) {
      await tick();
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const [sentA, sentB] = [await row(lonely), await row(bound)];
    assert.deepEqual([sentA.status, sentB.status, handled], ["published", "published", [bound]]);
    assert.ok(sentA.published_at <= sentB.published_at, "the older event was sent first");
    assert.equal((await admin.checkQueue(late)).messageCount, 1);
  } finally {
    await sender.close();
    await stopConsumer().catch(() => undefined);
    for (const queue of [late, inbox, `${inbox}.dlq`]) await admin.deleteQueue(queue).catch(() => undefined);
    await connection.close().catch(() => undefined);
    if (savedTtl === undefined) delete process.env.EVENT_DEDUP_TTL_SECONDS; else process.env.EVENT_DEDUP_TTL_SECONDS = savedTtl;
  }
});

test("dead letters, real broker: a reading names every event in order, shows no content and leaves the queue as it was", async () => {
  assert.ok(process.env.RABBITMQ_URL, "RABBITMQ_URL is required: this test needs a real broker");
  const source = `competition-service.inbox.test-${randomUUID()}`;
  const queue = `${source}.dlq`;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const amqp = require("amqplib");
  const connection = await amqp.connect(process.env.RABBITMQ_URL);
  connection.on("error", () => undefined);
  const admin = await connection.createConfirmChannel();
  admin.on("error", () => undefined);
  const access = { url: process.env.RABBITMQ_URL, exchange: "hamsu.domain", connect: amqp.connect };
  // The messages come back a moment after the reading closed its channel.
  const back = async (n: number) => {
    for (let i = 0; i < 100; i++) {
      if ((await admin.checkQueue(queue)).messageCount === n) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.fail(`the queue does not hold ${n} messages`);
  };
  const event = (type: string) => ({ event_id: randomUUID(), event_type: type, timestamp: "2027-01-01T10:00:00.000Z", aggregate_id: randomUUID(), payload: { note: "content-not-shown" } });
  const first = event("opportunity.published");
  const second = event("opportunity.cancelled");
  const bodies = [JSON.stringify(first), JSON.stringify(second), "not an event"];
  try {
    await admin.assertQueue(queue, { durable: true });
    assert.deepEqual(await readDeadLetters(access, queue), []);
    // The first one dies as a consumer's message does; the others are put there.
    await admin.assertQueue(source, { durable: true, arguments: { "x-dead-letter-exchange": "", "x-dead-letter-routing-key": queue } });
    admin.sendToQueue(source, Buffer.from(bodies[0]));
    await admin.waitForConfirms();
    const taken = await admin.get(source, { noAck: false });
    assert.ok(taken);
    admin.reject(taken, false);
    await back(1);
    for (const body of bodies.slice(1)) admin.sendToQueue(queue, Buffer.from(body));
    await admin.waitForConfirms();

    const letters = await readDeadLetters(access, queue);
    assert.deepEqual(letters.map((l) => [l.eventId, l.eventType, l.aggregateId, l.eventTime]), [
      [first.event_id, first.event_type, first.aggregate_id, first.timestamp],
      [second.event_id, second.event_type, second.aggregate_id, second.timestamp],
      [null, null, null, null],
    ]);
    assert.deepEqual(letters.map((l) => l.sha256), bodies.map((body) => createHash("sha256").update(body).digest("hex")));
    assert.deepEqual([letters[0].deadReason, letters[1].deadReason], ["rejected", null]);
    assert.ok(Math.abs(Date.parse(letters[0].deadAt ?? "") - Date.now()) < 300_000);
    assert.equal(JSON.stringify(letters).includes("content-not-shown"), false);

    await back(3);
    assert.deepEqual(await readDeadLetters(access, queue), letters);
    await back(3);
    await assert.rejects(readDeadLetters(access, queue, { max: 2 }), /DEAD_LETTERS_TOO_MANY/);
    await assert.rejects(readDeadLetters(access, source), /DEAD_LETTER_QUEUE_EXPECTED/);
    await assert.rejects(readDeadLetters(access, `missing-${randomUUID()}.dlq`), /DEAD_LETTER_QUEUE_ABSENT/);
    assert.equal((await admin.checkQueue(queue)).messageCount, 3);
    // A field that has not its form is not shown, whatever it holds, and a reading declares nothing.
    admin.sendToQueue(queue, Buffer.from(JSON.stringify({ event_id: "content-not-shown", event_type: "Content Not Shown", aggregate_id: 7, timestamp: "content-not-shown" })));
    await admin.waitForConfirms();
    await back(4);
    const exchange = `missing-${randomUUID()}`;
    const last = (await readDeadLetters({ ...access, exchange }, queue)).slice(-1)[0];
    assert.deepEqual([last.eventId, last.eventType, last.aggregateId, last.eventTime], [null, null, null, null]);
    const probe = await connection.createChannel();
    probe.on("error", () => undefined);
    await assert.rejects(probe.checkExchange(exchange));
    await back(4);
    await assert.rejects(readDeadLetters(access, queue, { readMs: -1 }), /DEAD_LETTERS_INCOMPLETE/);
    await back(4);
  } finally {
    for (const name of [source, queue]) await admin.deleteQueue(name).catch(() => undefined);
    await connection.close().catch(() => undefined);
  }
});
