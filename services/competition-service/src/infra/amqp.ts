import { type BrokerAccess, closeBrokerConnection, type EventConsumerOptions, eventPublisher, keepSender, startEventConsumer } from "@hamsu/shared";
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

/** Broker access of the consumer. amqplib is loaded lazily so unit tests never need a broker. */
export function brokerAccess(): BrokerAccess {
  const url = process.env.RABBITMQ_URL;
  if (!url) throw new Error("RABBITMQ_URL missing");
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return { url, exchange: EXCHANGE, connect: (to, socketOptions) => require("amqplib").connect(to, socketOptions) };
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
 * The service's event consumer: the shared implementation (`startEventConsumer`), with this
 * service's broker access and its "apply once" marker.
 */
export async function startConsumer(
  opts: EventConsumerOptions<Envelope> & {
    /**
     * Event types whose handlers decide by their own PostgreSQL record whether an event was applied,
     * and are therefore run without the Redis marker. A marker would be wrong for them in one case:
     * a fact that this service lost while the marker survived could never be delivered again.
     */
    appliedByOwnRecord?: string[];
  },
): Promise<() => Promise<void>> {
  // Without its settings the consumer does not start, so events wait in the queue
  // instead of being dead-lettered for a reason that is not theirs.
  dedupTtlSeconds();
  const own = new Set(opts.appliedByOwnRecord ?? []);
  return startEventConsumer<Envelope>(
    brokerAccess(),
    (consumer, envelope, handler) => (own.has(envelope.event_type) ? handler(envelope) : handleOnce(consumer, envelope, handler)),
    opts,
  );
}
