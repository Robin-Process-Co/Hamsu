import type { Envelope, Publisher } from "./outbox";
import { redisCommand } from "./redis";

const EXCHANGE = "hamsu.domain";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Channel = any;

async function openChannel(connectionName?: string): Promise<{ channel: Channel; close: () => Promise<void>; onGone: (fn: () => void) => void }> {
  const url = process.env.RABBITMQ_URL;
  if (!url) throw new Error("RABBITMQ_URL missing");
  // Loaded lazily so unit tests never need a broker.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const amqp = require("amqplib");
  const connection = await amqp.connect(url, connectionName ? { clientProperties: { connection_name: connectionName } } : undefined);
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
  /**
   * Events that are held, not applied, while their handlers are switched off. They are never
   * acknowledged away: with `apply` false the parking queue is bound to their keys and this
   * queue is unbound from them, and a message of theirs still found in this queue is moved to
   * the parking queue. With `apply` true this queue is bound to their keys (list them in
   * `bindings`), the parking queue is unbound, and what it holds is applied by `handlers`.
   */
  held?: { keys: string[]; queue: string; apply: boolean };
  /** Told about a message of a type that has no handler and is not held. */
  onUnhandled?: (message: { eventType: string | null; eventId: string | null }) => void;
  /** Told once when the channel is gone (closed by the broker, a cancelled consumer, or `close`), so the caller can start again. */
  onClosed?: () => void;
  /** Shown by the broker for this connection. */
  connectionName?: string;
}): Promise<() => Promise<void>> {
  // Without its settings the consumer does not start, so events wait in the queue
  // instead of being dead-lettered for a reason that is not theirs.
  dedupTtlSeconds();
  const { channel, close, onGone } = await openChannel(opts.connectionName);
  let gone = false;
  onGone(() => {
    if (gone) return;
    gone = true;
    opts.onClosed?.();
  });
  // A failed declaration or binding closes its connection: a retry must not leave one open each time.
  try {
  const dlq = `${opts.queue}.dlq`;
  await channel.assertQueue(dlq, { durable: true });
  await channel.assertQueue(opts.queue, {
    durable: true,
    arguments: { "x-dead-letter-exchange": "", "x-dead-letter-routing-key": dlq, "x-queue-type": "quorum", "x-delivery-limit": opts.maxDeliveries },
  });
  const held = opts.held;
  if (held) {
    // The parking queue is declared in both positions, so that it exists before any publisher does.
    // Same limit and dead-letter queue as the inbox: a held message that keeps failing once it is applied
    // is dead-lettered instead of blocking the others. A queue's arguments cannot change after it is declared.
    await channel.assertQueue(held.queue, {
      durable: true,
      arguments: { "x-dead-letter-exchange": "", "x-dead-letter-routing-key": dlq, "x-queue-type": "quorum", "x-delivery-limit": opts.maxDeliveries },
    });
    // The new binding is made before the old one is removed: a message in between reaches both
    // queues and is applied once (`handleOnce`), never neither.
    if (held.apply) {
      for (const key of held.keys) await channel.bindQueue(opts.queue, EXCHANGE, key);
      for (const key of held.keys) await channel.unbindQueue(held.queue, EXCHANGE, key);
    } else {
      for (const key of held.keys) await channel.bindQueue(held.queue, EXCHANGE, key);
      for (const key of held.keys) await channel.unbindQueue(opts.queue, EXCHANGE, key);
    }
  }
  for (const key of opts.bindings) await channel.bindQueue(opts.queue, EXCHANGE, key);
  /** Moves a held message to the parking queue; resolves only when the broker has confirmed it. */
  const park = (message: { content: Buffer; properties?: { messageId?: string } }) =>
    new Promise<void>((resolve, reject) => {
      channel.sendToQueue(
        held!.queue, message.content,
        { persistent: true, contentType: "application/json", messageId: message.properties?.messageId },
        (err: Error | null) => (err ? reject(err) : resolve()),
      );
    });
  await channel.prefetch(1);
  // On a channel that has closed meanwhile, ack and nack throw. The broker redelivers what was not
  // acknowledged, so there is nothing to do; left uncaught, the rejection would end the process.
  const settle = (answer: () => void) => {
    try {
      answer();
    } catch {
      /* channel closed: the message is redelivered */
    }
  };
  const deliver = async (message: { content: Buffer; properties?: { messageId?: string } } | null) => {
    if (!message) {
      // The broker cancelled the consumer (its queue was removed, for example): the channel is closed so that the caller reconnects.
      await close();
      return;
    }
    let envelope: Envelope | null = null;
    try {
      envelope = JSON.parse(message.content.toString("utf8")) as Envelope;
      const handler = opts.handlers[envelope.event_type];
      if (handler) {
        // One marker per event for both queues, so a message that reached both is applied once.
        await handleOnce(opts.queue, envelope, handler);
      } else if (held && held.keys.includes(envelope.event_type)) {
        // A held event without a handler is never acknowledged away. Only this queue is consumed
        // while handlers are off, so the message is moved to the parking queue and only then acknowledged.
        await park(message);
      } else {
        // Intended for every other type: this queue receives only the keys it is bound to, so such a
        // message comes from a binding of an older version. It is reported, then acknowledged.
        opts.onUnhandled?.({ eventType: envelope.event_type ?? null, eventId: envelope.event_id ?? null });
      }
      settle(() => channel.ack(message));
    } catch (err) {
      opts.onFailure?.({
        eventType: envelope?.event_type ?? null,
        eventId: envelope?.event_id ?? null,
        error: String((err as Error)?.message ?? err).slice(0, 300),
      });
      settle(() => channel.nack(message, false, true));
    }
  };
  await channel.consume(opts.queue, deliver);
  if (held?.apply) await channel.consume(held.queue, deliver);
  } catch (err) {
    await close();
    throw err;
  }
  return close;
}

/**
 * Keeps one consumer connected. At most one connection attempt runs at a time; a consumer that
 * is gone is started again after `retryMs`; a close clears only its own handle, never a newer
 * one. The returned stop waits for an attempt in progress and closes what it produced.
 */
export function keepConsumer(
  start: (onClosed: () => void) => Promise<() => Promise<void>>,
  onError: (err: Error) => void,
  retryMs = 5000,
): () => Promise<void> {
  let stopped = false;
  let current: { close: () => Promise<void> } | null = null;
  let attempt: Promise<void> | null = null;
  const connect = (): Promise<void> => {
    if (stopped || current || attempt) return attempt ?? Promise.resolve();
    attempt = (async () => {
      let gone = false;
      const own: { close: () => Promise<void> } = { close: async () => undefined };
      try {
        own.close = await start(() => {
          gone = true;
          if (current === own) current = null;
        });
        // Stopped or already gone while it was starting: it is closed, not kept.
        if (stopped || gone) await own.close().catch(() => undefined);
        else current = own;
      } catch (err) {
        onError(err as Error);
      } finally {
        attempt = null;
      }
    })();
    return attempt;
  };
  void connect();
  const timer = setInterval(() => void connect(), retryMs);
  return async () => {
    stopped = true;
    clearInterval(timer);
    await attempt;
    const last = current;
    current = null;
    await last?.close().catch(() => undefined);
  };
}
