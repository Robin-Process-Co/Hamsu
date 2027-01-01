/**
 * Replay of one dead letter by the service that owns the queue (Decision D-208 item 2, TD-004 item 5).
 *
 * A replay is a command of a person, in two steps: a request with a reason, then its confirmation within
 * 15 minutes. It is for one event, which the service applies itself with the handler of its consumer; the
 * message leaves the queue only after that. Nothing is published again, nothing runs by itself, and there is
 * no command for a whole queue.
 *
 * What may be replayed is an explicit list of the service. Everything else is refused, an unknown type too.
 * Events of a financial transaction are refused before that list is looked at.
 */

import { type DeadLetter, type DeadLetterOptions, type HeldDeadLetter, withDeadLetters } from "./dead-letters";
import { type BrokerAccess, withDeadline } from "./event-consumer";
import { dependencyUnavailable } from "./event-sender";

export type ReplayRefusal =
  | "DEAD_LETTER_UNREADABLE"
  | "DEAD_LETTER_FINANCIAL"
  | "DEAD_LETTER_NOT_ALLOWED"
  | "DEAD_LETTER_AMBIGUOUS"
  | "DEAD_LETTER_ORDER"
  | "DEAD_LETTER_TOO_LATE"
  | "DEAD_LETTER_NOT_CHECKED";

/**
 * One allowed event type: null when this letter may be replayed now, beside the others in the queue. It may read the
 * service's own database; one that fails refuses this letter (`DEAD_LETTER_NOT_CHECKED`) and no other. It is asked outside
 * the transaction of the handler, so what must hold while the event is applied is checked by the handler as well.
 */
export type ReplayRule = (item: HeldDeadLetter, all: readonly HeldDeadLetter[]) => ReplayRefusal | null | Promise<ReplayRefusal | null>;

/** Payment, invoice, settlement, fee, fee debt, refund, receipt, and the allocation that stands for a transaction. */
const FINANCIAL = /(^|[._])(payments?|invoices?|settlements?|fees?|debts?|refunds?|receipts?|allocations?|ledger|volume|contracts?)([._]|$)/;
/** The words alone do not make these a financial event: they state how far a competition has come. */
const COMPETITION_STATE = new Set(["competition.allocation_started"]);

/** True for every event of a financial transaction. No list of a service can open one. */
export function isFinancialEvent(eventType: string): boolean {
  return !COMPETITION_STATE.has(eventType) && FINANCIAL.test(eventType);
}

const sameEvent = (a: DeadLetter, b: DeadLetter) => a.eventId === b.eventId && a.sha256 === b.sha256;

/** Why a letter is not replayed, or null. */
export async function replayRefusal(item: HeldDeadLetter, all: readonly HeldDeadLetter[], rules: Readonly<Record<string, ReplayRule>>): Promise<ReplayRefusal | null> {
  const { eventId, eventType, aggregateId, eventTime } = item.letter;
  if (!item.event || !eventId || !eventType || !aggregateId || !eventTime) return "DEAD_LETTER_UNREADABLE";
  if (isFinancialEvent(eventType)) return "DEAD_LETTER_FINANCIAL";
  const rule = Object.prototype.hasOwnProperty.call(rules, eventType) ? rules[eventType] : undefined;
  if (!rule) return "DEAD_LETTER_NOT_ALLOWED";
  // One id with two contents: nobody can say which one happened.
  if (all.some((other) => other.letter.eventId === eventId && !sameEvent(other.letter, item.letter))) return "DEAD_LETTER_AMBIGUOUS";
  return rule(item, all);
}

/** A refusal or a failure with a stable code. The service answers it with this status. */
export class DeadLetterError extends Error {
  constructor(readonly code: string, message: string, readonly status: number) {
    super(message);
  }
}
const refused = (code: string, message: string) => new DeadLetterError(code, message, 409);

const REFUSAL_TEXT: Record<ReplayRefusal, string> = {
  DEAD_LETTER_UNREADABLE: "The message is not a readable event. It is not replayed.",
  DEAD_LETTER_FINANCIAL: "An event of a financial transaction is never replayed.",
  DEAD_LETTER_NOT_ALLOWED: "An event of this type is not replayed.",
  DEAD_LETTER_AMBIGUOUS: "The queue holds another message with the same event id and other content. None of them is replayed.",
  DEAD_LETTER_ORDER: "Another event of the same record has to be applied first.",
  DEAD_LETTER_TOO_LATE: "The time in which this event had a meaning is over. It is not replayed.",
  DEAD_LETTER_NOT_CHECKED: "Whether this event may be replayed could not be checked now. Nothing was changed.",
};

