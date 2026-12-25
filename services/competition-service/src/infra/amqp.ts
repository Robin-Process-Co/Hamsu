import { type BrokerAccess, type BrokerLimits, createEventPublisher, type EventConsumerOptions, startEventConsumer } from "@hamsu/shared";
import { publishPending, type Envelope, type Publisher } from "./outbox";
import { redisCommand } from "./redis";

const EXCHANGE = "hamsu.domain";

/** Broker access of this service. amqplib is loaded lazily so unit tests never need a broker. */
function access(): BrokerAccess {
  const url = process.env.RABBITMQ_URL;
  if (!url) throw new Error("RABBITMQ_URL missing");
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return { url, exchange: EXCHANGE, connect: (to, socketOptions) => require("amqplib").connect(to, socketOptions) };
}

/** Publisher for the outbox poller: persistent messages, broker-confirmed (shared implementation). */
export async function createPublisher(limits?: Partial<BrokerLimits>): Promise<{ publish: Publisher; close: () => Promise<void> }> {
  return createEventPublisher<Envelope>(access(), { limits });
}

/**
 * Sends the pending outbox rows over one kept publisher. The publisher replaces its own connection
 * after a failed or unconfirmed publish (`createEventPublisher`); a pass that fails throws, so the
 * worker logs it, and the rows stay pending for the next pass.
 */
export function outboxSender(connectionName?: string): { tick: () => Promise<void>; close: () => Promise<void> } {
  let publisher: { publish: Publisher; close: () => Promise<void> } | null = null;
  let opening: Promise<{ publish: Publisher; close: () => Promise<void> }> | null = null;
  return {
    tick: async () => {
      if (!publisher) {
        opening = createEventPublisher<Envelope>(access(), { connectionName });
        try {
          publisher = await opening;
        } finally {
          opening = null;
        }
      }
      await publishPending(publisher.publish);
    },
    close: async () => {
      // A connection attempt in progress is waited for and closed, so that none is left behind.
      const last = publisher ?? (await opening?.catch(() => null)) ?? null;
      publisher = null;
      await last?.close().catch(() => undefined);
    },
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
    access(),
    (consumer, envelope, handler) => (own.has(envelope.event_type) ? handler(envelope) : handleOnce(consumer, envelope, handler)),
    opts,
  );
}
