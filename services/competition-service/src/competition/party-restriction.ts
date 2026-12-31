import { getPool, query, withTransaction, type Db } from "../infra/db";
import { freezeCompetitionsOf, FREEZING_CAUSE } from "./freeze";
import { dbClock, lockOrganizers, type ClockFn } from "./store";

/**
 * What this service knows of the identity restrictions of trading parties (identity-service is the
 * authority; contract: `Docs/proposals/trading-party-identity.md`, party restrictions).
 *
 * This is the copy only. It changes no deadline and stops nothing: the pauses, freezes and holds of
 * Decisions D-229, D-237, D-238, D-242, D-251 and D-260 read it and are built on top of it. The
 * decision at establishment does not read it either; that one asks identity for the standing.
 */
export const PARTY_RESTRICTION_CHANGED = "identity.party_restriction_changed";

/**
 * Closed unless exactly "true": then nothing is consumed, no comparison runs, the state of every
 * party stays unknown, and nothing in this service reads the copy, so nothing waits for it.
 */
export const partyRestrictionSyncEnabled = (): boolean => process.env.PARTY_RESTRICTION_SYNC_ENABLED === "true";

/** The numbers of the contract, as for the fee debts. A longer limit would let an unnoticed outage hide a restriction. */
export const PARTY_RESTRICTION_POLICY = {
  /** Pause between two comparisons with identity's snapshot. */
  compareSeconds: 60,
  /** From this age of the last complete comparison on, the state counts as unknown. */
  unknownAfterSeconds: 900,
  /** How far the clocks of the two databases may differ when the age of a snapshot is checked. */
  clockToleranceSeconds: 30,
} as const;

/** A cause this service has rules for. Any other name is kept and read as a restriction, never as clear. */
export const KNOWN_CAUSES = ["passport_expired", "verification_revoked"] as const;

export type RestrictionCause = { cause: string; since: string };
/** One revision of a party's state, as an event or a snapshot row gives it: the full state, not a difference. */
export type PartyRestriction = {
  party_id: string;
  restricted: boolean;
  causes: RestrictionCause[];
  revision: number;
  occurred_at: string;
};
export type PartyRestrictionSnapshot = { snapshotAt: string; parties: PartyRestriction[] };

/** Names the field, never its value. */
export class PartyRestrictionInvalid extends Error {
  constructor(field: string) {
    super(`PARTY_RESTRICTION_INVALID: ${field}`);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UTC = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,9})?Z$/;
const CAUSE = /^[a-z][a-z_]{2,63}$/;

export function utcTime(value: unknown, field: string): string {
  if (typeof value !== "string" || !UTC.test(value) || Number.isNaN(Date.parse(value))) throw new PartyRestrictionInvalid(field);
  return value;
}

/**
 * Reads one revision and refuses everything the contract does not allow: a refused state is never
 * taken as "clear". A cause name this service does not know is accepted and counts as a restriction.
 */
export function readPartyRestriction(value: unknown): PartyRestriction {
  const row = (value ?? {}) as Record<string, unknown>;
  const partyId = row.party_id;
  if (typeof partyId !== "string" || !UUID.test(partyId)) throw new PartyRestrictionInvalid("party_id");
  const revision = row.revision;
  if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1) throw new PartyRestrictionInvalid("revision");
  const occurredAt = utcTime(row.occurred_at, "occurred_at");
  if (!Array.isArray(row.causes)) throw new PartyRestrictionInvalid("causes");
  const causes = row.causes.map((entry: unknown): RestrictionCause => {
    const item = (entry ?? {}) as Record<string, unknown>;
    if (typeof item.cause !== "string" || !CAUSE.test(item.cause)) throw new PartyRestrictionInvalid("causes.cause");
    const since = utcTime(item.since, "causes.since");
    // A cause cannot have begun after the revision that states it.
    if (Date.parse(since) > Date.parse(occurredAt)) throw new PartyRestrictionInvalid("causes.since");
    return { cause: item.cause, since };
  });
  // Sorted by cause, each cause once: one state has one form.
  for (let i = 1; i < causes.length; i += 1) {
    if (causes[i - 1].cause >= causes[i].cause) throw new PartyRestrictionInvalid("causes");
  }
  // `restricted` is true exactly when a cause is stated; a state that contradicts itself is no state.
  if (typeof row.restricted !== "boolean" || row.restricted !== causes.length > 0) throw new PartyRestrictionInvalid("restricted");
  return { party_id: partyId.toLowerCase(), restricted: row.restricted, causes, revision, occurred_at: occurredAt };
}

