import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { keepConsumer } from "@hamsu/shared";
import { createPublisher, startConsumer } from "../../src/infra/amqp";
import type { Envelope } from "../../src/infra/outbox";
import { test } from "../harness";

test("event consumer, real broker: one connection at a time; a connection closed from outside is replaced by one consumer; a closed channel ends no process; stop waits; a failed start leaves no connection", async () => {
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
  } finally {
    await stop?.().catch(() => undefined);
    process.off("unhandledRejection", onRejection);
    await publisher.close();
    for (const queue of [inbox, `${inbox}.dlq`]) await admin.deleteQueue(queue).catch(() => undefined);
    await connection.close().catch(() => undefined);
    if (savedTtl === undefined) delete process.env.EVENT_DEDUP_TTL_SECONDS; else process.env.EVENT_DEDUP_TTL_SECONDS = savedTtl;
  }
});
