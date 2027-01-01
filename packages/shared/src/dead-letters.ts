/**
 * Reads what stands in a consumer's dead-letter queue (Decision D-208, TD-004 item 5).
 *
 * Every message is taken without an acknowledgement and given back when the channel closes. What is told
 * about it names the event and the SHA-256 of its content, never the content: it can hold business or
 * personal data. Nothing here applies an event, and a message leaves the queue only when the caller says so.
 */

import { createHash } from "node:crypto";
import { type BrokerAccess, type BrokerLimits, DEFAULT_BROKER_LIMITS, openBrokerChannel, withDeadline } from "./event-consumer";

export interface DeadLetter {
  /** Null, like the three below, when the content is not a readable event or the field has not the form of one. */
  eventId: string | null;
  eventType: string | null;
  aggregateId: string | null;
  eventTime: string | null;
  /** When and why the broker moved it here, as far as the broker says so. */
  deadAt: string | null;
  deadReason: string | null;
  sha256: string;
}

/** One message of the queue while it is held. `event` is for the service that applies it; it is never answered or logged. */
export interface HeldDeadLetter {
  letter: DeadLetter;
  event: Record<string, unknown> | null;
}

/** More than this is an incident to look into, not a list for one person. */
export const MAX_DEAD_LETTERS = 500;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TYPE = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+){1,4}$/;
const REASONS = new Set(["rejected", "expired", "maxlen", "delivery_limit"]);

// The form is checked because a malformed event could carry anything in these fields.
const uuid = (value: unknown): string | null => (typeof value === "string" && UUID.test(value) ? value.toLowerCase() : null);
const type = (value: unknown): string | null => (typeof value === "string" && value.length <= 100 && TYPE.test(value) ? value : null);
const time = (value: unknown): string | null =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2})$/.test(value) && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : null;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function describe(message: any): HeldDeadLetter {
  let event: Record<string, unknown> | null = null;
  try {
    const parsed = JSON.parse(message.content.toString("utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) event = parsed;
  } catch {
    /* listed without its fields */
  }
  const death = message.properties?.headers?.["x-death"]?.[0];
  const seconds = Number(death?.time?.value);
  return {
    event,
    letter: {
      eventId: uuid(event?.event_id),
      eventType: type(event?.event_type),
      aggregateId: uuid(event?.aggregate_id),
      eventTime: time(event?.timestamp),
      deadAt: Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000).toISOString() : null,
      deadReason: REASONS.has(death?.reason) ? death.reason : null,
      sha256: createHash("sha256").update(message.content).digest("hex"),
    },
  };
}

export interface DeadLetterOptions {
  max?: number;
  connectionName?: string;
  limits?: Partial<BrokerLimits>;
  /** For taking all messages together; each single answer of the broker has its own limit besides. */
  readMs?: number;
}

/**
 * Holds every message of `queue`, in order, while `use` runs, and gives all of them back afterwards, each to
 * its place, except those `use` handed to `remove`. An event can stand there twice (runbook 3.4): equal
 * `eventId` and `sha256` are one event.
 *
 * While messages are held, a second reading does not see them: it would take a full queue for an empty one.
 * So the caller lets one run at a time.
 *
 * Throws `DEAD_LETTER_QUEUE_ABSENT` when the queue cannot be looked up, `DEAD_LETTERS_TOO_MANY` above `max`,
 * and `DEAD_LETTERS_INCOMPLETE` when fewer messages came than the broker had counted or the time was up: a
 * part is never answered as the whole.
 */
export async function withDeadLetters<T>(
  access: BrokerAccess,
  queue: string,
  opts: DeadLetterOptions,
  use: (held: HeldDeadLetter[], remove: (letters: HeldDeadLetter[]) => Promise<void>) => Promise<T>,
): Promise<T> {
  if (!queue.endsWith(".dlq")) throw new Error("DEAD_LETTER_QUEUE_EXPECTED: only a queue that ends with .dlq is read");
  const limits = { ...DEFAULT_BROKER_LIMITS, ...opts.limits };
  const max = opts.max ?? MAX_DEAD_LETTERS;
  const until = Date.now() + (opts.readMs ?? 30_000);
  const { channel, close } = await openBrokerChannel(access, { connectionName: opts.connectionName, limits, declareExchange: false });
  const waiting = async (): Promise<number> =>
    (await withDeadline<{ messageCount: number }>(channel.checkQueue(queue), limits.setupMs, "looking up the dead-letter queue")
      .catch(() => {
        throw new Error(`DEAD_LETTER_QUEUE_ABSENT: ${queue} does not exist or could not be looked up`);
      })).messageCount;
  const tooMany = (count: number) => new Error(`DEAD_LETTERS_TOO_MANY: ${count} messages, at most ${max} are read`);
  try {
    const expected = await waiting();
    if (expected > max) throw tooMany(expected);
    const held: HeldDeadLetter[] = [];
    const messages = new Map<HeldDeadLetter, unknown>();
    for (;;) {
      if (Date.now() > until) throw new Error(`DEAD_LETTERS_INCOMPLETE: the time was up after ${held.length} messages`);
      const message = await withDeadline<unknown>(channel.get(queue, { noAck: false }), limits.setupMs, "reading the dead-letter queue");
      if (!message) break;
      // One that arrived during the reading counts too: it is never left out in silence.
      if (held.length === max) throw tooMany(held.length + 1);
      const item = describe(message);
      held.push(item);
      messages.set(item, message);
    }
    if (held.length < expected) throw new Error(`DEAD_LETTERS_INCOMPLETE: ${held.length} of ${expected} messages were read`);
    return await use(held, async (letters) => {
      for (const letter of letters) {
        const message = messages.get(letter);
        if (!message) throw new Error("DEAD_LETTER_NOT_HELD: only a held message can be removed");
        channel.ack(message);
        messages.delete(letter);
      }
      // An acknowledgement has no answer of its own. The broker answers this one only after it has read them.
      await waiting();
    });
  } finally {
    // Gives every other message back, to its place. Given back by the close alone, they would return a moment
    // after it, and a reading that follows at once would miss them; the lookup is answered only after they are back.
    try {
      channel.nackAll(true);
      await waiting();
    } catch {
      /* a channel that is gone gives them back by itself */
    }
    await close();
  }
}

/** The messages of `queue` in their order; the queue stays as it was. See `withDeadLetters`. */
export function readDeadLetters(access: BrokerAccess, queue: string, opts: DeadLetterOptions = {}): Promise<DeadLetter[]> {
  return withDeadLetters(access, queue, opts, async (held) => held.map((item) => item.letter));
}
