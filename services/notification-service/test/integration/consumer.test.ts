/** Real RabbitMQ: routing to the dedicated queue and dead-lettering. */
import { strict as assert } from "assert";
import { randomUUID } from "crypto";
import { test } from "../harness";
import { syncEnvelope } from "../fixtures";
import { startAlertConsumer } from "../../src/infra/amqp";
import { parseSyncAlert } from "../../src/alerts/contract";

async function until(check: () => Promise<boolean> | boolean): Promise<void> {
  for (let i = 0; i < 100; i++) {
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