const ROWS = `jsonb_to_recordset($1::jsonb) AS x(party_id uuid, revision bigint, causes jsonb, occurred_at timestamptz)`;

/**
 * Keeps the highest revision of each party; an equal or lower one changes nothing, so events may be
 * repeated or arrive in any order and no marker of processed events is needed. Rows are written in
 * one order, so two writers cannot block each other.
 */
export async function recordPartyRestrictions(parties: PartyRestriction[], db: Db = getPool()): Promise<number> {
  const rows = await query<{ party_id: string }>(
    `INSERT INTO party_restriction AS r (party_id, revision, causes, occurred_at)
     SELECT party_id, revision, causes, occurred_at FROM ${ROWS} ORDER BY party_id
     ON CONFLICT (party_id) DO UPDATE SET revision = EXCLUDED.revision, causes = EXCLUDED.causes, occurred_at = EXCLUDED.occurred_at, recorded_at = clock_timestamp()
     WHERE EXCLUDED.revision > r.revision
     RETURNING r.party_id`,
    [JSON.stringify(parties)], db);
  return rows.length;
}

/**
 * Applies one `identity.party_restriction_changed` event. An event that cannot be read says that
 * something changed and not what, so an earlier "clear" must not go on standing: the copy counts as
 * unknown from that moment until a comparison that began afterwards has succeeded. The event is
 * still refused, so it is delivered again and ends in the dead-letter queue as evidence.
 */
export async function applyPartyRestrictionEvent(payload: unknown, clockFn: ClockFn = dbClock): Promise<void> {
  let state: PartyRestriction;
  try {
    state = readPartyRestriction(payload);
  } catch (err) {
    await markUnreadableEvent();
    throw err;
  }
  // The state and what follows from it at once are committed together.
  await withTransaction(async (db) => {
    // Before the state is written: an activation of this organizer's competition either committed
    // before this point and is seen by the freeze below, or waits and reads the state written here.
    await lockOrganizers(db, revoked([state]));
    await recordPartyRestrictions([state], db);
    await freezeCompetitionsOf(db, revoked([state]), clockFn);
  });
}

/** An event about a restriction arrived and could not be read, for whatever reason: see `applyPartyRestrictionEvent`. */
export async function markUnreadableEvent(): Promise<void> {
  await query(`UPDATE party_restriction_sync SET unreadable_event_at = clock_timestamp()`);
}

const revoked = (parties: PartyRestriction[]): string[] =>
  parties.filter((party) => party.causes.some((item) => item.cause === FREEZING_CAUSE)).map((party) => party.party_id);

const failed = (code: string) => Object.assign(new Error(code), { partyRestrictionCode: code });

/**
 * One comparison with identity: applies its complete snapshot and records that the copy was right
 * when the read began, or at the time of the snapshot if that is earlier. A snapshot from before the
 * read began is an old state, whatever it holds, and is refused; so is one from the future, which
 * would hide such a lag. The snapshot lists every party that ever had a revision, so a party known
 * here that it leaves out, or gives with a lower revision, means it is not identity's whole state;
 * then nothing is applied. A failure leaves the time of the last comparison as it is, so the state
 * ages into unknown.
 *
 * Known limit: a revision that identity timed before `snapshot_at` but committed after the page was
 * read is in neither the snapshot nor, if its event was lost too, the copy. The copy is then behind
 * by that revision until the next comparison, one interval later, finds it.
 */
