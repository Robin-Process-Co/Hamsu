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
  // Without a listener an abruptly lost connection ends the process. Its channels are closed with it,
  // and that is where the loss is handled.
  connection.on("error", () => undefined);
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
 * Pause before a refused event is handed back to the broker. Without it the broker redelivers at once,
 * and an event that only waits for something outside its queue and a few seconds away (a
 * configuration version not served yet, a scheduled end, a database that is back in a moment) would
 * use up its delivery limit within a moment and be dead-lettered. It does not help an event that
 * waits for another event in the same queue: a refused event returns to the head of a quorum queue,
 * so the one behind it is not delivered before the first is dead-lettered. `EVENT_REDELIVERY_DELAY_MS`, 3000 when unset; the wait before dead-lettering is
 * about this value times the delivery limit. A value that is not a whole number of milliseconds
 * from 0 to 60000 stops the consumer from starting.
 */
export function redeliveryDelayMs(): number {
  const raw = process.env.EVENT_REDELIVERY_DELAY_MS;
  if (raw === undefined || raw === "") return 3000;
  // Digits only: Number(" ") is 0, and a blank value must not switch the pause off.
  const value = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(value) || value > 60_000) throw new Error("EVENT_REDELIVERY_DELAY_MS is not valid");
  return value;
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
  /** Pause before a refused event goes back to the broker; `redeliveryDelayMs()` when not given. */
  redeliveryDelayMs?: number;
  /**
   * Told once when the channel is gone without a stop (closed by the broker, a lost connection, a
   * cancelled consumer), with the reason when there is one, so the caller can log it and start again.
   */
  onClosed?: (reason: string | null) => void;
}): Promise<() => Promise<void>> {
  // Without its settings the consumer does not start, so events wait in the queue
  // instead of being dead-lettered for a reason that is not theirs.
  dedupTtlSeconds();
  const delayMs = opts.redeliveryDelayMs ?? redeliveryDelayMs();
  const { channel, close } = await openChannel();
  let reason: string | null = null;
  let stopped = false;
  // Pauses in progress. A stop ends them: the broker redelivers what was not acknowledged.
  const pauses = new Set<() => void>();
  const pause = () => new Promise<void>((resolve) => {
    if (stopped || delayMs <= 0) return resolve();
    const done = () => {
      clearTimeout(timer);
      pauses.delete(done);
      resolve();
    };
    const timer = setTimeout(done, delayMs);
    pauses.add(done);
  });
  // Without an "error" listener the event ends the process. The reason is kept for the caller's log.
  channel.on("error", (err: Error) => {
    reason = String(err?.message ?? err).slice(0, 300);
  });
  channel.on("close", () => {
    if (stopped) return;
    // Not a stop: the pauses end, the connection is closed so that none is left open, and the caller
    // is told. Swallowing this would leave the service running with no consumer.
    stopped = true;
    for (const done of [...pauses]) done();
    void close();
    opts.onClosed?.(reason);
  });
  // On a channel that has closed meanwhile, ack and nack throw. The broker redelivers what was not
  // acknowledged, so there is nothing to do; left uncaught, the rejection would end the process.
  const settle = (answer: () => void) => {
    try {
      answer();
    } catch {
      /* channel closed: the message is redelivered */
    }
  };
  const dlq = `${opts.queue}.dlq`;
  await channel.assertQueue(dlq, { durable: true });
  await channel.assertQueue(opts.queue, {
    durable: true,
    arguments: { "x-dead-letter-exchange": "", "x-dead-letter-routing-key": dlq, "x-queue-type": "quorum", "x-delivery-limit": opts.maxDeliveries },
  });
  for (const key of opts.bindings) await channel.bindQueue(opts.queue, EXCHANGE, key);
  await channel.prefetch(1);
  await channel.consume(opts.queue, async (message: { content: Buffer } | null) => {
    if (!message) {
      // The broker cancelled the consumer (its queue was removed, for example): closed, so the caller starts again.
      reason = "consumer cancelled by the broker";
      await channel.close().catch(() => undefined);
      return;
    }
    let envelope: Envelope | null = null;
    try {
      envelope = JSON.parse(message.content.toString("utf8")) as Envelope;
      const handler = opts.handlers[envelope.event_type];
      if (handler) await handleOnce(opts.queue, envelope, handler);
      settle(() => channel.ack(message));
    } catch (err) {
      opts.onFailure?.({
        eventType: envelope?.event_type ?? null,
        eventId: envelope?.event_id ?? null,
        error: String((err as Error)?.message ?? err).slice(0, 300),
      });
      await pause();
      // After a stop the channel is closed and the broker redelivers the message by itself.
      if (!stopped) settle(() => channel.nack(message, false, true));
    }
  });
  return async () => {
    stopped = true;
    for (const done of [...pauses]) done();
    await close();
  };
}
