import { BadRequestException } from "@nestjs/common";
import type { PoolClient } from "pg";
import { v4 as uuidv4 } from "uuid";
import { query, queryOn, withTransaction } from "../db";

/**
 * Identity restrictions of a trading party (D-221, D-222, D-229, D-239). Contract: `Docs/proposals/trading-party-identity.md` §4.6.
 * Two causes have a decided source. A fee debt has its own contract, and nothing else restricts a party here.
 */
export type RestrictionCause = "passport_expired" | "verification_revoked";

/** The whole state of a party after one change. No name, number or document date. */
export type PartyRestriction = {
  party_id: string;
  restricted: boolean;
  causes: { cause: RestrictionCause; since: string }[];
  revision: number;
  occurred_at: string;
};
export type PartyRestrictionPage = { snapshot_at: string; parties: PartyRestriction[]; next_cursor: string | null };

export const PARTY_RESTRICTION_CHANGED = "identity.party_restriction_changed";
export const SNAPSHOT_PAGE_SIZE = 500;

type Row = { trading_party_id: string; revision: number; passport_expired_since: Date | null; verification_revoked_since: Date | null; occurred_at: Date };
const COLUMNS = "trading_party_id, revision, passport_expired_since, verification_revoked_since, occurred_at";

function restrictionOf(row: Row): PartyRestriction {
  const causes: PartyRestriction["causes"] = [];
  if (row.passport_expired_since) causes.push({ cause: "passport_expired", since: row.passport_expired_since.toISOString() });
  if (row.verification_revoked_since) causes.push({ cause: "verification_revoked", since: row.verification_revoked_since.toISOString() });
  return { party_id: row.trading_party_id, restricted: causes.length > 0, causes, revision: row.revision, occurred_at: row.occurred_at.toISOString() };
}

const latest = async (partyId: string, on: typeof query): Promise<Row | undefined> =>
  (await on<Row>(`SELECT ${COLUMNS} FROM party_restriction_revision WHERE trading_party_id = $1 ORDER BY revision DESC LIMIT 1`, [partyId])).rows[0];

/** One change of a party at a time, also across instances. */
const lockParty = (client: PoolClient, partyId: string) =>
  client.query(`SELECT pg_advisory_xact_lock(hashtext('party_restriction'), hashtext($1))`, [partyId]);

/**
 * Records that a cause holds, or no longer holds, and its event in the caller's transaction. Null when nothing changes.
 *
 * `verification_revoked` has no caller: who may revoke is the owner's decision (D-222). The command that will
 * exist records the deciding person, the reason and the evidence itself.
 */
export async function recordRestriction(
  client: PoolClient, partyId: string, cause: RestrictionCause, holds: boolean,
): Promise<PartyRestriction | null> {
  await lockParty(client, partyId);
  const on = queryOn(client);
  const before = await latest(partyId, on);
  const since = { passport_expired: before?.passport_expired_since ?? null, verification_revoked: before?.verification_revoked_since ?? null };
  if ((since[cause] !== null) === holds) return null;
  // Never before the last change, whatever the clock does.
  const { rows: clock } = await on<{ at: Date }>(
    `SELECT GREATEST(date_trunc('milliseconds', clock_timestamp()), $1::timestamptz) AS at`, [before?.occurred_at ?? null]);
  since[cause] = holds ? clock[0].at : null;
  const { rows } = await on<Row>(
    `INSERT INTO party_restriction_revision (${COLUMNS}) VALUES ($1,$2,$3,$4,$5) RETURNING ${COLUMNS}`,
    [partyId, (before?.revision ?? 0) + 1, since.passport_expired, since.verification_revoked, clock[0].at],
  );
  const changed = restrictionOf(rows[0]);
  await on(
    `INSERT INTO outbox_message (outbox_id, event_id, aggregate_id, event_type, schema_version, payload, headers, status, created_at)
     VALUES ($1,$2,$3,$4,1,$5::jsonb,$6::jsonb,'pending',clock_timestamp())`,
    [uuidv4(), uuidv4(), changed.party_id, PARTY_RESTRICTION_CHANGED, JSON.stringify(changed), JSON.stringify({ actor_id: "system" })],
  );
  return changed;
}

/**
 * What the verified passports of each party say today. The last day of a passport is a day in Tehran and still valid (D-229).
 *
 * Only a party that is identified by passport: an Iranian person is identified by the national number. A renewed passport
 * takes the place of the one it replaces. `undecided`: some passports are valid and others are not, or a last day is not
 * recorded. No decision says what follows (OD-108), so nothing is changed for such a party.
 */
const PASSPORT_STATES = `SELECT i.trading_party_id,
    CASE WHEN bool_and(COALESCE(i.expires_on < t.today, FALSE)) THEN 'expired'
         WHEN bool_and(COALESCE(i.expires_on >= t.today, FALSE)) THEN 'valid'
         ELSE 'undecided' END AS state
  FROM trading_party_identifier i CROSS JOIN (SELECT (COALESCE($2::timestamptz, clock_timestamp()) AT TIME ZONE 'Asia/Tehran')::date AS today) t
  WHERE i.identifier_scheme = 'passport' AND ($1::uuid IS NULL OR i.trading_party_id = $1::uuid)
    AND NOT EXISTS (SELECT 1 FROM trading_party_identifier n WHERE n.replaces_identifier_id = i.trading_party_identifier_id AND n.identifier_scheme = 'passport')
    AND NOT EXISTS (SELECT 1 FROM trading_party_identifier n WHERE n.trading_party_id = i.trading_party_id AND n.identifier_scheme = 'ir_person_national_id')
    AND NOT EXISTS (SELECT 1 FROM trading_party_mapping m WHERE m.recorded_id = i.trading_party_id)
  GROUP BY i.trading_party_id`;

