import type { Envelope, Publisher } from "./outbox";
import { redisCommand } from "./redis";

const EXCHANGE = "hamsu.domain";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Channel = any;

async function openChannel(): Promise<{ channel: Channel; close: () => Promise<void> }> {
  const url = process.env.RABBITMQ_URL;
  if (!url) throw new Error("RABBITMQ_URL missing");
  // Loaded lazily so unit tests never need a broker.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const amqp = require("amqplib");
  const connection = await amqp.connect(url);
  const channel = await connection.createConfirmChannel();
  await channel.assertExchange(EXCHANGE, "topic", { durable: true });
  return {
    channel,
    close: async () => {
      await channel.close().catch(() => undefined);
      await connection.close().catch(() => undefined);
    },
  };
}

/** Publisher for the outbox poller: persistent messages, broker-confirmed. */
export async function createPublisher(): Promise<{ publish: Publisher; close: () => Promise<void> }> {
  const { channel, close } = await openChannel();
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
  return { publish, close };
}

export type EventHandler = (envelope: Envelope) => Promise<void>;

function dedupTtlSeconds(): number {
  const ttl = Number(process.env.EVENT_DEDUP_TTL_SECONDS);
  if (!Number.isInteger(ttl) || ttl <= 0) throw new Error("EVENT_DEDUP_TTL_SECONDS is not configured");
  return ttl;
}

/**
 * Applies an event once per consumer (Decisions D-062, D-065). Redis holds the processed
 * marker. Handlers are also written to be safe when repeated, because a crash between the
 * handler's commit and the marker write redelivers the event.
 */
export async function handleOnce(consumer: string, envelope: Envelope, handler: EventHandler): Promise<boolean> {
  const key = `evt:${consumer}:${envelope.event_id}`;
  const ttl = dedupTtlSeconds();
  if ((await redisCommand(["GET", key])) === "done") return false;
  await handler(envelope);
  await redisCommand(["SET", key, "done", "EX", String(ttl)]);
  return true;
}

/**
 * Durable consumer queue with a dead-letter queue (Decision D-065). A message that keeps
 * failing is dead-lettered after `maxDeliveries` attempts instead of looping forever.
 */
export async function startConsumer(opts: {
  queue: string;
  bindings: string[];
  handlers: Record<string, EventHandler>;
  maxDeliveries: number;
  /** Told about every failed delivery: event type and id and the error, never the payload. */
  onFailure?: (failure: { eventType: string | null; eventId: string | null; error: string }) => void;
}): Promise<() => Promise<void>> {
  // Without its settings the consumer does not start, so events wait in the queue
  // instead of being dead-lettered for a reason that is not theirs.
  dedupTtlSeconds();
  const { channel, close } = await openChannel();
  const dlq = `${opts.queue}.dlq`;
  await channel.assertQueue(dlq, { durable: true });
  await channel.assertQueue(opts.queue, {
    durable: true,
    arguments: { "x-dead-letter-exchange": "", "x-dead-letter-routing-key": dlq, "x-queue-type": "quorum", "x-delivery-limit": opts.maxDeliveries },
  });
  for (const key of opts.bindings) await channel.bindQueue(opts.queue, EXCHANGE, key);
  await channel.prefetch(1);
  await channel.consume(opts.queue, async (message: { content: Buffer } | null) => {
    if (!message) return;
    let envelope: Envelope | null = null;
    try {
      envelope = JSON.parse(message.content.toString("utf8")) as Envelope;
      const handler = opts.handlers[envelope.event_type];
      if (handler) await handleOnce(opts.queue, envelope, handler);
      channel.ack(message);
    } catch (err) {
      opts.onFailure?.({
        eventType: envelope?.event_type ?? null,
        eventId: envelope?.event_id ?? null,
        error: String((err as Error)?.message ?? err).slice(0, 300),
      });
      channel.nack(message, false, true);
    }
  });
  return close;
}
