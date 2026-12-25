import type { Publisher } from "./outbox";

const EXCHANGE = "hamsu.domain";

/** Publisher for the outbox poller: persistent messages, broker-confirmed (Decision D-065). */
export async function createPublisher(): Promise<{ publish: Publisher; close: () => Promise<void> }> {
  const url = process.env.RABBITMQ_URL;
  if (!url) throw new Error("RABBITMQ_URL missing");
  // Loaded lazily so unit tests never need a broker.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const amqp = require("amqplib");
  const connection = await amqp.connect(url);
  const channel = await connection.createConfirmChannel();
  await channel.assertExchange(EXCHANGE, "topic", { durable: true });
  const publish: Publisher = (envelope) =>
    new Promise<void>((resolve, reject) => {
      channel.publish(
        EXCHANGE,
        envelope.event_type,
        Buffer.from(JSON.stringify(envelope)),
        { persistent: true, contentType: "application/json", messageId: envelope.event_id },
        (err: Error | null) => (err ? reject(err) : resolve()),
      );
    });
  return {
    publish,
    close: async () => {
      await channel.close().catch(() => undefined);
      await connection.close().catch(() => undefined);
    },
  };
}
