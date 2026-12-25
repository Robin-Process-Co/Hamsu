import { closeBrokerConnection, dependencyUnavailable, eventPublisher, keepSender } from "@hamsu/shared";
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
  // A close the broker does not answer (a blocked connection) ends the socket after a few seconds.
  // Closed once, however often it is asked: a channel that closes asks again while a close is in progress.
  let closing: Promise<void> | null = null;
  const close = (channel: Channel | null = null) => (closing ??= closeBrokerConnection(connection, channel));
  try {
    const channel = await connection.createConfirmChannel();
    channel.on("error", () => undefined);
    await channel.assertExchange(EXCHANGE, "topic", { durable: true });
    return {
      channel,
      close: () => close(channel),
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

/**
 * Publisher for the outbox poller: persistent messages, confirmed by the broker and kept in a queue.
 * An event no queue is bound for, or one not confirmed in time, is a failure (`eventPublisher`).
 */
export async function createPublisher(connectionName?: string, confirmTimeoutMs?: number): Promise<{ publish: Publisher; close: () => Promise<void> }> {
  const { channel, close } = await openChannel(connectionName);
  return { publish: eventPublisher(channel, EXCHANGE, confirmTimeoutMs), close };
}

/**
 * Sends the pending outbox rows over one kept connection. `publishPending` throws when an event could
 * not be sent; the connection is then closed and a later pass opens a new one, after a wait that grows
 * while the failures last (`keepSender`). Kept open after a failure, a connection the broker has
 * closed would refuse every later event and nothing would be sent again until a restart.
 */
export function outboxSender(
  connectionName?: string,
  opts: { pollMs?: number; confirmTimeoutMs?: number } = {},
): { tick: () => Promise<void>; close: () => Promise<void> } {
  return keepSender(
    () => createPublisher(connectionName, opts.confirmTimeoutMs),
    (publisher) => publishPending(publisher.publish),
    { pollMs: opts.pollMs ?? Number(process.env.WORKER_POLL_MS || 500) },
  );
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
 * Durable consumer queue with a dead-letter queue (Decision D-065). An event its handler keeps
 * refusing is dead-lettered once it has been handed back more than `maxDeliveries` times, instead of
 * looping forever. An event that failed because Redis or the database could not be reached is not
 * handed back: it is tried again in place, as long as the outage lasts, so an outage dead-letters nothing.
 */
export async function startConsumer(opts: {
  queue: string;
  bindings: string[];
  handlers: Record<string, EventHandler>;
  maxDeliveries: number;
  /** Told about every failed delivery: event type and id and the error, never the payload. */
  onFailure?: (failure: { eventType: string | null; eventId: string | null; error: string; retriedInPlace: boolean }) => void;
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
  const pause = (ms: number) => new Promise<void>((resolve) => {
    if (gone || ms <= 0) return resolve();
    const done = () => {
      clearTimeout(timer);
      pauses.delete(done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    pauses.add(done);
  });
  // A retry in place always waits, also when the pause before a hand-back is switched off.
  const outageDelayMs = Math.max(delayMs, 1000);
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
      for (;;) {
        try {
          envelope ??= JSON.parse(message.content.toString("utf8")) as Envelope;
          const handler = opts.handlers[envelope.event_type];
          if (handler) await handleOnce(opts.queue, envelope, handler);
          settle(() => channel.ack(message));
          return;
        } catch (err) {
          const retriedInPlace = dependencyUnavailable(err);
          opts.onFailure?.({
            eventType: envelope?.event_type ?? null,
            eventId: envelope?.event_id ?? null,
            error: String((err as Error)?.message ?? err).slice(0, 300),
            retriedInPlace,
          });
          await pause(retriedInPlace ? outageDelayMs : delayMs);
          // On a closed channel the broker redelivers the message by itself, and the retry ends.
          if (!retriedInPlace || gone) {
            settle(() => channel.nack(message, false, true));
            return;
          }
        }
      }
    });
  } catch (err) {
    await close();
    throw err;
  }
  return close;
}