export async function comparePartyRestrictions(
  fetchSnapshot: () => Promise<PartyRestrictionSnapshot>,
  clockFn: ClockFn = dbClock,
): Promise<{ ok: true; changed: number } | { ok: false; code: string }> {
  try {
    const begun = (await query<{ at: string }>(`SELECT clock_timestamp()::text AS at`))[0].at;
    const snapshot = await fetchSnapshot();
    const current = await query<{ current: boolean }>(
      `SELECT $1::timestamptz BETWEEN $2::timestamptz - t.span AND clock_timestamp() + t.span AS current
         FROM (SELECT make_interval(secs => $3::float8) AS span) t`,
      [snapshot.snapshotAt, begun, PARTY_RESTRICTION_POLICY.clockToleranceSeconds],
    );
    if (!current[0].current) throw failed("PARTY_RESTRICTION_SNAPSHOT_NOT_CURRENT");
    const changed = await withTransaction(async (db) => {
      await lockOrganizers(db, revoked(snapshot.parties));
      const written = await recordPartyRestrictions(snapshot.parties, db);
      const missing = await query(
        `SELECT 1 FROM party_restriction r WHERE r.occurred_at < $2::timestamptz
           AND NOT EXISTS (SELECT 1 FROM ${ROWS} WHERE x.party_id = r.party_id AND x.revision >= r.revision) LIMIT 1`,
        [JSON.stringify(snapshot.parties), snapshot.snapshotAt], db);
      if (missing.length > 0) throw failed("PARTY_RESTRICTION_SNAPSHOT_INCOMPLETE");
      // Every revoked organizer of the snapshot, not only the changed ones: a competition that became
      // active while the copy was unknown is frozen by the comparison that makes it known.
      await freezeCompetitionsOf(db, revoked(snapshot.parties), clockFn);
      await query(
        `UPDATE party_restriction_sync SET compared_at = GREATEST(compared_at, LEAST($1::timestamptz, $2::timestamptz)), last_attempt_at = clock_timestamp(), last_error = NULL`,
        [begun, snapshot.snapshotAt], db);
      return written;
    });
    return { ok: true, changed };
  } catch (err) {
    const known = (err as { partyRestrictionCode?: unknown }).partyRestrictionCode;
    const code = typeof known === "string" ? known : err instanceof PartyRestrictionInvalid ? "PARTY_RESTRICTION_SNAPSHOT_INVALID" : "PARTY_RESTRICTION_COMPARISON_FAILED";
    await query(`UPDATE party_restriction_sync SET last_attempt_at = clock_timestamp(), last_error = $1`, [code]).catch(() => undefined);
    return { ok: false, code };
  }
}

/**
 * The state of one party in the copy. `unknown` while no complete comparison is recent enough, or
 * none has begun since an event that could not be read: then
 * a restriction on record may have been cleared and a clear party may have been restricted, so the
 * caller takes no step it cannot undo and changes no stored deadline. A party without a row was
 * never restricted.
 */
export type RestrictionState = { state: "unknown" } | { state: "known"; restricted: boolean; causes: RestrictionCause[]; revision: number | null };

export async function partyRestrictionState(partyId: string, db: Db = getPool()): Promise<RestrictionState> {
  const rows = await query<{ known: boolean; causes: RestrictionCause[] | null; revision: string | null }>(
    `SELECT COALESCE((SELECT s.compared_at > clock_timestamp() - make_interval(secs => $2::float8)
                             AND (s.unreadable_event_at IS NULL OR s.compared_at > s.unreadable_event_at)
                        FROM party_restriction_sync s), FALSE) AS known,
            (SELECT r.causes FROM party_restriction r WHERE r.party_id = $1) AS causes,
            (SELECT r.revision FROM party_restriction r WHERE r.party_id = $1) AS revision`,
    [partyId, PARTY_RESTRICTION_POLICY.unknownAfterSeconds], db);
  if (!rows[0].known) return { state: "unknown" };
  const causes = rows[0].causes ?? [];
  return { state: "known", restricted: causes.length > 0, causes, revision: rows[0].revision === null ? null : Number(rows[0].revision) };
}