export const REPLAY_CONFIRM_MINUTES = 15;
const MIN_REASON = 10;
const MAX_REASON = 2000;

/**
 * What a command came to. `no_effect`: the handler accepted the event and the record is as it was.
 * `applied`: it accepted the event and the record is another than before; the two looks are outside its transaction, so a
 * change by someone else in between counts too. `unknown`: it was begun and its end was never recorded, or the failure does not say.
 */
export type ReplayState = "requested" | "expired" | "applied" | "no_effect" | "already_applied" | "refused" | "unknown";

export interface ReplayCommand {
  commandId: string;
  eventId: string;
  eventType: string;
  aggregateId: string;
  eventTime: string;
  sha256: string;
  reason: string;
  requestedBy: string;
  requestedAt: string;
  confirmBy: string;
  confirmedAt: string | null;
  state: ReplayState;
  endedAt: string | null;
  /** True when the message has left the queue. */
  removed: boolean;
}

export interface DeadLetterReplayOptions<E> {
  /** The queue of the consumer; its dead letters stand in `<queue>.dlq`. */
  queue: string;
  access: () => BrokerAccess;
  rules: Readonly<Record<string, ReplayRule>>;
  handlers: Readonly<Record<string, (event: E) => Promise<void>>>;
  /** The "apply once" of the consumer, with the same marker: false when the event was applied before. */
  once: (consumer: string, event: E, handler: (event: E) => Promise<void>) => Promise<boolean>;
  query: <T>(sql: string, params: unknown[]) => Promise<T[]>;
  /** Runs `work` alone in the whole service, or returns null at once when another one is running. */
  alone: <T>(work: () => Promise<T>) => Promise<{ value: T } | null>;
  /** The state of the record an event is about, in one value: equal before and after means that nothing changed. */
  stateOf: (event: E) => Promise<string | null>;
  /** Why something failed, as a code: never a message of an error, which could hold content. */
  log: (event: string, detail: Record<string, string | null>) => void;
  read?: DeadLetterOptions;
  /** For applying one event. A handler that takes longer is no longer waited for, and its outcome is `unknown`. */
  applyMs?: number;
}

/** A code of the database, the system or a service; otherwise only the class of the error. */
function causeOf(err: unknown): string {
  const { code, message, name } = (err ?? {}) as { code?: unknown; message?: unknown; name?: unknown };
  if (typeof code === "string" && /^[A-Z0-9_]{2,60}$/.test(code)) return code;
  const own = typeof message === "string" ? /^(DEAD_LETTER[A-Z_]*):/.exec(message)?.[1] : undefined;
  return own ?? (typeof name === "string" && /^[A-Za-z]{1,40}$/.test(name) ? name : "Error");
}

type CommandRow = {
  command_id: string; event_id: string; event_type: string; aggregate_id: string; event_time: Date; message_sha256: string;
  reason: string; requested_by: string; requested_at: Date; expired: boolean;
  started_at: Date | null; end_step: string | null; ended_at: Date | null; removed: boolean;
};

const COMMANDS = `SELECT c.command_id, c.event_id, c.event_type, c.aggregate_id, c.event_time, c.message_sha256, c.reason, c.requested_by, c.requested_at,
    c.requested_at < clock_timestamp() - make_interval(mins => ${REPLAY_CONFIRM_MINUTES}) AS expired,
    (SELECT s.recorded_at FROM dead_letter_command_step s WHERE s.command_id = c.command_id AND s.step = 'started') AS started_at,
    e.step AS end_step, e.recorded_at AS ended_at,
    EXISTS (SELECT 1 FROM dead_letter_command_step s WHERE s.command_id = c.command_id AND s.step = 'removed') AS removed
  FROM dead_letter_command c
  LEFT JOIN dead_letter_command_step e ON e.command_id = c.command_id AND e.step IN ('applied', 'no_effect', 'already_applied', 'refused', 'unknown')`;

function command(row: CommandRow): ReplayCommand {
  const state: ReplayState = row.end_step ? (row.end_step as ReplayState) : row.started_at ? "unknown" : row.expired ? "expired" : "requested";
  return {
    commandId: row.command_id, eventId: row.event_id, eventType: row.event_type, aggregateId: row.aggregate_id,
    eventTime: row.event_time.toISOString(), sha256: row.message_sha256, reason: row.reason,
    requestedBy: row.requested_by, requestedAt: row.requested_at.toISOString(),
    confirmBy: new Date(row.requested_at.getTime() + REPLAY_CONFIRM_MINUTES * 60_000).toISOString(),
    confirmedAt: row.started_at?.toISOString() ?? null, state, endedAt: row.ended_at?.toISOString() ?? null, removed: row.removed,
  };
}

