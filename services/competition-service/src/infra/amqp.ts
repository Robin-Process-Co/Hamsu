import { publishPending, type Envelope, type Publisher } from "./outbox";
import { redisCommand } from "./redis";

const EXCHANGE = "hamsu.domain";
const CONNECT_TIMEOUT_MS = 10_000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Channel = any;

async function openChannel(connectionName?: string): Promise<{ channel: Channel; close: () => Promise<void>; onGone: (fn: () => void) => void }> {
  const url = process.env.RABBITMQ_URL;
  if (!url) throw new Error("RABBITMQ_URL missing");
  // Loaded lazily so unit tests never need a broker.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const amqp = require("amqplib");
  // A connect that never answers would otherwise hang its caller, and a shutdown waiting for it.
  const connection = await amqp.connect(url, {
    timeout: CONNECT_TIMEOUT_MS,
    ...(connectionName ? { clientProperties: { connection_name: connectionName } } : {}),
  });
  // Without a listener an "error" event of the connection or the channel ends the process.
  connection.on("error", () => undefined);
  const close = async () => {
    await connection.close().catch(() => undefined);
  };
  try {
    const channel = await connection.createConfirmChannel();
    channel.on("error", () => undefined);
    await channel.assertExchange(EXCHANGE, "topic", { durable: true });
    return {
      channel,
      close: async () => {
        await channel.close().catch(() => undefined);
        await close();
      },
      onGone: (fn) => {
        channel.on("close", fn);
        connection.on("close", fn);
      },
    };
  } catch (err) {
    await close();
    throw err;
  }
}

/** Publisher for the outbox poller: persistent messages, broker-confirmed. */
export async function createPublisher(connectionName?: string): Promise<{ publish: Publisher; close: () => Promise<void> }> {
  const { channel, close } = await openChannel(connectionName);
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

/**
 * Sends the pending outbox rows over one kept connection. `publishPending` throws when an event could
 * not be sent; the connection is then closed and the next pass opens a new one. Kept open after a
 * failure, a connection the broker has closed would refuse every later event and nothing would be sent
 * again until a restart.
 */
export function outboxSender(connectionName?: string): { tick: () => Promise<void>; close: () => Promise<void> } {
  let publisher: { publish: Publisher; close: () => Promise<void> } | null = null;
  const close = async () => {
    const last = publisher;
    publisher = null;
    await last?.close().catch(() => undefined);
  };
  return {
    tick: async () => {
      try {
        publisher ??= await createPublisher(connectionName);
        await publishPending(publisher.publish);
      } catch (err) {
        await close();
        throw err;
      }
    },
    close,
  };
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
  /** Told once when the channel is gone (closed by the broker, a cancelled consumer, or `close`), so the caller can start again. */
  onClosed?: () => void;
  /** Shown by the broker for this connection. */
  connectionName?: string;
  /** Test seam only: hands out the channel, so that a test can make the broker close it. */
  onChannel?: (channel: Channel) => void;
}): Promise<() => Promise<void>> {
  // Without its settings the consumer does not start, so events wait in the queue
  // instead of being dead-lettered for a reason that is not theirs.
  dedupTtlSeconds();
  const delayMs = opts.redeliveryDelayMs ?? redeliveryDelayMs();
  const { channel, close, onGone } = await openChannel(opts.connectionName);
  let gone = false;
  // Pauses in progress. A closed channel ends them: its messages are redelivered by the broker anyway,
  // and a stop must not wait for a pause.
  const pauses = new Set<() => void>();
  const pause = () => new Promise<void>((resolve) => {
    if (gone || delayMs <= 0) return resolve();
    const done = () => {
      clearTimeout(timer);
      pauses.delete(done);
      resolve();
    };
    const timer = setTimeout(done, delayMs);
    pauses.add(done);
  });
  onGone(() => {
    if (gone) return;
    gone = true;
    for (const done of [...pauses]) done();
    // The broker may close the channel alone: its connection is closed too, or one would be left open each time.
    void close();
    opts.onClosed?.();
  });
  opts.onChannel?.(channel);
  // On a channel that has closed meanwhile, ack and nack throw. The broker redelivers what was not
  // acknowledged, so there is nothing to do; left uncaught, the rejection would end the process.
  const settle = (answer: () => void) => {
    try {
      answer();
    } catch {
      /* channel closed: the message is redelivered */
    }
  };
  // A failed declaration or binding closes its connection: a retry must not leave one open each time.
  try {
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
        // The broker cancelled the consumer (its queue was removed, for example): the channel is closed so that the caller reconnects.
        await close();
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
        settle(() => channel.nack(message, false, true));
      }
    });
  } catch (err) {
    await close();
    throw err;
  }
  return close;
}
