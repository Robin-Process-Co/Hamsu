import { deadLetterReplay, type ReplayRule } from "@hamsu/shared";
import { brokerAccess, handleOnce } from "../infra/amqp";
import { getPool, query } from "../infra/db";
import { conflict } from "../infra/errors";
import type { Envelope } from "../infra/outbox";
import { EVENT_HANDLERS } from "./lifecycle";

export const INBOX = "opportunity-service.inbox";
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

/** The handler works on the record the payload names; it has to be the one that is shown and recorded. */
const ofItsRecord: ReplayRule = ({ letter, event }) => {
  const payload = event?.payload as { opportunity_id?: unknown } | null | undefined;
  const id = payload && typeof payload === "object" ? payload.opportunity_id : undefined;
  return typeof id === "string" && id.toLowerCase() === letter.aggregateId ? null : "DEAD_LETTER_UNREADABLE";
};

/**
 * The event types this service replays: how far a competition has come. Each handler changes only the state
 * of its opportunity, and a second or a late delivery changes nothing that a timely one would not have.
 *
 * Not here, and therefore refused: `competition.remainder_requested`, which would publish a new opportunity
 * counted from now, and `config.published`, whose content the reconciliation fetches by itself.
 */
export const REPLAY_RULES: Readonly<Record<string, ReplayRule>> = {
  "competition.allocation_started": ofItsRecord,
  "competition.closed_no_winner": ofItsRecord,
  "competition.closed_allocated": ofItsRecord,
};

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
  queue: INBOX, access: brokerAccess, rules: REPLAY_RULES, handlers: EVENT_HANDLERS, once: handleOnce, alone,
  stateOf: async (event) => (await query<{ state: string }>(
    "SELECT state || ':' || row_version::text AS state FROM opportunity WHERE opportunity_id = $1", [event.aggregate_id]))[0]?.state ?? null,
  log: (event, detail) => console.log(JSON.stringify({ service: "opportunity-service", event, ...detail })),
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
