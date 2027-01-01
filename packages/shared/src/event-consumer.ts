/**
 * The one event consumer and publisher of the services (Decisions D-062, D-065), on amqplib.
 *
 * The package has no broker dependency of its own: a service hands in amqplib's `connect`, its
 * broker address and its "apply once" function. Everything that talks to the broker is bounded
 * in time, and a connection is closed exactly once, however many paths ask for it.
 */

import { randomUUID } from "node:crypto";
import { dependencyUnavailable } from "./event-sender";

/** Rejects when `work` has not finished within `ms`. `work` itself goes on; the caller ends it by closing what it works on. */
export function withDeadline<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${what} did not finish within ${ms} ms`)), ms);
    work.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (err) => { clearTimeout(timer); reject(err); },
    );
  });
}

/**
 * A close that runs once: every call returns the same promise, so two paths that close the same
 * connection never overlap. `graceful` gets `ms`; after that `force` ends it without the peer's
 * answer. The promise never rejects.
 */
export function closeOnce(graceful: () => Promise<void>, ms: number, force: () => void): () => Promise<void> {
  let closing: Promise<void> | null = null;
  return () =>
    (closing ??= (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<"late">((resolve) => { timer = setTimeout(() => resolve("late"), ms); });
      const done = graceful().then(() => "done" as const, () => "done" as const);
      if ((await Promise.race([done, late])) === "late") {
        try {
          force();
        } catch {
          /* nothing left to end */
        }
      }
      clearTimeout(timer);
    })());
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Amqp = any;

/** Time limits of one connection, in milliseconds. */
export interface BrokerLimits {
  /** TCP connect and protocol handshake. */
  connectMs: number;
  /** Opening the channel and its exchange; and, separately, declaring queues and bindings and starting to consume. */
  setupMs: number;
  /** The orderly close; after it the socket is destroyed. */
  closeMs: number;
  /** The broker's confirmation of one published message. */
  publishMs: number;
  /** A promise returned by a consumer's `onFailure` or `onUnhandled`. */
  callbackMs: number;
}

// closeMs: a service closes its consumer and then its sender (3 s), one after the other, inside the 10 s a container gets to stop.
export const DEFAULT_BROKER_LIMITS: BrokerLimits = { connectMs: 10_000, setupMs: 15_000, closeMs: 3_000, publishMs: 15_000, callbackMs: 30_000 };

export interface BrokerAccess {
  /** amqplib's `connect`, loaded by the service (lazily, so unit tests need no broker). */
  connect: (url: string, socketOptions: Record<string, unknown>) => Promise<Amqp>;
  url: string;
  exchange: string;
}

export interface OpenChannel {
  channel: Amqp;
  /** Closes channel and connection once; bounded in time. */
  close: () => Promise<void>;
  onGone: (fn: () => void) => void;
}

/**
 * Opens a connection with one confirm channel and the topic exchange. A failure, a passed
 * deadline or an aborted signal closes the connection before the error is thrown.
 */
export async function openBrokerChannel(
  access: BrokerAccess,
  opts: { connectionName?: string; signal?: AbortSignal; limits?: Partial<BrokerLimits>; /** False for a caller that only reads: nothing is declared. */ declareExchange?: boolean } = {},
): Promise<OpenChannel> {
  const limits = { ...DEFAULT_BROKER_LIMITS, ...opts.limits };
  if (opts.signal?.aborted) throw new Error("the connection was cancelled before it was opened");
  // amqplib applies `timeout` to the socket until the protocol handshake is done.
  const connection = await access.connect(access.url, {
    timeout: limits.connectMs,
    ...(opts.connectionName ? { clientProperties: { connection_name: opts.connectionName } } : {}),
  });
  // Without a listener an "error" event of the connection or the channel ends the process.
  connection.on("error", () => undefined);
  let channel: Amqp = null;
  const onAbort = () => void close();
  const close = closeOnce(
    async () => {
      // The signal outlives this connection (one per consumer, many connections): its listener goes
      // with the connection, or every reconnect would keep a closed connection in memory.
      opts.signal?.removeEventListener("abort", onAbort);
      if (channel) await channel.close().catch(() => undefined);
      await connection.close().catch(() => undefined);
    },
    limits.closeMs,
    // A broker that no longer answers never completes the close handshake: the socket is ended.
    () => connection.connection?.stream?.destroy(),
  );
  opts.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    if (opts.signal?.aborted) throw new Error("the connection was cancelled while it was opened");
    await withDeadline(
      (async () => {
        channel = await connection.createConfirmChannel();
        channel.on("error", () => undefined);
        if (opts.declareExchange !== false) await channel.assertExchange(access.exchange, "topic", { durable: true });
      })(),
      limits.setupMs,
      "opening the channel",
    );
  } catch (err) {
    await close();
    throw err;
  }
  return {
    channel,
    close,
    onGone: (fn) => {
      channel.on("close", fn);
      connection.on("close", fn);
    },
  };
}

export interface PublishableEvent {
  event_id: string;
  event_type: string;
}

/**
 * Publisher for an outbox poller: persistent messages, each confirmed by the broker within
 * `publishMs`. A broker that stays connected but does not confirm (a resource alarm) fails the
 * publish instead of holding the caller, its transaction and its row locks.
 *
 * The publisher keeps itself connected: after a failed or unconfirmed publish, or when the broker
 * closes the channel, the connection is dropped and the next publish opens a new one. A caller
 * needs no logic of its own for that.
 *
 * For an event type that `mustBeRouted` names, the message is published as mandatory: when no
 * queue is bound to its key the broker returns it, and the publish is rejected with
 * `EVENT_UNROUTABLE` instead of being confirmed into nothing. That shows that some queue is bound,
 * not which one. `requiredQueues` names queues that must exist whenever a connection is opened;
 * a missing one fails with `EVENT_QUEUE_MISSING`. Neither replaces a reconciliation with the consumer.
 */
export async function createEventPublisher<E extends PublishableEvent>(
  access: BrokerAccess,
  opts: {
    mustBeRouted?: (eventType: string) => boolean;
    requiredQueues?: string[];
    connectionName?: string;
    limits?: Partial<BrokerLimits>;
  } = {},
): Promise<{ publish: (envelope: E) => Promise<void>; close: () => Promise<void> }> {
  const limits = { ...DEFAULT_BROKER_LIMITS, ...opts.limits };
  type Live = { channel: Amqp; close: () => Promise<void>; returned: Set<string> };
  let live: Promise<Live> | null = null;
  let closed = false;
  const connect = (): Promise<Live> => {
    const mine: Promise<Live> = (async () => {
      const { channel, close, onGone } = await openBrokerChannel(access, { connectionName: opts.connectionName, limits });
      try {
        for (const queue of opts.requiredQueues ?? []) {
          // A lookup of a queue that does not exist is answered with a channel close.
          await withDeadline(channel.checkQueue(queue), limits.setupMs, `looking up the queue ${queue}`).catch(() => {
            throw new Error(`EVENT_QUEUE_MISSING: the queue ${queue} does not exist or could not be looked up`);
          });
        }
      } catch (err) {
        await close();
        throw err;
      }
      // The broker sends the return before the confirmation of the same message.
      const returned = new Set<string>();
      channel.on("return", (message: { properties?: { messageId?: string } }) => {
        const id = message.properties?.messageId;
        if (id) returned.add(id);
      });
      onGone(() => {
        if (live === mine) live = null;
        void close();
      });
      return { channel, close, returned };
    })();
    live = mine;
    mine.catch(() => {
      if (live === mine) live = null;
    });
    return mine;
  };
  const publish = async (envelope: E): Promise<void> => {
    if (closed) throw new Error("the publisher is closed");
    const opening = live ?? connect();
    const connection = await opening;
    try {
      await withDeadline(
        new Promise<void>((resolve, reject) => {
          const mandatory = opts.mustBeRouted?.(envelope.event_type) === true;
          try {
            connection.channel.publish(
              access.exchange,
              envelope.event_type,
              Buffer.from(JSON.stringify(envelope)),
              { persistent: true, contentType: "application/json", messageId: envelope.event_id, mandatory },
              (err: Error | null) => {
                if (err) reject(err);
                else if (connection.returned.delete(envelope.event_id)) reject(new Error(`EVENT_UNROUTABLE: no queue is bound for ${envelope.event_type}`));
                else resolve();
              },
            );
          } catch (err) {
            reject(err as Error);
          }
        }),
        limits.publishMs,
        "the broker's confirmation of a publish",
      );
    } catch (err) {
      // An unroutable event says nothing against the connection. Anything else does: the caller cannot
      // know whether the broker has the message, so the event stays unpublished and a new connection is used.
      if (!String((err as Error)?.message ?? err).startsWith("EVENT_UNROUTABLE")) {
        if (live === opening) live = null;
        await connection.close();
      }
      throw err;
    }
  };
  // Opened at once, so that a caller learns at start that the broker or a required queue is missing.
  await connect();
  return {
    publish,
    close: async () => {
      closed = true;
      const last = live;
      live = null;
      if (last) await last.then((connection) => connection.close(), () => undefined);
    },
  };
}

export type EventHandlerOf<E> = (envelope: E) => Promise<void>;

export interface EventConsumerOptions<E extends PublishableEvent> {
  queue: string;
  bindings: string[];
  handlers: Record<string, EventHandlerOf<E>>;
  maxDeliveries: number;
  /**
   * Told about every failed delivery: event type and id and the error, never the payload.
   * `retriedInPlace` says that the event was not handed back, because Redis or the database could not be reached.
   *
   * A promise it returns is waited for before the message is answered; any other value is not looked at.
   * If the promise rejects, or has not settled within `callbackMs`, or the callback throws, the message
   * is kept and tried again in place, as in an outage: no delivery is used and nothing is dead-lettered
   * while the caller cannot record the failure.
   */
  onFailure?: (failure: { eventType: string | null; eventId: string | null; error: string; retriedInPlace: boolean }) => unknown;
  /**
   * Events that are held, not applied, while their handlers are switched off. They are never
   * acknowledged away: with `apply` false the parking queue is bound to their keys and this
   * queue is unbound from them, and a message of theirs still found in this queue is moved to
   * the parking queue. With `apply` true this queue is bound to their keys (list them in
   * `bindings`), the parking queue is unbound, and what it holds is applied by `handlers`.
   */
  held?: { keys: string[]; queue: string; apply: boolean };
  /**
   * Told about a message of a type that has no handler and is not held.
   *
   * A promise it returns is waited for before the message is acknowledged; any other value is not looked
   * at. If the promise rejects or has not settled within `callbackMs`, the message is not acknowledged:
   * it is a failed delivery like that of a failing handler. `onFailure` is told, an unreachable Redis or
   * database is retried in place, and anything else uses a delivery.
   */
  onUnhandled?: (message: { eventType: string | null; eventId: string | null }) => unknown;
  /** Told once when the channel is gone (closed by the broker, a cancelled consumer, or `close`), so the caller can start again. */
  onClosed?: () => void;
  /** Shown by the broker for this connection. */
  connectionName?: string;
  /** Aborted by the caller's shutdown: a start in progress closes its connection and fails. */
  signal?: AbortSignal;
  limits?: Partial<BrokerLimits>;
  /** Test seam only: hands out the channel, so that a test can make the broker close it. */
  onChannel?: (channel: Amqp) => void;
  /** Pause before a refused event is handed back; `redeliveryDelayMs()` when not given. */
  redeliveryDelayMs?: number;
  /**
   * How long the returned close waits for handlers in progress (TD-004 item 5). 0 or absent: it does
   * not wait. While it waits no further event is taken. A handler that has not finished in this time
   * is not acknowledged: the connection is closed and the broker delivers its event again.
   */
  drainMs?: number;
  /** Told when `drainMs` ran out with handlers still in progress. */
  onDrainTimeout?: (state: { inProgress: number }) => void;
}

/**
 * Wait of the marketplace consumers for handlers in progress when their service stops. With the two
 * bounded broker steps around it (`closeMs` each) a stop takes at most about 21 s, below the stop
 * grace period of 30 s (TD-004 item 5).
 */
export const CONSUMER_DRAIN_MS = 15_000;

/**
 * How long a refused event waits before it is handed back to the broker (`EVENT_REDELIVERY_DELAY_MS`,
 * 3000 ms when unset). A quorum queue redelivers at once, so without a pause an event whose
 * dependency arrives seconds later uses up its delivery limit and is dead-lettered. A value that is
 * not a whole number from 0 to 60000 stops the consumer from starting.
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
 *
 * `once(consumer, envelope, handler)` applies an event once per consumer; the service owns it.
 * The returned close is idempotent and bounded.
 */
export async function startEventConsumer<E extends PublishableEvent>(
  access: BrokerAccess,
  once: (consumer: string, envelope: E, handler: EventHandlerOf<E>) => Promise<unknown>,
  opts: EventConsumerOptions<E>,
): Promise<() => Promise<void>> {
  const limits = { ...DEFAULT_BROKER_LIMITS, ...opts.limits };
  // Read before anything is opened: an invalid setting must not leave a connection behind.
  const delayMs = opts.redeliveryDelayMs ?? redeliveryDelayMs();
  const { channel, close, onGone } = await openBrokerChannel(access, { connectionName: opts.connectionName, signal: opts.signal, limits });
  let gone = false;
  /** Pauses in progress. They end when the channel is gone, so that a stop never waits for one. */
  const pauses = new Set<() => void>();
  const pause = (ms: number): Promise<void> =>
    ms <= 0 || gone
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
          const end = () => {
            clearTimeout(timer);
            pauses.delete(end);
            resolve();
          };
          const timer = setTimeout(end, ms);
          pauses.add(end);
        });
  // A retry in place always waits, also when the pause before a hand-back is switched off.
  const outageDelayMs = Math.max(delayMs, 1000);
  onGone(() => {
    if (gone) return;
    gone = true;
    for (const end of [...pauses]) end();
    // The broker may close the channel alone: its connection is closed too, or one would be left open each time.
    void close();
    opts.onClosed?.();
  });
  opts.onChannel?.(channel);
  const exchange = access.exchange;
  const held = opts.held;
  // A message the broker could not put into the parking queue is returned before it is confirmed.
  const notParked = new Set<string>();
  channel.on("return", (returned: { properties?: { correlationId?: string } }) => {
    const tag = returned.properties?.correlationId;
    if (tag) notParked.add(tag);
  });
  /**
   * Moves a held message to the parking queue. It resolves only when the broker has confirmed it and
   * the queue took it, within `publishMs`: sent as mandatory, a message for a queue that is gone comes
   * back and is a failure (`EVENT_NOT_PARKED`), so the original is never acknowledged into nothing.
   */
  const park = (message: { content: Buffer; properties?: { messageId?: string } }) => {
    const tag = randomUUID();
    return withDeadline(
      new Promise<void>((resolve, reject) => {
        channel.sendToQueue(
          held!.queue, message.content,
          { persistent: true, contentType: "application/json", messageId: message.properties?.messageId, correlationId: tag, mandatory: true },
          (err: Error | null) => {
            if (err) reject(err);
            else if (notParked.delete(tag)) reject(new Error(`EVENT_NOT_PARKED: the queue ${held!.queue} did not take a held event`));
            else resolve();
          },
        );
      }),
      limits.publishMs,
      "parking a held event",
    ).catch((err) => {
      throw Object.assign(err as Error, { heldEventNotParked: true });
    });
  };
  // On a channel that has closed meanwhile, ack and nack throw. The broker redelivers what was not
  // acknowledged, so there is nothing to do; left uncaught, the rejection would end the process.
  const settle = (answer: () => void) => {
    try {
      answer();
    } catch {
      /* channel closed: the message is redelivered */
    }
  };
  /**
   * Waits for a promise a caller's callback returned, within `callbackMs`: a callback that never settles
   * must not hold the queue. Anything else it returned is not waited for, so a callback that returns
   * nothing is called exactly as before.
   */
  const settled = (answer: unknown, what: string): Promise<unknown> | null =>
    answer !== null && typeof answer === "object" && typeof (answer as PromiseLike<unknown>).then === "function"
      ? withDeadline(Promise.resolve(answer as PromiseLike<unknown>), limits.callbackMs, what)
      : null;
  /** Set by a close that drains: no further event is begun, and a retry in place ends. */
  let draining = false;
  const inProgress = new Set<Promise<void>>();
  const handle = async (message: { content: Buffer; properties?: { messageId?: string } } | null) => {
    // Delivered while the consumer was being cancelled: left unanswered, so the broker delivers it again.
    if (draining) return;
    if (!message) {
      // The broker cancelled the consumer (its queue was removed, for example): the channel is closed so that the caller reconnects.
      await close();
      return;
    }
    let envelope: E | null = null;
    // An event that failed because Redis or the database could not be reached is not handed back: it is
    // tried again in place, as long as the outage lasts, so an outage uses no delivery and dead-letters nothing.
    for (;;) {
    try {
      envelope ??= JSON.parse(message.content.toString("utf8")) as E;
      const handler = opts.handlers[envelope.event_type];
      if (handler) {
        // One marker per event for both queues, so a message that reached both is applied once.
        await once(opts.queue, envelope, handler);
      } else if (held && held.keys.includes(envelope.event_type)) {
        // A held event without a handler is never acknowledged away. Only this queue is consumed
        // while handlers are off, so the message is moved to the parking queue and only then acknowledged.
        await park(message);
      } else {
        // Intended for every other type: this queue receives only the keys it is bound to, so such a
        // message comes from a binding of an older version. It is reported, then acknowledged.
        const waited = settled(opts.onUnhandled?.({ eventType: envelope.event_type ?? null, eventId: envelope.event_id ?? null }), "onUnhandled");
        if (waited) await waited;
      }
      settle(() => channel.ack(message));
      return;
    } catch (err) {
      let retriedInPlace = dependencyUnavailable(err);
      try {
        const waited = settled(opts.onFailure?.({
          eventType: envelope?.event_type ?? null,
          eventId: envelope?.event_id ?? null,
          error: String((err as Error)?.message ?? err).slice(0, 300),
          retriedInPlace,
        }), "onFailure");
        if (waited) await waited;
      } catch {
        // The caller could not record the failure: the message is not handed back. It is tried again in
        // place, under the same rules as an outage (a channel that is gone or a stop ends the retry).
        retriedInPlace = true;
      }
      if ((err as { heldEventNotParked?: boolean })?.heldEventNotParked) {
        // The parking queue is gone or does not answer. The connection is closed without an answer for the
        // message: the broker keeps it, and the consumer that starts next declares the queue again.
        await pause(outageDelayMs);
        await close();
        return;
      }
      // Prefetch is 1, so the pause also holds the next message back: order is kept.
      await pause(retriedInPlace ? outageDelayMs : delayMs);
      // On a channel that is gone the broker has the message again already, and the retry ends.
      if (gone) return;
      // A stop does not wait for an outage to end: the event stays unanswered and is delivered again.
      if (retriedInPlace && draining) return;
      if (!retriedInPlace) {
        // reject, not nack: from RabbitMQ 4.3 only a rejected delivery counts towards the queue's delivery limit.
        settle(() => channel.reject(message, true));
        return;
      }
    }
    }
  };
  const deliver = (message: { content: Buffer; properties?: { messageId?: string } } | null): Promise<void> => {
    const work = handle(message);
    inProgress.add(work);
    const done = () => { inProgress.delete(work); };
    work.then(done, done);
    return work;
  };
  const consumerTags: string[] = [];
  const declare = async () => {
    const dlq = `${opts.queue}.dlq`;
    const guarded = { "x-dead-letter-exchange": "", "x-dead-letter-routing-key": dlq, "x-queue-type": "quorum", "x-delivery-limit": opts.maxDeliveries };
    await channel.assertQueue(dlq, { durable: true });
    await channel.assertQueue(opts.queue, { durable: true, arguments: guarded });
    if (held) {
      // The parking queue is declared in both positions, so that it exists before any publisher does.
      // Same limit and dead-letter queue as the inbox: a held message that keeps failing once it is applied
      // is dead-lettered instead of blocking the others. A queue's arguments cannot change after it is declared.
      await channel.assertQueue(held.queue, { durable: true, arguments: guarded });
      // The new binding is made before the old one is removed: a message in between reaches both
      // queues and is applied once, never neither.
      if (held.apply) {
        for (const key of held.keys) await channel.bindQueue(opts.queue, exchange, key);
        for (const key of held.keys) await channel.unbindQueue(held.queue, exchange, key);
      } else {
        for (const key of held.keys) await channel.bindQueue(held.queue, exchange, key);
        for (const key of held.keys) await channel.unbindQueue(opts.queue, exchange, key);
      }
    }
    for (const key of opts.bindings) await channel.bindQueue(opts.queue, exchange, key);
    await channel.prefetch(1);
    consumerTags.push((await channel.consume(opts.queue, deliver)).consumerTag);
    if (held?.apply) consumerTags.push((await channel.consume(held.queue, deliver)).consumerTag);
  };
  // A failed or stalled declaration closes its connection: a retry must not leave one open each time,
  // and a broker that stops answering must not hold the caller, or its shutdown, for ever.
  try {
    await withDeadline(declare(), limits.setupMs, "declaring the queues");
  } catch (err) {
    await close();
    throw err;
  }
  const drainMs = opts.drainMs ?? 0;
  if (drainMs <= 0) return close;
  let stopping: Promise<void> | null = null;
  return () =>
    (stopping ??= (async () => {
      draining = true;
      // A handler waiting to hand its event back does so now.
      for (const end of [...pauses]) end();
      // No further delivery. A broker that does not answer must not hold the stop.
      if (!gone) {
        await withDeadline(Promise.all(consumerTags.map((tag) => channel.cancel(tag))), limits.closeMs, "cancelling the consumer").catch(() => undefined);
      }
      if (inProgress.size > 0) {
        let timer: NodeJS.Timeout | undefined;
        const finished = await Promise.race([
          Promise.allSettled([...inProgress]).then(() => true),
          new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), drainMs); }),
        ]);
        clearTimeout(timer);
        if (!finished) opts.onDrainTimeout?.({ inProgress: inProgress.size });
      }
      await close();
    })());
}
