import { deadLetterReplay, type HeldDeadLetter, type ReplayRefusal, type ReplayRule } from "@hamsu/shared";
import { brokerAccess, handleOnce } from "../infra/amqp";
import { getPool, query } from "../infra/db";
import { conflict } from "../infra/errors";
import type { Envelope } from "../infra/outbox";
import { onOpportunityActivated, onOpportunityCancelled, onOpportunityPublished, onParticipantComplianceChanged } from "./events";

export const INBOX = "competition-service.inbox";
type Environment = Record<string, string | undefined>;

/**
 * Whether dead letters are read and replayed here: on Stage only, with the exact word, and only beside a
 * running consumer, whose marker tells a repeated event from a new one.
 */
export function deadLetterReplayOpen(env: Environment = process.env): boolean {
  return env.HAMSU_APP_ENV === "stage" && env.DEAD_LETTER_REPLAY_ENABLED === "true" && Number(env.EVENT_DEDUP_TTL_SECONDS) > 0;
}

/** A start with the setting on outside Stage, or with any other word, is a mistake that must not run. */
export function requireDeadLetterReplaySetting(env: Environment = process.env): void {
  const set = env.DEAD_LETTER_REPLAY_ENABLED;
  if (set === undefined || set === "false" || (set === "true" && env.HAMSU_APP_ENV === "stage")) return;
  throw new Error("DEAD_LETTER_REPLAY_ENABLED may be true on Stage only, and is false everywhere else");
}

const CANCELLED = "opportunity.cancelled";
const payloadOf = (item: HeldDeadLetter): Record<string, unknown> => {
  const payload = item.event?.payload;
  return payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
};

/** The handler works on the record the payload names; it has to be the one that is shown and recorded. */
const ofItsRecord = (item: HeldDeadLetter): ReplayRefusal | null => {
  const id = payloadOf(item).opportunity_id;
  return typeof id === "string" && id.toLowerCase() === item.letter.aggregateId ? null : "DEAD_LETTER_UNREADABLE";
};

/** A cancellation of the same opportunity stands in the same queue: it is replayed before anything that opens. */
const cancellationWaits = (item: HeldDeadLetter, all: readonly HeldDeadLetter[]): boolean =>
  all.some((other) => other.letter.eventType === CANCELLED && other.letter.aggregateId === item.letter.aggregateId);

/**
 * A publication creates the competition. Its cancellation, when one stands in the same queue, goes first: the
 * publication then creates the competition as cancelled (TD-006). One whose own end has passed is not
 * replayed: it would open a competition that can admit nobody. Whether the opportunity is still published is
 * not asked of opportunity-service (D-061); a cancellation reaches this service as its own event.
 *
 * The handler does not look at the end again, as it does not for an ordinary delivery. A publication applied
 * in the moment after its end leaves a competition that is open and unactivated: it admits nothing, the end
 * job decides no outcome for it (TD-014), and it ends with its cancellation or with an activation dated
 * before the end.
 */
const publication: ReplayRule = async (item, all) => {
  const wrong = ofItsRecord(item);
  if (wrong) return wrong;
  if (cancellationWaits(item, all)) return "DEAD_LETTER_ORDER";
  const end = payloadOf(item).end_time;
  if (typeof end !== "string" || !Number.isFinite(Date.parse(end))) return "DEAD_LETTER_UNREADABLE";
  const [{ passed }] = await query<{ passed: boolean }>("SELECT $1::timestamptz <= clock_timestamp() AS passed", [new Date(Date.parse(end)).toISOString()]);
  return passed ? "DEAD_LETTER_TOO_LATE" : null;
};

/**
 * An activation needs its competition: without one the publication has to be applied first. For a closed or
 * cancelled competition it comes too late. For one that is activated already it is let through and ends
 * without effect, which takes the message out of the queue. The handler checks the same inside its own
 * transaction, and the time against the end.
 *
 * Its cancellation, when one stands in the same queue, goes first: an activation applied before it would open
 * admission for an opportunity that is cancelled, and offers could be taken until someone replayed the other.
 */
const activation: ReplayRule = async (item, all) => {
  const wrong = ofItsRecord(item);
  if (wrong) return wrong;
  if (cancellationWaits(item, all)) return "DEAD_LETTER_ORDER";
  const [known] = await query<{ phase: string }>("SELECT phase FROM competition_opportunity WHERE opportunity_id = $1", [item.letter.aggregateId]);
  if (!known) return "DEAD_LETTER_ORDER";
  return known.phase === "open" ? null : "DEAD_LETTER_TOO_LATE";
};

