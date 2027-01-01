/**
 * Reads what stands in a consumer's dead-letter queue and changes nothing (Decision D-208, TD-004 item 5).
 *
 * Every message is taken without an acknowledgement and given back when the channel closes. The answer
 * names an event and the SHA-256 of its content, never the content: it can hold business or personal data.
 * Nothing here applies, acknowledges, moves or removes a message.
 */

import { createHash } from "node:crypto";
import { type BrokerAccess, type BrokerLimits, DEFAULT_BROKER_LIMITS, openBrokerChannel, withDeadline } from "./event-consumer";

export interface DeadLetter {
  /** Null, like the three below, when the content is not a readable event. */
  eventId: string | null;
  eventType: string | null;
  aggregateId: string | null;
  eventTime: string | null;
  /** When and why the broker moved it here, as far as the broker says so. */
  deadAt: string | null;
  deadReason: string | null;
  sha256: string;
}

/** More than this is an incident to look into, not a list for one person. */
export const MAX_DEAD_LETTERS = 500;

const text = (value: unknown): string | null => (typeof value === "string" && value !== "" && value.length <= 200 ? value : null);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function describe(message: any): DeadLetter {
  let event: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(message.content.toString("utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) event = parsed;
  } catch {
    /* listed without its fields */
  }
  const death = message.properties?.headers?.["x-death"]?.[0];
  const seconds = Number(death?.time?.value);
  return {
    eventId: text(event.event_id),
    eventType: text(event.event_type),
    aggregateId: text(event.aggregate_id),
    eventTime: text(event.timestamp),
    deadAt: Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000).toISOString() : null,
    deadReason: text(death?.reason),
    sha256: createHash("sha256").update(message.content).digest("hex"),
  };
}

/**
 * The messages of `queue` in their order. An event can stand there twice (runbook 3.4): equal `eventId`
 * and `sha256` are one event.
 *
 * Two readings at once would hide messages from each other, so the caller lets one run at a time.
 * Throws `DEAD_LETTER_QUEUE_ABSENT` when the queue cannot be looked up, `DEAD_LETTERS_TOO_MANY` above `max`,
 * and `DEAD_LETTERS_INCOMPLETE` when fewer messages came than the broker had counted: a part is never
 * answered as the whole.
 */
export async function readDeadLetters(
  access: BrokerAccess,
  queue: string,
  opts: { max?: number; connectionName?: string; limits?: Partial<BrokerLimits> } = {},
): Promise<DeadLetter[]> {
  if (!queue.endsWith(".dlq")) throw new Error("DEAD_LETTER_QUEUE_EXPECTED: only a queue that ends with .dlq is read");
  const limits = { ...DEFAULT_BROKER_LIMITS, ...opts.limits };
  const max = opts.max ?? MAX_DEAD_LETTERS;
  const { channel, close } = await openBrokerChannel(access, { connectionName: opts.connectionName, limits });
  try {
    const { messageCount } = await withDeadline<{ messageCount: number }>(channel.checkQueue(queue), limits.setupMs, "looking up the dead-letter queue")
      .catch(() => {
        throw new Error(`DEAD_LETTER_QUEUE_ABSENT: ${queue} does not exist or could not be looked up`);
      });
    if (messageCount > max) throw new Error(`DEAD_LETTERS_TOO_MANY: ${messageCount} messages, at most ${max} are read`);
    const letters: DeadLetter[] = [];
    while (letters.length < max) {
      const message = await withDeadline<unknown>(channel.get(queue, { noAck: false }), limits.setupMs, "reading the dead-letter queue");
      if (!message) break;
      letters.push(describe(message));
    }
    if (letters.length < messageCount) throw new Error(`DEAD_LETTERS_INCOMPLETE: ${letters.length} of ${messageCount} messages were read`);
    return letters;
  } finally {
    // Gives every message back, to its place.
    await close();
  }
}
