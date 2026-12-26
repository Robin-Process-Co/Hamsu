import { closeBrokerConnection, eventPublisher } from "@hamsu/shared";
import type { Publisher } from "./outbox";

const EXCHANGE = "hamsu.domain";

const CONNECT_TIMEOUT_MS = 10_000;

/**
 * Publisher for the outbox poller (Decision D-065): persistent messages, confirmed by the broker and
 * kept in a queue. An event no queue is bound for, or one not confirmed in time, is a failure.
 */
export async function createPublisher(connectionName = "config-service sender"): Promise<{ publish: Publisher; close: () => Promise<void> }> {
  const url = process.env.RABBITMQ_URL;
  if (!url) throw new Error("RABBITMQ_URL missing");
  // amqplib is loaded lazily so unit tests never need a broker.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const amqp = require("amqplib");
  const connection = await amqp.connect(url, { timeout: CONNECT_TIMEOUT_MS, clientProperties: { connection_name: connectionName } });
  // Without a listener an "error" event of the connection or the channel ends the process.
  connection.on("error", () => undefined);
  try {
    const channel = await connection.createConfirmChannel();
    channel.on("error", () => undefined);
    await channel.assertExchange(EXCHANGE, "topic", { durable: true });
    return { publish: eventPublisher(channel, EXCHANGE), close: () => closeBrokerConnection(connection, channel) };
  } catch (err) {
    await closeBrokerConnection(connection, null);
    throw err;
  }
}