type PassportState = "expired" | "valid" | "undecided";
/** What the passports of one party say now, or at another moment. Null when it has none that counts. */
export const passportState = async (partyId: string, on: typeof query = query, at: Date | null = null): Promise<PassportState | null> =>
  (await on<{ state: PassportState }>(PASSPORT_STATES, [partyId, at])).rows[0]?.state ?? null;

/**
 * Records what the passports say now, for every party whose record says otherwise. Safe to repeat and to run twice at once.
 * A party that cannot be recorded does not keep the others from it; the check fails afterwards, so nobody takes it for complete.
 */
export async function applyPassportExpiry(): Promise<{ changed: number; undecided: number }> {
  const { rows } = await query<{ id: string; state: PassportState; recorded: boolean }>(
    `SELECT p.trading_party_id AS id, p.state, COALESCE(r.passport_expired_since IS NOT NULL, FALSE) AS recorded
     FROM (${PASSPORT_STATES}) p LEFT JOIN LATERAL (
       SELECT passport_expired_since FROM party_restriction_revision x
       WHERE x.trading_party_id = p.trading_party_id ORDER BY x.revision DESC LIMIT 1) r ON TRUE
     ORDER BY p.trading_party_id`,
    [null, null],
  );
  let changed = 0;
  const failures: unknown[] = [];
  for (const { id, state, recorded } of rows) {
    if (state === "undecided" || (state === "expired") === recorded) continue;
    const written = await withTransaction(async (client) => {
      await lockParty(client, id);
      // Read again behind the lock: a renewal may have been approved meanwhile.
      const now = await passportState(id, queryOn(client));
      return now === "expired" || now === "valid" ? recordRestriction(client, id, "passport_expired", now === "expired") : null;
    }).catch((err: unknown) => {
      failures.push(err);
      return null;
    });
    if (written) changed += 1;
  }
  if (failures.length > 0) {
    throw new Error(`PASSPORT_CHECK_INCOMPLETE: ${failures.length} parties, first: ${String((failures[0] as Error)?.message ?? failures[0])}`);
  }
  return { changed, undecided: rows.filter((r) => r.state === "undecided").length };
}

/**
 * Why the identity of a party is not valid now. The passport is asked directly as well, so the answer does not wait for
 * the next check; a recorded expiry holds until the check has seen the renewal.
 */
export async function restrictionReasons(partyId: string, on: typeof query = query): Promise<("IDENTITY_EXPIRED" | "IDENTITY_REVOKED")[]> {
  const row = await latest(partyId, on);
  const expired = Boolean(row?.passport_expired_since) || (await passportState(partyId, on)) === "expired";
  return [...(expired ? ["IDENTITY_EXPIRED" as const] : []), ...(row?.verification_revoked_since ? ["IDENTITY_REVOKED" as const] : [])];
}

const UTC = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const cursorInvalid = () => new BadRequestException({ code: "CURSOR_INVALID", message: "The cursor is not one of this snapshot" });

function readCursor(cursor: unknown): { snapshotAt: string; after: string } | null {
  if (cursor === undefined) return null;
  if (typeof cursor !== "string" || cursor.length > 200) throw cursorInvalid();
  const [snapshotAt, after, ...rest] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
  if (rest.length > 0 || !UTC.test(snapshotAt ?? "") || !Number.isFinite(Date.parse(snapshotAt)) || !UUID.test(after ?? "")) throw cursorInvalid();
  return { snapshotAt, after };
}

/**
 * One page of every party that was ever restricted, each with the revision it had at `snapshot_at`. The first page
 * checks the passports, so a snapshot is never older than its time says, and fixes `snapshot_at`; the cursor carries it.
 * It is never before a recorded change: after a backwards step of the clock a restricted party would otherwise be missing.
 * A change whose transaction had not committed when a page was read is missing; a reader that knows it asks again.
 */
export async function partyRestrictionSnapshot(cursor: unknown, pageSize = SNAPSHOT_PAGE_SIZE): Promise<PartyRestrictionPage> {
  const from = readCursor(cursor);
  if (!from) await applyPassportExpiry();
  const snapshotAt = from?.snapshotAt
    ?? (await query<{ at: Date }>(
      `SELECT GREATEST(date_trunc('milliseconds', clock_timestamp()), (SELECT max(occurred_at) FROM party_restriction_revision)) AS at`)).rows[0].at.toISOString();
  const { rows } = await query<Row>(
    `SELECT DISTINCT ON (trading_party_id) ${COLUMNS} FROM party_restriction_revision
     WHERE occurred_at <= $1::timestamptz AND ($2::uuid IS NULL OR trading_party_id > $2::uuid)
     ORDER BY trading_party_id, revision DESC LIMIT $3`,
    [snapshotAt, from?.after ?? null, pageSize + 1],
  );
  const page = rows.slice(0, pageSize);
  return {
    snapshot_at: snapshotAt,
    parties: page.map(restrictionOf),
    next_cursor: rows.length > pageSize ? Buffer.from(`${snapshotAt}|${page[page.length - 1].trading_party_id}`, "utf8").toString("base64url") : null,
  };
}