/** The handler keeps only an answer newer than the stored one, so a late delivery overwrites nothing. */
const compliance: ReplayRule = (item) => ofItsRecord(item) ?? (typeof payloadOf(item).party_id === "string" ? null : "DEAD_LETTER_UNREADABLE");

/**
 * The event types this service replays. Each handler is safe when repeated and when late.
 *
 * Not here, and therefore refused: `config.published`, whose content the reconciliation fetches by itself. The
 * payment events are refused by the shared code before this list is looked at, and the queue of held payment
 * events is another queue that this command never reads.
 */
export const REPLAY_RULES: Readonly<Record<string, ReplayRule>> = {
  [CANCELLED]: ofItsRecord,
  "opportunity.published": publication,
  "opportunity.activated": activation,
  "opportunity.participant_compliance_changed": compliance,
};

/** Only the handlers of the listed types: an event outside the list has no way to one from here. */
const HANDLERS: Readonly<Record<string, (event: Envelope) => Promise<void>>> = {
  [CANCELLED]: onOpportunityCancelled,
  "opportunity.published": onOpportunityPublished,
  "opportunity.activated": onOpportunityActivated,
  "opportunity.participant_compliance_changed": onParticipantComplianceChanged,
};

/**
 * The state of the record an event is about, in one value. For a compliance answer that is the stored answer
 * of that participant; for the others the competition, its lock version and a cancellation kept ahead.
 */
async function stateOf(event: Envelope): Promise<string | null> {
  if (event.event_type === "opportunity.participant_compliance_changed") {
    return (await query<{ state: string }>(
      "SELECT complete::text || ':' || event_time::text AS state FROM participant_compliance WHERE opportunity_id = $1 AND party_id = $2",
      [event.aggregate_id, String(event.payload.party_id)]))[0]?.state ?? null;
  }
  const [row] = await query<{ competition: string | null; lock: string | null; ahead: string | null }>(
    `SELECT (SELECT phase || ':' || coalesce(activated_at::text, '-') || ':' || coalesce(rule_version, '-')
               FROM competition_opportunity WHERE opportunity_id = $1) AS competition,
            (SELECT lock_version::text FROM competition_lock WHERE opportunity_id = $1) AS lock,
            (SELECT coalesce(applied_at::text, 'waiting') FROM opportunity_cancellation_ahead WHERE opportunity_id = $1) AS ahead`,
    [event.aggregate_id]);
  if (row.competition === null && row.lock === null && row.ahead === null) return null;
  return `${row.competition ?? "-"}|${row.lock ?? "-"}|${row.ahead ?? "-"}`;
}

/** One reading or replay at a time in the whole service, held by a database session. */
async function alone<T>(work: () => Promise<T>): Promise<{ value: T } | null> {
  const client = await getPool().connect();
  let broken: Error | undefined;
  try {
    const { rows } = await client.query<{ mine: boolean }>("SELECT pg_try_advisory_lock(hashtext('dead_letter_replay')) AS mine");
    if (!rows[0].mine) return null;
    try {
      return { value: await work() };
    } finally {
      // A session that cannot give the lock back is closed: the server then ends the lock.
      await client.query("SELECT pg_advisory_unlock(hashtext('dead_letter_replay'))").catch((err) => { broken = err as Error; });
    }
  } finally {
    client.release(broken);
  }
}

const replay = deadLetterReplay<Envelope>({
  queue: INBOX, access: brokerAccess, rules: REPLAY_RULES, handlers: HANDLERS, once: handleOnce, alone, stateOf,
  log: (event, detail) => console.log(JSON.stringify({ service: "competition-service", event, ...detail })),
  query: (sql, params) => query(sql, params) as Promise<never[]>,
});

function open(): typeof replay {
  if (!deadLetterReplayOpen()) throw conflict("DEAD_LETTER_REPLAY_CLOSED", "Dead letters are not replayed on this server. Nothing was changed.");
  return replay;
}

export const listDeadLetters = async () => open().list();
/** The record stays readable when the replay is closed. */
export const deadLetterCommands = async () => ({ open: deadLetterReplayOpen(), commands: await replay.commands() });
export const requestReplay = async (operatorId: string, input: { eventId: string; sha256: string; reason: string }) => open().request(operatorId, input);
export const confirmReplay = async (operatorId: string, commandId: string) => open().confirm(operatorId, commandId);
