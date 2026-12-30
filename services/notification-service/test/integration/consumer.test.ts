/** Real RabbitMQ: routing to the dedicated queue and dead-lettering. */
import { strict as assert } from "assert";
import { randomUUID } from "crypto";
import { keepConsumer } from "@hamsu/shared";
import { test } from "../harness";
import { syncEnvelope } from "../fixtures";
import { startAlertConsumer } from "../../src/infra/amqp";
import { parseSyncAlert } from "../../src/alerts/contract";

async function until(check: () => Promise<boolean> | boolean, tries = 100): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Condition not reached");
}

test("only the three alerts arrive; a bad one is dead-lettered and a failed one retried", async () => {
  const url = process.env.RABBITMQ_URL;
  if (!url) throw new Error("RABBITMQ_URL is required");
  const amqp = require("amqplib");
  const connection = await amqp.connect(url);
  const channel = await connection.createConfirmChannel();
  const queue = `test.alerts.${randomUUID()}`;
  const seen: string[] = [];
  let failures = 1;
  const stop = await startAlertConsumer(url, async (envelope) => {
    const alert = parseSyncAlert(envelope);
    if (failures-- > 0) throw new Error("database away");
    seen.push(alert.eventType);
  }, { queue, retryPauseMs: 50 });
  try {
    const publish = (key: string, body: unknown) =>
      channel.publish("hamsu.domain", key, Buffer.from(JSON.stringify(body)), { persistent: true });
    publish("config.published", { event_type: "config.published" });
    publish("config.sync_stale", { event_type: "config.sync_stale", schema_version: 1 });
    publish("config.sync_blocked", syncEnvelope("config.sync_blocked"));
    await channel.waitForConfirms();
    await until(() => seen.length === 1);
    await until(async () => (await channel.checkQueue(`${queue}.dlq`)).messageCount === 1);
    assert.deepEqual(seen, ["config.sync_blocked"]);
  } finally {
    await stop();
    await channel.deleteQueue(queue);
    await channel.deleteQueue(`${queue}.dlq`);
    await connection.close();
  }
});

test("real broker: a connection closed while an alert is being handled ends no process, one new consumer takes over, stop leaves none", async () => {
  const url = process.env.RABBITMQ_URL;
  const management = process.env.RABBITMQ_MANAGEMENT_URL;
  // A check that cannot run is a failure, not a pass.
  if (!url || !management) throw new Error("RABBITMQ_URL and RABBITMQ_MANAGEMENT_URL are required");
  const broker = new URL(url);
  const authorization = `Basic ${Buffer.from(`${broker.username}:${broker.password}`).toString("base64")}`;
  const name = `test consumer ${randomUUID()}`;
  const listed = async () => {
    const res = await fetch(`${management}/api/connections`, { headers: { authorization } });
    assert.equal(res.status, 200);
    return ((await res.json()) as { name: string; user_provided_name?: string }[]).filter((c) => c.user_provided_name === name);
  };
  const amqp = require("amqplib");
  const connection = await amqp.connect(url);
  const channel = await connection.createConfirmChannel();
  const queue = `test.alerts.${randomUUID()}`;
  const rejections: unknown[] = [];
  const onRejection = (reason: unknown) => rejections.push(reason);
  process.on("unhandledRejection", onRejection);
  let entered = 0;
  let handled = 0;
  let release = () => undefined as void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let starts = 0;
  let closed = 0;
  let ready = false;
  const stop = keepConsumer(
    (onClosed) => {
      starts++;
      return startAlertConsumer(url, async () => {
        if (entered++ === 0) await held;
        handled++;
      }, { queue, retryPauseMs: 50, connectionName: name,
        onState: (connected) => { ready = connected; }, onClosed: () => { closed++; onClosed(); } });
    },
    () => undefined,
    100,
  );
  const publish = () => channel.publish("hamsu.domain", "config.sync_blocked", Buffer.from(JSON.stringify(syncEnvelope("config.sync_blocked"))), { persistent: true });
  const consumers = async () => (await channel.checkQueue(queue)).consumerCount as number;
  try {
    // The management listing is refreshed every few seconds.
    let connections: { name: string }[] = [];
    await until(async () => (connections = await listed()).length === 1, 300);
    // The connection is listed before the queue is bound, and an unroutable alert is confirmed and dropped.
    await until(() => ready);
    publish();
    await channel.waitForConfirms();
    await until(() => entered === 1);
    const removed = await fetch(`${management}/api/connections/${encodeURIComponent(connections[0].name)}`, { method: "DELETE", headers: { authorization } });
    assert.equal(removed.status, 204);
    await until(() => closed === 1, 300);
    release();
    // The unacknowledged alert comes again, to the one new consumer.
    await until(() => handled >= 2, 300);
    assert.deepEqual([starts, await consumers()], [2, 1]);
    assert.deepEqual(rejections, []);
    await stop();
    await until(async () => (await consumers()) === 0);
  } finally {
    release();
    await stop();
    process.off("unhandledRejection", onRejection);
    await channel.deleteQueue(queue);
    await channel.deleteQueue(`${queue}.dlq`);
    await connection.close();
  }
});

test("a consumer with its own keys gets those events only", async () => {
  const url = process.env.RABBITMQ_URL;
  if (!url) throw new Error("RABBITMQ_URL is required");
  const amqp = require("amqplib");
  const connection = await amqp.connect(url);
  const channel = await connection.createConfirmChannel();
  const queue = `test.market.${randomUUID()}`;
  const seen: unknown[] = [];
  const stop = await startAlertConsumer(url, async (envelope) => { seen.push(envelope); },
    { queue, keys: ["allocation.created"], onState: () => undefined });
  try {
    channel.publish("hamsu.domain", "config.sync_blocked", Buffer.from(JSON.stringify({ n: 1 })));
    channel.publish("hamsu.domain", "allocation.created", Buffer.from(JSON.stringify({ n: 2 })));
    await channel.waitForConfirms();
    await until(() => seen.length === 1);
    assert.deepEqual(seen, [{ n: 2 }]);
  } finally {
    await stop();
    await channel.deleteQueue(queue);
    await channel.deleteQueue(`${queue}.dlq`);
    await connection.close();
  }
});

test("a message that keeps failing is dead-lettered after the delivery limit", async () => {
  const url = process.env.RABBITMQ_URL;
  if (!url) throw new Error("RABBITMQ_URL is required");
  const amqp = require("amqplib");
  const connection = await amqp.connect(url);
  const channel = await connection.createConfirmChannel();
  const queue = `test.alerts.${randomUUID()}`;
  let calls = 0;
  const stop = await startAlertConsumer(url, async () => {
    calls++;
    throw new Error("database away");
  }, { queue, keys: ["allocation.created"], onState: () => undefined, retryPauseMs: 10, deliveryLimit: 3 });
  try {
    channel.publish("hamsu.domain", "allocation.created", Buffer.from(JSON.stringify({ n: 1 })), { persistent: true });
    await channel.waitForConfirms();
    await until(async () => (await channel.checkQueue(`${queue}.dlq`)).messageCount === 1);
    // The first delivery and the three that the limit allows.
    assert.equal(calls, 4);
  } finally {
    await stop();
    await channel.deleteQueue(queue);
    await channel.deleteQueue(`${queue}.dlq`);
    await connection.close();
  }
});