/** The three operations of a service on its own dead letters. Who may use them is checked by the service before. */
export function deadLetterReplay<E>(options: DeadLetterReplayOptions<E>) {
  const dlq = `${options.queue}.dlq`;

  /** Everything that can fail in here before `use` begins has changed nothing. */
  async function held<T>(use: (all: HeldDeadLetter[], remove: (letters: HeldDeadLetter[]) => Promise<void>) => Promise<T>): Promise<T> {
    let began = false;
    try {
      const answer = await options.alone(() =>
        withDeadLetters(options.access(), dlq, { connectionName: `${dlq} reading`, readMs: 6_000, ...options.read }, (all, remove) => {
          began = true;
          return use(all, remove);
        }));
      if (!answer) throw refused("DEAD_LETTERS_BUSY", "The dead letters are being read by another request. Try again in a moment.");
      return answer.value;
    } catch (err) {
      if (began || err instanceof DeadLetterError) throw err;
      const code = /^(DEAD_LETTERS_TOO_MANY|DEAD_LETTER_QUEUE_ABSENT)/.exec(String((err as Error)?.message))?.[1];
      if (code === "DEAD_LETTERS_TOO_MANY") throw refused(code, "The queue holds more messages than are read here. This is an incident to look into.");
      if (code === "DEAD_LETTER_QUEUE_ABSENT") throw refused(code, "The dead-letter queue does not exist or could not be looked up.");
      options.log("dead_letters_unavailable", { queue: dlq, cause: causeOf(err) });
      throw new DeadLetterError("DEAD_LETTERS_UNAVAILABLE", "The dead letters could not be read. Nothing was changed.", 503);
    }
  }

  const step = (commandId: string, name: string, operatorId: string) =>
    options.query<{ step: string }>(
      `INSERT INTO dead_letter_command_step (command_id, step, recorded_by, recorded_at) VALUES ($1, $2, $3, clock_timestamp())
       ON CONFLICT DO NOTHING RETURNING step`, [commandId, name, operatorId]);

  const one = async (commandId: string): Promise<ReplayCommand | null> => {
    const [row] = await options.query<CommandRow>(`${COMMANDS} WHERE c.command_id = $1`, [commandId]);
    return row ? command(row) : null;
  };

  const judge = (item: HeldDeadLetter, all: HeldDeadLetter[]): Promise<ReplayRefusal | null> =>
    replayRefusal(item, all, options.rules).catch((err): ReplayRefusal => {
      options.log("dead_letter_not_checked", { eventId: item.letter.eventId, eventType: item.letter.eventType, cause: causeOf(err) });
      return "DEAD_LETTER_NOT_CHECKED";
    });

  /** The letter a request names, with its equal copies. One that is gone or has other content is not replayed. */
  async function named(all: HeldDeadLetter[], eventId: string, sha256: string): Promise<{ item: HeldDeadLetter; copies: HeldDeadLetter[] }> {
    const copies = all.filter((other) => other.letter.eventId === eventId && other.letter.sha256 === sha256);
    if (!copies[0]) throw refused("DEAD_LETTER_CHANGED", "This message is no longer in the queue as it was shown. Nothing was changed.");
    const refusal = await judge(copies[0], all);
    if (refusal) throw refused(refusal, REFUSAL_TEXT[refusal]);
    return { item: copies[0], copies };
  }

  return {
    /** The dead letters in their order, each once, with the reason it is not replayed. Never their content. */
    async list() {
      const letters = await held(async (all) => {
        const seen = new Set<string>();
        const shown: Array<DeadLetter & { copies: number; refusal: ReplayRefusal | null }> = [];
        for (const item of all) {
          const key = `${item.letter.eventId}:${item.letter.sha256}`;
          if (seen.has(key)) continue;
          seen.add(key);
          shown.push({ ...item.letter, copies: all.filter((other) => sameEvent(other.letter, item.letter)).length, refusal: await judge(item, all) });
        }
        return shown;
      });
      return { queue: dlq, readAt: new Date().toISOString(), letters };
    },

    /** The newest 50 commands. Readable without the broker. */
    async commands(): Promise<ReplayCommand[]> {
      return (await options.query<CommandRow>(`${COMMANDS} ORDER BY c.requested_at DESC, c.command_id LIMIT 50`, [])).map(command);
    },

    /** Step 1: records who wants to replay which message and why. It applies nothing. */
    async request(operatorId: string, input: { eventId: string; sha256: string; reason: string }): Promise<ReplayCommand> {
      const reason = input.reason.trim();
      if (reason.length < MIN_REASON || reason.length > MAX_REASON) {
        throw new DeadLetterError("REASON_REQUIRED", `A reason of ${MIN_REASON} to ${MAX_REASON} characters is required`, 400);
      }
      const { letter } = await held(async (all) => (await named(all, input.eventId.toLowerCase(), input.sha256)).item);
      const [row] = await options.query<{ command_id: string }>(
        `INSERT INTO dead_letter_command (command_id, queue, event_id, event_type, aggregate_id, event_time, message_sha256, reason, requested_by, requested_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, clock_timestamp()) RETURNING command_id`,
        [dlq, letter.eventId, letter.eventType, letter.aggregateId, letter.eventTime, letter.sha256, reason, operatorId]);
      return (await one(row.command_id))!;
    },

    /**
     * Step 2: the person who asked confirms. Each command runs once at most. The start is recorded before the
     * event is applied and the end after it, so a crash between them stays visible as `unknown`; the message
     * is then still in the queue, and a new command for it does no harm, because the handlers can be repeated.
     */
    async confirm(operatorId: string, commandId: string): Promise<ReplayCommand> {
      const asked = await one(commandId);
      if (!asked) throw new DeadLetterError("DEAD_LETTER_COMMAND_NOT_FOUND", "Request not found", 404);
      if (asked.requestedBy !== operatorId) throw refused("DEAD_LETTER_COMMAND_OF_ANOTHER", "Only the person who asked may confirm. Nothing was changed.");
      if (asked.confirmedAt) throw refused("DEAD_LETTER_COMMAND_USED", "This request was already confirmed. It does not run again.");
      if (asked.state === "expired") throw refused("DEAD_LETTER_COMMAND_EXPIRED", "The time to confirm is over. Nothing was changed.");
      await held(async (all, remove) => {
        // Looked at again: the queue may have changed since the request.
        const { item, copies } = await named(all, asked.eventId, asked.sha256);
        const event = item.event as unknown as E;
        const handler = options.handlers[asked.eventType];
        if (!handler) throw refused("DEAD_LETTER_NOT_ALLOWED", REFUSAL_TEXT.DEAD_LETTER_NOT_ALLOWED);
        const [started] = await step(commandId, "started", operatorId);
        if (!started) throw refused("DEAD_LETTER_COMMAND_USED", "This request was already confirmed. It does not run again.");
        let end: "applied" | "no_effect" | "already_applied" | null = null;
        let begun = false;
        let handled = false;
        let late = false;
        const applyMs = options.applyMs ?? 6_000;
        // `late` first: a handler that is no longer waited for changes nothing that is recorded here.
        const timer = setTimeout(() => { late = true; }, applyMs);
        try {
          const first = await withDeadline(options.once(options.queue, event, async (given) => {
            const before = await options.stateOf(given);
            begun = true;
            await handler(given);
            handled = true;
            const after = await options.stateOf(given);
            if (!late) end = before === after ? "no_effect" : "applied";
          }), applyMs, "applying a dead letter");
          if (!first) end = "already_applied";
        } catch (err) {
          // With an end, the event was applied and only the marker could not be written: the record says what happened.
          if (!end) {
            // Once the handler has returned, no later failure may say that nothing was applied.
            const unclear = late || handled || (begun && dependencyUnavailable(err));
            options.log("dead_letter_replay_failed", { commandId, eventType: asked.eventType, outcome: unclear ? "unknown" : "refused", cause: late ? "TIMEOUT" : causeOf(err) });
            await step(commandId, unclear ? "unknown" : "refused", operatorId);
            if (unclear) throw new DeadLetterError("DEAD_LETTER_OUTCOME_UNKNOWN", "The event may have been applied. The message is still in the queue.", 503);
            throw refused("DEAD_LETTER_NOT_APPLIED", "The service did not accept the event. The message is still in the queue.");
          }
        } finally {
          clearTimeout(timer);
        }
        await step(commandId, end ?? "applied", operatorId);
        // A message that stays is no harm: the event is applied, and a new command only removes it.
        await remove(copies).then(() => step(commandId, "removed", operatorId), () => undefined);
      });
      return (await one(commandId))!;
    },
  };
}
