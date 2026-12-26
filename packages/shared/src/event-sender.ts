/**
 * Sending and receiving domain events: the parts every service needs in the same form.
 * The broker library stays with the services; a channel and a connection are passed in.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type BrokerObject = any;

/** How long a sent event may wait for the broker's confirmation. */
export const PUBLISH_CONFIRM_TIMEOUT_MS = 5_000;
/**
 * How long an orderly close may take before the socket is ended. Together with the confirmation
 * limit it stays under the 10 s a container gets to stop, so a stop is not cut off by a kill.
 */
export const BROKER_CLOSE_TIMEOUT_MS = 3_000;

/**
 * A publish function for a confirm channel. An event counts as sent only when the broker confirmed it
 * and kept it in at least one queue:
 *
 * - it is published as mandatory, so an event no queue is bound for comes back and is a failure. A
 *   confirmation alone says only that the broker took the message, not that any queue holds it;
 * - a confirmation that does not arrive in `confirmTimeoutMs` is a failure. A broker under a memory or
 *   disk alarm stops reading from a publishing connection and would otherwise hold the caller, and
 *   the database transaction it has open, for as long as the alarm lasts.
 *
 * After a timeout the event may still have been kept; it is sent again, so consumers stay idempotent.
 */
export function eventPublisher(
  channel: BrokerObject,
  exchange: string,
  confirmTimeoutMs = PUBLISH_CONFIRM_TIMEOUT_MS,
): (envelope: { event_id: string; event_type: string }) => Promise<void> {
  // The broker sends a returned message before its confirmation, on the same channel.
  const returned = new Set<string>();
  channel.on("return", (message: { properties?: { messageId?: string } }) => {
    const id = message?.properties?.messageId;
    if (id) returned.add(id);
  });
  return (envelope) =>
    new Promise<void>((resolve, reject) => {
      let settled = false;
      const done = (err: Error | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const unroutable = returned.delete(envelope.event_id);
        if (err) reject(err);
        else if (unroutable) reject(new Error(`no queue is bound for ${envelope.event_type}: the broker did not keep the event`));
        else resolve();
      };
      const timer = setTimeout(
        () => done(new Error(`the broker did not confirm ${envelope.event_type} within ${confirmTimeoutMs} ms`)),
        confirmTimeoutMs,
      );
      try {
        channel.publish(
          exchange,
          envelope.event_type,
          Buffer.from(JSON.stringify(envelope)),
          { persistent: true, mandatory: true, contentType: "application/json", messageId: envelope.event_id },
          (err: Error | null) => done(err ?? null),
        );
      } catch (err) {
        done(err as Error);
      }
    });
}

/**
 * Closes a channel and its connection, and ends the socket when the broker does not answer in
 * `timeoutMs`. A blocked connection never answers a close, so a shutdown would wait for ever.
 */
export async function closeBrokerConnection(connection: BrokerObject, channel: BrokerObject | null, timeoutMs = BROKER_CLOSE_TIMEOUT_MS): Promise<void> {
  let timer: NodeJS.Timeout | null = null;
  const orderly = (async () => {
    if (channel) await channel.close().catch(() => undefined);
    await connection.close().catch(() => undefined);
  })();
  const timedOut = await Promise.race([
    orderly.then(() => false),
    new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(true), timeoutMs); }),
  ]);
  if (timer) clearTimeout(timer);
  // Only after a timeout: ending the socket during an orderly close would leave that close unanswered.
  if (!timedOut) return;
  try {
    connection?.connection?.stream?.destroy?.();
  } catch {
    /* already gone */
  }
}

/**
 * Keeps one publisher for the passes of an outbox loop. A pass that fails closes the publisher, and the
 * next attempt waits longer each time (twice the poll interval, doubling, at most `maxBackoffMs`), so
 * a broker that is away is not asked, and nothing is logged, twice a second. A pass that succeeds
 * returns to the poll interval. `tick` does nothing while it waits; it throws what the pass threw.
 */
export function keepSender<P extends { close: () => Promise<void> }>(
  open: () => Promise<P>,
  pass: (publisher: P) => Promise<unknown>,
  opts: { pollMs: number; maxBackoffMs?: number; now?: () => number },
): { tick: () => Promise<void>; close: () => Promise<void> } {
  const now = opts.now ?? Date.now;
  const maxBackoffMs = Math.max(opts.pollMs, opts.maxBackoffMs ?? 30_000);
  let publisher: P | null = null;
  let failures = 0;
  let notBefore = 0;
  const close = async () => {
    const last = publisher;
    publisher = null;
    await last?.close().catch(() => undefined);
  };
  return {
    tick: async () => {
      if (now() < notBefore) return;
      try {
        publisher ??= await open();
        await pass(publisher);
        failures = 0;
      } catch (err) {
        failures += 1;
        notBefore = now() + Math.min(opts.pollMs * 2 ** Math.min(failures, 10), maxBackoffMs);
        await close();
        throw err;
      }
    },
    close,
  };
}

const OUTAGE_CODES = new Set([
  "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EPIPE", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH",
  // PostgreSQL: shutdown in progress, cannot connect now, disk full, too many connections.
  "57P01", "57P02", "57P03", "53100", "53300",
]);

/**
 * True when an error says that Redis or the database could not be reached, as opposed to a handler
 * refusing an event. A consumer retries such an event in place: handing it back to the broker would
 * use up its delivery limit during an outage that is not the event's fault, and every event of the
 * queue would be dead-lettered one after another.
 *
 * Limit: the broker closes a channel whose delivery is not acknowledged within its consumer timeout
 * (30 minutes when not configured) and delivers the event again, which counts. An outage of hours
 * therefore still reaches the delivery limit: about limit times 30 minutes, 5.5 hours at a limit of
 * 10. Taken from the broker's documented behaviour, not reproduced in a test.
 */
export function dependencyUnavailable(err: unknown): boolean {
  const e = err as { code?: unknown; message?: unknown } | null;
  const code = typeof e?.code === "string" ? e.code : "";
  // PostgreSQL class 08: connection exceptions.
  if (OUTAGE_CODES.has(code) || /^08[0-9A-Z]{3}$/.test(code)) return true;
  const message = typeof e?.message === "string" ? e.message : "";
  return /^redis (connect timeout|timeout|connection closed|not ready)$/.test(message)
    // The last text comes from a pg client that lost its connection between two queries of a handler.
    || /Connection terminated|timeout exceeded when trying to connect|encountered a connection error and is not queryable/.test(message);
}
