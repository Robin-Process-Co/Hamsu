import { createHash, randomUUID } from "crypto";
import type { PoolClient } from "pg";
import { getPool, query, withTransaction, type Db } from "../infra/db";
import { badRequest, conflict, DomainError, notFound, unavailable } from "../infra/errors";
import type { Actor } from "../infra/identity";
import { cancelPendingJobs, deferJob, finishJob, scheduleJob, type Job } from "../infra/jobs";
import { enqueueEvent } from "../infra/outbox";
import { partyStandingPort } from "../infra/party-standing-port";
import { inGroups, testMarkOf, testStandingForMark, testStandingOf, type TestListing } from "../infra/party-test-standing-port";
import { syntheticOnly } from "../infra/synthetic-only";
import { confirmationRetrySeconds, resultConfirmationPort, type IssuedCode, type Verified } from "../infra/result-confirmation-port";
import { addHours, releaseAllocation, RESERVATION_JOB, settleOutcome } from "./closure";
import { reviewAtSuspension, reviewWindowAfterHold } from "./confirmation-review";
import { postEstablishedDebts } from "./fee-debt";
import { issueEstablishedInvoices, readInvoiceIssuance } from "./invoice-issuance";
import { bumpLock, dbClock, loadCompetition, lockCompetition, type Clock, type ClockFn, type Competition } from "./store";

/**
 * Confirmation of an announced result and establishment of the transaction (Decision D-291;
 * contract: `Docs/proposals/result-confirmation.md`).
 *
 * - The organizer and the selected participant each confirm with a one-time code that
 *   identity-service issues and checks. No code and no mobile number is held here.
 * - A confirmation alone creates nothing. When both confirmations of an allocation exist, the
 *   allocation is established, which is the disclosure authorization of its two parties, and both
 *   fee debts are recorded, all in one transaction under the competition lock.
 * - The hold of TD-049 (OD-091 is open): while either party of the allocation is not in order, or
 *   cannot be read, the establishment waits. Nothing lapses and nothing is charged because of the
 *   hold. The party itself is asked, not the account that confirmed: a confirmation stands when a
 *   company's representative is replaced afterwards (owner amendment of 2026-12-30 to D-291).
 * - A participant who does not confirm inside the window loses the allocation; an organizer who
 *   does not confirm suspends it for review (Decision D-323, `confirmation-review.ts`).
 * - No window runs while the code cannot be asked for (the feature is closed): such an allocation
 *   is held, neither lapsed nor suspended, and gets a full new window when the feature is open.
 * - A confirmation is a row of `result_confirmation`. A `confirmed_at` written before D-291 has no
 *   such row and does not count; that participant confirms again.
 */
export const ESTABLISHMENT_JOB = "allocation_establishment";

type Side = "organizer" | "participant";
type Row = {
  allocation_id: string;
  opportunity_id: string;
  offer_id: string;
  participant_party_id: string;
  accepted_quantity: string;
  unit_price: string;
  status: "provisional" | "finalized" | "released" | "superseded";
  is_reserve_invitation: boolean;
  reservation_expires_at: Date | null;
  confirmed_at: Date | null;
  organizer_confirmed_at: Date | null;
  established_at: Date | null;
  confirmation_suspended_at: Date | null;
  confirmation_suspension_reason: string | null;
  confirmation_window_held_at: Date | null;
  establishment_referred_at: Date | null;
  release_reason: string | null;
};
type Confirmer = { account_id: string; party_id: string };

const REQUEST_ID = /^[A-Za-z0-9._:-]{1,200}$/;
const CODE = /^[0-9]{4,10}$/;

async function loadRows(db: Db, opportunityId: string): Promise<Row[]> {
  return query<Row>(
    // The confirmation times come from the records, never from the allocation's own columns: a
    // `confirmed_at` of the rule before D-291 is not a verified confirmation.
    `SELECT a.allocation_id, a.opportunity_id, a.offer_id, a.participant_party_id, a.accepted_quantity::text, a.unit_price::text, a.status,
            a.is_reserve_invitation, a.reservation_expires_at,
            (SELECT c.verified_at FROM result_confirmation c WHERE c.allocation_id = a.allocation_id AND c.side = 'participant') AS confirmed_at,
            (SELECT c.verified_at FROM result_confirmation c WHERE c.allocation_id = a.allocation_id AND c.side = 'organizer') AS organizer_confirmed_at,
            a.established_at, a.confirmation_suspended_at, a.confirmation_suspension_reason, a.confirmation_window_held_at,
            a.establishment_referred_at, a.release_reason
       FROM allocation a WHERE a.opportunity_id = $1 ORDER BY a.created_at, a.allocation_id`,
    [opportunityId],
    db,
  );
}

const ownTime = (row: Row, side: Side) => (side === "participant" ? row.confirmed_at : row.organizer_confirmed_at);
const otherTime = (row: Row, side: Side) => (side === "participant" ? row.organizer_confirmed_at : row.confirmed_at);
const iso = (value: Date | null) => (value === null ? null : value.toISOString());
/** Still waiting for confirmations: selected, not suspended, window not over. */
const isOpen = (row: Row, clock: Clock) =>
  row.status === "provisional" && !row.confirmation_suspended_at && !row.confirmation_window_held_at &&
  row.reservation_expires_at !== null && clock.ms < BigInt(row.reservation_expires_at.getTime());
const notAvailable = () => unavailable("CONFIRMATION_NOT_AVAILABLE", "The confirmation cannot be handled now");

function stateOf(row: Row, side: Side): string {
  if (row.status === "finalized") return "established";
  if (row.status !== "provisional") return row.release_reason === "response_deadline_expired" ? "lapsed" : "released";
  if (row.confirmation_suspended_at) return "suspended";
  const own = ownTime(row, side);
  const other = otherTime(row, side);
  if (own && other) return "establishment_pending";
  if (own) return "awaiting_other_side";
  return other ? "awaiting_you" : "announced";
}

/** One allocation as its own party reads it. Nothing of the other side but whether it is pending. */
function view(row: Row, side: Side, clock: Clock) {
  return {
    allocationId: row.allocation_id,
    state: stateOf(row, side),
    ownConfirmedAt: iso(ownTime(row, side)),
    otherSidePending: row.status === "provisional" && otherTime(row, side) === null,
    // A held window has no end yet: it gets a full one when the code can be asked for.
    confirmDeadline: row.confirmation_window_held_at ? null : iso(row.reservation_expires_at),
    windowHeld: row.status === "provisional" && row.confirmation_window_held_at !== null,
    referredAt: row.status === "provisional" ? iso(row.establishment_referred_at) : null,
    serverTime: clock.iso,
    establishedAt: iso(row.established_at),
    endReason: row.status === "released" ? row.release_reason : row.confirmation_suspension_reason,
    // Moved windows come with the verified disruption record (OD-103); none is built yet.
    extension: null,
  };
}

function guardOpen(row: Row, side: Side, clock: Clock): void {
  if (row.status !== "provisional" || row.confirmation_suspended_at) {
    throw conflict("CONFIRMATION_NOT_OPEN", "This result is no longer open for confirmation");
  }
  if (ownTime(row, side)) throw conflict("CONFIRMATION_ALREADY_RECORDED", "This side has already confirmed");
  if (row.confirmation_window_held_at) throw notAvailable();
  if (!isOpen(row, clock)) throw conflict("CONFIRMATION_DEADLINE_PASSED", "The confirmation window is over");
}

export function confirmationBody(body: unknown): { requestId: string; code: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.requestId !== "string" || !REQUEST_ID.test(b.requestId) || typeof b.code !== "string" || !CODE.test(b.code)) {
    // The values are not echoed: a mistyped code must not reach a log through an error.
    throw badRequest("CONFIRMATION_REQUEST_INVALID", "requestId and code are required");
  }
  return { requestId: b.requestId, code: b.code };
}

function codeView(issued: Extract<IssuedCode, { kind: "code" }>) {
  return {
    requestId: issued.requestId, codeExpiresAt: issued.expiresAt, resendAvailableAt: issued.resendAvailableAt,
    attemptsLeft: issued.attemptsLeft, sendOutcome: issued.sendOutcome,
  };
}

/**
 * The TD-049 hold, read right now: which parties identity answers as clear, and for a held party
 * one of identity's reason names (a referred one when there is one). A party that cannot be read is in neither: the establishment waits.
 *
 * `test` is the answer for invoice issuance (D-362 item 4): where only test accounts may act, the
 * parties identity reports as listed test accounts now; null elsewhere. While issuance is disabled
 * the set is empty, and it issues nothing if issuance is enabled meanwhile.
 *
 * `listing` is the same reading kept whole for the test mark of `allocation.established`: it is read
 * where only test accounts may act whether or not issuance is enabled, and keeps apart the parties whose
 * answer could not be read; null elsewhere.
 */
type Listing = { listed: Set<string>; unread: Set<string> };
type Hold = { clear: Set<string>; held: Map<string, string>; test: Set<string> | null; listing: Listing | null };
async function standingNow(partyIds: string[]): Promise<Hold> {
  // What identity is asked is asked at the same time, in groups: these readings come before the transaction
  // of a confirmation, and one after the other an identity that does not answer would cost its wait once
  // for every party and could carry a confirmation past the end of its window. The two kinds of reading
  // run side by side, each with its own group size, so at most twice that many calls are open.
  const hold: Hold = { clear: new Set(), held: new Map(), test: null, listing: null };
  const [listing] = await Promise.all([
    syntheticOnly() ? testStandingOf(partyIds) : null,
    inGroups([...new Set(partyIds)], async (partyId) => {
      try {
        const answer = await partyStandingPort().standing(partyId);
        if (answer.standing === "clear") hold.clear.add(partyId);
        // The order of identity's reasons is not part of its contract: a reason that is referred wins.
        else hold.held.set(partyId, answer.reasons.find((r) => REFERRED.has(r)) ?? answer.reasons[0]);
      } catch {
        // Unreadable counts as not clear: the establishment waits.
      }
    }),
  ]);
  hold.listing = listing;
  hold.test = listing === null ? null : (await readInvoiceIssuance()).enabled ? listing.listed : new Set<string>();
  return hold;
}
/**
 * The test mark of an establishment (D-362). false where the environment's own gates decide. Where only
 * test accounts may act: true when both parties were read as listed test accounts, false when one was
 * read as not listed, and null, "not known", when neither of those could be said because an answer could
 * not be read. null is never a "no": nobody checked.
 */
const establishedAsTest = (listing: Listing | null, parties: string[]): boolean | null => testMarkOf(listing, parties);
/**
 * The listing for the mark of an event that is sent without a hold reading: asked before the transaction,
 * only where only test accounts may act. `undefined` elsewhere, which `testMarkOf` states as false.
 */
const listingFor = async (parties: Array<string | undefined>): Promise<TestListing | undefined> =>
  syntheticOnly() && parties.every((partyId) => typeof partyId === "string") ? testStandingForMark(parties as string[]) : undefined;
/** Holds that do not end by themselves go to the administrator once; an unverified identity only waits. */
const REFERRED = new Set(["TRADING_PARTY_SUPERSEDED", "PARTY_HOLDER_UNCLEAR"]);

const confirmersOf = (db: Db, allocationIds: string[]) =>
  query<Confirmer & { allocation_id: string }>(
    "SELECT allocation_id, account_id, party_id FROM result_confirmation WHERE allocation_id = ANY($1::uuid[])", [allocationIds], db);

/**
 * Records what identity verified, for every target still inside its own window. A verification at
 * or after an allocation's window end is never recorded for that allocation.
 */
async function recordVerified(
  db: PoolClient, competition: Competition, targets: Row[], side: Side, confirmationId: string, partyId: string,
  verified: Verified, requestId: string | null, clock: Clock, listing: TestListing | null | undefined,
): Promise<Row[]> {
  const verifiedMs = Date.parse(verified.verifiedAt);
  const recorded: Row[] = [];
  for (const row of targets) {
    if (row.status !== "provisional" || row.confirmation_suspended_at || !row.reservation_expires_at || ownTime(row, side)) continue;
    if (!(verifiedMs < row.reservation_expires_at.getTime())) continue;
    await query(
      `INSERT INTO result_confirmation
         (allocation_id, side, confirmation_id, party_id, account_id, request_id, verified_at, evidence_id, authority_id, recorded_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [row.allocation_id, side, confirmationId, partyId, verified.accountId, requestId, verified.verifiedAt, verified.evidenceId, verified.authorityId, clock.iso],
      db,
    );
    await query(
      side === "participant"
        ? "UPDATE allocation SET confirmed_at = $2, updated_at = $3 WHERE allocation_id = $1"
        : "UPDATE allocation SET organizer_confirmed_at = $2, updated_at = $3 WHERE allocation_id = $1",
      [row.allocation_id, verified.verifiedAt, clock.iso],
      db,
    );
    if (side === "participant") row.confirmed_at = new Date(verifiedMs);
    else row.organizer_confirmed_at = new Date(verifiedMs);
    await enqueueEvent(db, {
      eventType: "allocation.side_confirmed",
      aggregateId: competition.opportunityId,
      actorId: "system",
      payload: {
        allocation_id: row.allocation_id, opportunity_id: competition.opportunityId, side, confirmed_at: verified.verifiedAt,
        // The window end the side still pending has to meet.
        confirm_deadline: row.reservation_expires_at.toISOString(),
        participant_party_id: row.participant_party_id, organizer_party_id: competition.organizerPartyId,
        // D-362, the meaning of the mark on allocation.established: what identity said about both parties when this
        // confirmation was recorded. null: not known where only test accounts may act.
        synthetic_test: testMarkOf(listing, [competition.organizerPartyId, row.participant_party_id]),
      },
    });
    recorded.push(row);
  }
  return recorded;
}

/**
 * Establishes an allocation that has both confirmations, with its fee debts, or leaves it waiting.
 * `verified` is the hold answer read before the transaction; null means it was not read, and the
 * establishment job reads it. Returns whether the allocation was established.
 */
async function establishOrWait(db: PoolClient, competition: Competition, row: Row, hold: Hold | null, clock: Clock, schedule = true): Promise<boolean> {
  const confirmers = await confirmersOf(db, [row.allocation_id]);
  if (confirmers.length < 2 || row.status !== "provisional" || row.confirmation_suspended_at) return false;
  await cancelPendingJobs(db, ESTABLISHMENT_JOB, competition.opportunityId, { allocation_id: row.allocation_id });
  const parties = [competition.organizerPartyId, row.participant_party_id];
  if (hold !== null && parties.every((partyId) => hold.clear.has(partyId))) {
    await db.query("SAVEPOINT establishment");
    try {
      await query(
        `UPDATE allocation SET status = 'finalized', finalized_at = $2, established_at = $2, reservation_expires_at = NULL, updated_at = $2
          WHERE allocation_id = $1 AND status = 'provisional'`,
        [row.allocation_id, clock.iso],
        db,
      );
      await cancelPendingJobs(db, RESERVATION_JOB, competition.opportunityId, { allocation_id: row.allocation_id });
      // Decision D-326: the invoices are issued here, at establishment, when issuance is enabled.
      // No disclosure without the fee records and no fee record without the disclosure (D-337): one refuses, all go back.
      await issueEstablishedInvoices(db, row.allocation_id, clock, hold.test);
      await postEstablishedDebts(db, { allocationId: row.allocation_id, establishedAt: clock.iso, sourceEventId: null }, clock);
      await enqueueEvent(db, {
        eventType: "allocation.established",
        aggregateId: competition.opportunityId,
        actorId: "system",
        payload: {
          allocation_id: row.allocation_id, opportunity_id: competition.opportunityId, established_at: clock.iso,
          // Decision D-151: the owning service discloses delivery details to this counterparty only.
          participant_party_id: row.participant_party_id, organizer_party_id: competition.organizerPartyId,
          // D-362: true when this transaction was established where only test accounts may act and both parties
          // were reported as listed test accounts at that moment, the rule that also marks its invoices; it does
          // not depend on whether invoices are issued. Always stated; null when the listing could not be read.
          synthetic_test: establishedAsTest(hold.listing, parties),
        },
      });
      await db.query("RELEASE SAVEPOINT establishment");
      row.status = "finalized";
      row.established_at = new Date(Number(clock.ms));
      row.reservation_expires_at = null;
      return true;
    } catch (err) {
      await db.query("ROLLBACK TO SAVEPOINT establishment");
      // A refusal by name (no bound payment period, no fee record) is a wait; anything else is a fault.
      if (!(err instanceof DomainError)) throw err;
    }
  }
  const identityReason = hold === null ? null : parties.map((partyId) => hold.held.get(partyId)).find((r) => r !== undefined && REFERRED.has(r)) ?? null;
  if (identityReason !== null && !row.establishment_referred_at) {
    // The party is held for a reason that does not end by itself (a joined party, an unclear holder).
    // The wait could last for good, so the case goes to the administrator once. Still no lapse and
    // no charge; the job keeps trying, and what the administrator may do is not decided (OD-101).
    await query(
      "UPDATE allocation SET establishment_referred_at = $2, establishment_referral_reason = $3, updated_at = $2 WHERE allocation_id = $1",
      [row.allocation_id, clock.iso, identityReason], db);
    row.establishment_referred_at = new Date(Number(clock.ms));
    await enqueueEvent(db, {
      eventType: "allocation.establishment_referred",
      aggregateId: competition.opportunityId,
      actorId: "system",
      payload: {
        allocation_id: row.allocation_id, opportunity_id: competition.opportunityId, reason: "party_held", identity_reason: identityReason, referred_at: clock.iso,
        participant_party_id: row.participant_party_id, organizer_party_id: competition.organizerPartyId,
        // D-362: the mark as on allocation.established; null where only test accounts may act and it is not known.
        synthetic_test: testMarkOf(hold === null ? undefined : hold.listing, parties),
      },
    });
    await bumpLock(db, competition.opportunityId);
  }
  // The establishment job keeps its own row for the next look; every other caller leaves one job.
  if (schedule) await scheduleJob(db, {
    jobType: ESTABLISHMENT_JOB,
    aggregateId: competition.opportunityId,
    payload: { allocation_id: row.allocation_id },
    runAt: hold === null ? clock.iso : new Date(Number(clock.ms) + confirmationRetrySeconds() * 1000).toISOString(),
  });
  return false;
}

async function setMembers(db: Db, setId: string): Promise<string[]> {
  return (await query<{ allocation_id: string }>("SELECT allocation_id FROM result_confirmation_set_member WHERE set_id = $1", [setId], db)).map((m) => m.allocation_id);
}

/**
 * Applies one verification inside the caller's transaction, which holds the competition lock.
 * Returns the allocations it was recorded for.
 */
async function applyVerified(
  db: PoolClient, competition: Competition, side: Side, confirmationId: string, partyId: string,
  verified: Verified, requestId: string | null, clock: Clock, held: Hold | null, listing: TestListing | null | undefined = held?.listing,
): Promise<Row[]> {
  const rows = await loadRows(db, competition.opportunityId);
  const members = side === "participant" ? [confirmationId] : await setMembers(db, confirmationId);
  const recorded = await recordVerified(db, competition, rows.filter((r) => members.includes(r.allocation_id)), side, confirmationId, partyId, verified, requestId, clock, listing);
  let established = false;
  for (const row of recorded) {
    if (row.confirmed_at && row.organizer_confirmed_at && (await establishOrWait(db, competition, row, held, clock))) established = true;
  }
  if (established) await settleOutcome(db, competition, clock);
  if (recorded.length > 0) await bumpLock(db, competition.opportunityId);
  return recorded;
}

async function ownRow(db: Db, partyId: string | null, opportunityId: string, allocationId: string): Promise<Row> {
  const row = (await loadRows(db, opportunityId)).find((r) => r.allocation_id === allocationId);
  // The same answer for "absent" and "someone else's" keeps other parties' results private.
  if (!row || partyId === null || row.participant_party_id !== partyId) throw notFound("Allocation not found");
  return row;
}

async function organizerCompetition(db: Db, partyId: string | null, opportunityId: string): Promise<Competition> {
  const competition = await loadCompetition(db, opportunityId);
  if (!competition || partyId === null || competition.organizerPartyId !== partyId) throw notFound("Competition not found");
  return competition;
}

/** Whether this request is the one already recorded; another request for a recorded side is refused. */
async function recordedBefore(db: Db, allocationIds: string[], side: Side, requestId: string): Promise<boolean> {
  const rows = await query<{ request_id: string | null }>(
    "SELECT request_id FROM result_confirmation WHERE allocation_id = ANY($1::uuid[]) AND side = $2", [allocationIds, side], db);
  if (rows.length === 0) return false;
  if (rows.every((r) => r.request_id === null || r.request_id === requestId)) return true;
  throw conflict("CONFIRMATION_ALREADY_RECORDED", "This side has already confirmed");
}

// ---------------------------------------------------------------------------- participant

export async function getParticipantConfirmation(partyId: string | null, opportunityId: string, allocationId: string, clockFn: ClockFn = dbClock) {
  const db = getPool();
  return view(await ownRow(db, partyId, opportunityId, allocationId), "participant", await clockFn(db));
}

export async function requestParticipantCode(actor: Actor, opportunityId: string, allocationId: string, clockFn: ClockFn = dbClock) {
  const db = getPool();
  const row = await ownRow(db, actor.partyId, opportunityId, allocationId);
  guardOpen(row, "participant", await clockFn(db));
  const issued = await resultConfirmationPort().issue({ confirmationId: allocationId, role: "winner", partyId: actor.partyId, accountId: actor.accountId });
  if (issued.kind === "verified") {
    // Identity already holds the verification (a lost answer): it is recorded now, no message is sent.
    return { alreadyVerified: true, confirmation: await recordParticipant(actor, opportunityId, allocationId, issued.verified, null, clockFn) };
  }
  return { alreadyVerified: false, ...codeView(issued), confirmDeadline: iso(row.reservation_expires_at) };
}

async function recordParticipant(actor: Actor, opportunityId: string, allocationId: string, verified: Verified, requestId: string | null, clockFn: ClockFn) {
  const pool = getPool();
  const before = await ownRow(pool, actor.partyId, opportunityId, allocationId);
  const confirmer = { account_id: verified.accountId ?? actor.accountId, party_id: actor.partyId };
  const organizerPartyId = (await loadCompetition(pool, opportunityId))?.organizerPartyId;
  const held = before.organizer_confirmed_at && organizerPartyId ? await standingNow([organizerPartyId, actor.partyId]) : null;
  const listing = held ? held.listing : await listingFor([organizerPartyId, actor.partyId]);
  return withTransaction(async (db) => {
    if (!(await lockCompetition(db, opportunityId))) throw notFound("Allocation not found");
    const competition = (await loadCompetition(db, opportunityId))!;
    const clock = await clockFn(db);
    const recorded = await applyVerified(db, competition, "participant", allocationId, actor.partyId, { ...verified, accountId: confirmer.account_id }, requestId, clock, held, listing);
    const row = await ownRow(db, actor.partyId, opportunityId, allocationId);
    if (recorded.length === 0 && !row.confirmed_at) {
      throw row.status === "provisional" && !row.confirmation_suspended_at
        ? conflict("CONFIRMATION_DEADLINE_PASSED", "The confirmation window is over")
        : conflict("CONFIRMATION_NOT_OPEN", "This result is no longer open for confirmation");
    }
    return view(row, "participant", clock);
  });
}

export async function confirmAsParticipant(actor: Actor, opportunityId: string, allocationId: string, body: unknown, clockFn: ClockFn = dbClock) {
  const { requestId, code } = confirmationBody(body);
  const pool = getPool();
  const row = await ownRow(pool, actor.partyId, opportunityId, allocationId);
  const clock = await clockFn(pool);
  if (await recordedBefore(pool, [allocationId], "participant", requestId)) return view(row, "participant", clock);
  guardOpen(row, "participant", clock);
  const verified = await resultConfirmationPort().check({
    confirmationId: allocationId, role: "winner", partyId: actor.partyId, accountId: actor.accountId, requestId, code,
  });
  return recordParticipant(actor, opportunityId, allocationId, verified, requestId, clockFn);
}

// ------------------------------------------------------------------------------ organizer

/** The exact list a code of the organizer covers; any difference is another digest. */
function digestOf(members: Row[]): string {
  const lines = members
    .map((m) => `${m.allocation_id}|${m.participant_party_id}|${m.accepted_quantity}|${m.unit_price}`)
    .sort();
  return createHash("sha256").update(lines.join("\n")).digest("hex");
}

/** Allocations the organizer has not confirmed and still may. */
const uncovered = (rows: Row[], clock: Clock) => rows.filter((r) => isOpen(r, clock) && !r.organizer_confirmed_at);

type SetRow = { set_id: string; set_version: number; digest: string };
const latestSet = async (db: Db, opportunityId: string) =>
  (await query<SetRow>(
    "SELECT set_id, set_version, digest FROM result_confirmation_set WHERE opportunity_id = $1 ORDER BY set_version DESC LIMIT 1", [opportunityId], db))[0] ?? null;
const setUsed = async (db: Db, setId: string) =>
  (await query("SELECT 1 FROM result_confirmation WHERE confirmation_id = $1 LIMIT 1", [setId], db)).length > 0;

export async function getOrganizerConfirmation(partyId: string | null, opportunityId: string, clockFn: ClockFn = dbClock) {
  const db = getPool();
  await organizerCompetition(db, partyId, opportunityId);
  const clock = await clockFn(db);
  const rows = await loadRows(db, opportunityId);
  const open = uncovered(rows, clock);
  const set = open.length > 0 ? await latestSet(db, opportunityId) : null;
  const current = set && set.digest === digestOf(open) && !(await setUsed(db, set.set_id)) ? set : null;
  return {
    opportunityId,
    serverTime: clock.iso,
    // The set gets its id when a code is asked for it; until then only its allocations are known.
    openSet: open.length === 0 ? null : {
      setId: current?.set_id ?? null, setVersion: current?.set_version ?? null, allocationIds: open.map((r) => r.allocation_id),
    },
    allocations: rows.map((r) => view(r, "organizer", clock)),
  };
}

export async function requestOrganizerCode(actor: Actor, opportunityId: string, clockFn: ClockFn = dbClock) {
  const set = await withTransaction(async (db) => {
    if (!(await lockCompetition(db, opportunityId))) throw notFound("Competition not found");
    await organizerCompetition(db, actor.partyId, opportunityId);
    const clock = await clockFn(db);
    const rows = await loadRows(db, opportunityId);
    const open = uncovered(rows, clock);
    if (open.length === 0) {
      if (rows.some((r) => r.status === "provisional" && r.confirmation_window_held_at && !r.organizer_confirmed_at)) throw notAvailable();
      throw conflict("CONFIRMATION_NOT_OPEN", "No result is open for confirmation");
    }
    const digest = digestOf(open);
    const latest = await latestSet(db, opportunityId);
    const allocationIds = open.map((r) => r.allocation_id);
    if (latest && latest.digest === digest && !(await setUsed(db, latest.set_id))) {
      return { setId: latest.set_id, setVersion: latest.set_version, allocationIds };
    }
    const setId = randomUUID();
    const setVersion = (latest?.set_version ?? 0) + 1;
    await query(
      "INSERT INTO result_confirmation_set (set_id, opportunity_id, set_version, digest, created_at) VALUES ($1, $2, $3, $4, $5)",
      [setId, opportunityId, setVersion, digest, clock.iso], db);
    for (const row of open) {
      await query(
        `INSERT INTO result_confirmation_set_member (set_id, allocation_id, participant_party_id, accepted_quantity, unit_price)
         VALUES ($1, $2, $3, $4, $5)`,
        [setId, row.allocation_id, row.participant_party_id, row.accepted_quantity, row.unit_price], db);
    }
    return { setId, setVersion, allocationIds };
  });
  const issued = await resultConfirmationPort().issue({ confirmationId: set.setId, role: "organizer", partyId: actor.partyId, accountId: actor.accountId });
  if (issued.kind === "verified") {
    return { alreadyVerified: true, ...set, confirmation: await recordOrganizer(actor, opportunityId, set.setId, issued.verified, null, clockFn) };
  }
  return { alreadyVerified: false, ...set, ...codeView(issued) };
}

async function recordOrganizer(actor: Actor, opportunityId: string, setId: string, verified: Verified, requestId: string | null, clockFn: ClockFn) {
  const pool = getPool();
  const members = await setMembers(pool, setId);
  const confirmer = { account_id: verified.accountId ?? actor.accountId, party_id: actor.partyId };
  const participants = (await loadRows(pool, opportunityId)).filter((r) => members.includes(r.allocation_id)).map((r) => r.participant_party_id);
  const held = await standingNow([actor.partyId, ...participants]);
  await withTransaction(async (db) => {
    if (!(await lockCompetition(db, opportunityId))) throw notFound("Competition not found");
    const competition = await organizerCompetition(db, actor.partyId, opportunityId);
    const clock = await clockFn(db);
    const recorded = await applyVerified(db, competition, "organizer", setId, actor.partyId, { ...verified, accountId: confirmer.account_id }, requestId, clock, held);
    if (recorded.length === 0 && !(await setUsed(db, setId))) {
      throw conflict("CONFIRMATION_DEADLINE_PASSED", "The confirmation window of every allocation of this set is over");
    }
  });
  return getOrganizerConfirmation(actor.partyId, opportunityId, clockFn);
}

export async function confirmAsOrganizer(actor: Actor, opportunityId: string, body: unknown, clockFn: ClockFn = dbClock) {
  const { requestId, code } = confirmationBody(body);
  const b = (body ?? {}) as Record<string, unknown>;
  const pool = getPool();
  await organizerCompetition(pool, actor.partyId, opportunityId);
  const changed = () => conflict("CONFIRMATION_SET_CHANGED", "The result to confirm has changed; read it again");
  const set = (await query<SetRow>(
    "SELECT set_id, set_version, digest FROM result_confirmation_set WHERE opportunity_id = $1 AND set_id::text = $2 AND set_version::text = $3",
    [opportunityId, String(b.setId), String(b.setVersion)], pool))[0];
  if (!set) throw changed();
  const used = await query<{ request_id: string | null }>("SELECT request_id FROM result_confirmation WHERE confirmation_id = $1", [set.set_id], pool);
  if (used.length > 0) {
    // The same request again returns the recorded result; another request for a used set is refused.
    if (used.every((r) => r.request_id === null || r.request_id === requestId)) return getOrganizerConfirmation(actor.partyId, opportunityId, clockFn);
    throw conflict("CONFIRMATION_ALREADY_RECORDED", "This set has already been confirmed");
  }
  const open = uncovered(await loadRows(pool, opportunityId), await clockFn(pool));
  // Bound to the exact set: a lapsed, added or changed allocation needs a code for the new set.
  if (open.length === 0 || digestOf(open) !== set.digest) throw changed();
  const verified = await resultConfirmationPort().check({
    confirmationId: set.set_id, role: "organizer", partyId: actor.partyId, accountId: actor.accountId, requestId, code,
  });
  return recordOrganizer(actor, opportunityId, set.set_id, verified, requestId, clockFn);
}

// ----------------------------------------------------------------------------------- jobs

/**
 * End of the confirmation window of one allocation (Decisions D-038, D-291).
 *
 * Before anything lapses, identity is asked what it verified for every side not recorded yet; a
 * verification inside the window is recorded, so a lost answer never costs a confirmation. While
 * identity cannot be asked the job fails and is retried: nothing lapses and nothing is suspended.
 */
export async function runReservationExpiry(job: Job, workerId: string, clockFn: ClockFn = dbClock): Promise<void> {
  const opportunityId = job.aggregateId!;
  const allocationId = String(job.payload.allocation_id);
  const pool = getPool();
  const due = (row: Row | undefined, clock: Clock): row is Row =>
    !!row && row.status === "provisional" && !row.confirmation_suspended_at && !row.confirmation_window_held_at &&
    !!row.reservation_expires_at && row.reservation_expires_at.toISOString() === String(job.payload.expires_at) &&
    clock.ms >= BigInt(row.reservation_expires_at.getTime());

  /** This job's own window of an allocation still waiting; anything else is a stale job. */
  const mine = (row: Row | undefined): row is Row =>
    !!row && row.status === "provisional" && !row.confirmation_suspended_at && !!row.reservation_expires_at &&
    row.reservation_expires_at.toISOString() === String(job.payload.expires_at);

  const closed: Array<{ side: Side; confirmationId: string; partyId: string; verified: Verified }> = [];
  let before = (await loadRows(pool, opportunityId)).find((r) => r.allocation_id === allocationId);
  const competitionBefore = await loadCompetition(pool, opportunityId);
  const open = resultConfirmationPort().enabled();
  if (competitionBefore && mine(before) && (!open || before.confirmation_window_held_at)) {
    // Set when the limit of an extended review case arrived during the hold: no window is left to give.
    let windowOver = false as boolean;
    // Only the start of a window sends an event here, and a window starts only while the code can be asked for.
    const listing = open ? await listingFor([competitionBefore.organizerPartyId, before.participant_party_id]) : undefined;
    await withTransaction(async (db) => {
      if (!(await lockCompetition(db, opportunityId))) return finishJob(db, job, workerId);
      const competition = (await loadCompetition(db, opportunityId))!;
      const clock = await clockFn(db);
      const row = (await loadRows(db, opportunityId)).find((r) => r.allocation_id === allocationId);
      if (mine(row) && row.confirmed_at && row.organizer_confirmed_at) {
        // Both sides confirmed: no window is left to hold or to start; only the establishment waits.
      } else if (mine(row) && !open) {
        // No window runs while the code cannot be asked for: nothing lapses, nothing is suspended.
        if (!row.confirmation_window_held_at) {
          await query("UPDATE allocation SET confirmation_window_held_at = $2, updated_at = $2 WHERE allocation_id = $1", [allocationId, clock.iso], db);
          await bumpLock(db, opportunityId);
        }
        // The same job row waits, so a long closure adds no rows.
        return deferJob(db, job, workerId, new Date(Number(clock.ms) + confirmationRetrySeconds() * 1000).toISOString());
      } else if (mine(row) && row.confirmation_window_held_at) {
        // The code can be asked for again: a full new window from now, for the sides still missing.
        // An extended review case (D-323) gets its one extension anew instead, never past its limit.
        const review = await reviewWindowAfterHold(db, allocationId, clock);
        if (review === "limit_passed") {
          // The hold ends without a window. The job stays leased and goes on below as the end of the
          // window that was held: identity is asked first, then the ordinary outcome of each silence.
          await query("UPDATE allocation SET confirmation_window_held_at = NULL, updated_at = $2 WHERE allocation_id = $1", [allocationId, clock.iso], db);
          await bumpLock(db, opportunityId);
          windowOver = true;
          return;
        }
        const hours = Number(competition.feeConditions?.responseDeadlineHours);
        if (!review && (!Number.isFinite(hours) || hours <= 0)) throw new Error("The bound confirmation window cannot be read");
        const previous = row.reservation_expires_at!.toISOString();
        const expiresAt = review ? review.endsAt : addHours(clock, hours);
        await query(
          "UPDATE allocation SET reservation_expires_at = $2, confirmation_window_held_at = NULL, updated_at = $3 WHERE allocation_id = $1",
          [allocationId, expiresAt, clock.iso], db);
        await cancelPendingJobs(db, RESERVATION_JOB, opportunityId, { allocation_id: allocationId });
        await scheduleJob(db, { jobType: RESERVATION_JOB, aggregateId: opportunityId, payload: { allocation_id: allocationId, expires_at: expiresAt }, runAt: expiresAt });
        await enqueueEvent(db, {
          eventType: "allocation.confirmation_deadline_extended",
          aggregateId: opportunityId,
          actorId: "system",
          payload: {
            allocation_id: allocationId, opportunity_id: opportunityId, previous_deadline: previous, confirm_deadline: expiresAt,
            // Not a verified disruption (section 7): the window did not run while the feature was closed.
            disruption_id: null, reason: "confirmation_not_available",
            participant_party_id: row.participant_party_id, organizer_party_id: competition.organizerPartyId,
            synthetic_test: testMarkOf(listing, [competition.organizerPartyId, row.participant_party_id]),
          },
        });
        await bumpLock(db, opportunityId);
      }
      await finishJob(db, job, workerId);
    });
    if (!windowOver) return;
    before = (await loadRows(pool, opportunityId)).find((r) => r.allocation_id === allocationId);
  }
  if (competitionBefore && due(before, await clockFn(pool))) {
    const asks: Array<{ side: Side; confirmationId: string; partyId: string }> = [];
    if (!before.confirmed_at) asks.push({ side: "participant", confirmationId: allocationId, partyId: before.participant_party_id });
    if (!before.organizer_confirmed_at) {
      const sets = await query<{ set_id: string }>(
        `SELECT m.set_id FROM result_confirmation_set_member m
          WHERE m.allocation_id = $1 AND NOT EXISTS (SELECT 1 FROM result_confirmation c WHERE c.confirmation_id = m.set_id)`,
        [allocationId], pool);
      for (const set of sets) asks.push({ side: "organizer", confirmationId: set.set_id, partyId: competitionBefore.organizerPartyId });
    }
    for (const ask of asks) {
      const verified = await resultConfirmationPort().close({
        confirmationId: ask.confirmationId, role: ask.side === "participant" ? "winner" : "organizer", partyId: ask.partyId,
      });
      if (verified) closed.push({ ...ask, verified });
    }
  }

  // For the mark of what the end of this window sends: asked before the transaction, and it decides nothing.
  const endListing = await listingFor([competitionBefore?.organizerPartyId, before?.participant_party_id]);
  await withTransaction(async (db) => {
    if (!(await lockCompetition(db, opportunityId))) return finishJob(db, job, workerId);
    const competition = (await loadCompetition(db, opportunityId))!;
    const clock = await clockFn(db);
    for (const found of closed) {
      await applyVerified(db, competition, found.side, found.confirmationId, found.partyId, found.verified, null, clock, null, endListing);
    }
    const row = (await loadRows(db, opportunityId)).find((r) => r.allocation_id === allocationId);
    // Stale job: established, released, suspended or given another window meanwhile.
    if (due(row, clock)) {
      if (row.confirmed_at && row.organizer_confirmed_at) {
        // Both confirmed in time; only the establishment waits (hold). The window end changes nothing.
      } else if (row.organizer_confirmed_at) {
        await releaseAllocation(db, competition, row, "response_deadline_expired", clock, "system", endListing);
      } else {
        await suspendForReview(db, opportunityId, competition.organizerPartyId, row, clock, endListing);
      }
    }
    await finishJob(db, job, workerId);
  });
}

/**
 * Suspends an allocation whose window ended without the organizer's confirmation. The suspension is
 * the review case of D-323: opened with its limit now, or returned to review after the one extension.
 */
async function suspendForReview(db: PoolClient, opportunityId: string, organizerPartyId: string, row: Row, clock: Clock, listing?: TestListing | null): Promise<void> {
  const reason = row.confirmed_at ? "organizer_not_confirmed" : "both_not_confirmed";
  await reviewAtSuspension(db, opportunityId, row.allocation_id, reason, clock);
  await query(
    `UPDATE allocation SET confirmation_suspended_at = $2, confirmation_suspension_reason = $3, updated_at = $2
      WHERE allocation_id = $1 AND status = 'provisional'`,
    [row.allocation_id, clock.iso, reason], db);
  await enqueueEvent(db, {
    eventType: "allocation.confirmation_suspended",
    aggregateId: opportunityId,
    actorId: "system",
    payload: {
      allocation_id: row.allocation_id, opportunity_id: opportunityId, reason, suspended_at: clock.iso,
      participant_party_id: row.participant_party_id, organizer_party_id: organizerPartyId,
      synthetic_test: testMarkOf(listing, [organizerPartyId, row.participant_party_id]),
    },
  });
  await bumpLock(db, opportunityId);
}

/** Tries the establishment of an allocation that has both confirmations and was waiting. */
export async function runEstablishment(job: Job, workerId: string, clockFn: ClockFn = dbClock): Promise<void> {
  const opportunityId = job.aggregateId!;
  const allocationId = String(job.payload.allocation_id);
  const waiting = (await loadRows(getPool(), opportunityId)).find((r) => r.allocation_id === allocationId);
  const organizerPartyId = (await loadCompetition(getPool(), opportunityId))?.organizerPartyId;
  const held = waiting && organizerPartyId ? await standingNow([organizerPartyId, waiting.participant_party_id]) : null;
  await withTransaction(async (db) => {
    if (!(await lockCompetition(db, opportunityId))) return finishJob(db, job, workerId);
    const competition = (await loadCompetition(db, opportunityId))!;
    const clock = await clockFn(db);
    const row = (await loadRows(db, opportunityId)).find((r) => r.allocation_id === allocationId);
    if (row && row.confirmed_at && row.organizer_confirmed_at) {
      if (await establishOrWait(db, competition, row, held, clock, false)) {
        await settleOutcome(db, competition, clock);
        await bumpLock(db, opportunityId);
      } else if (row.status === "provisional" && !row.confirmation_suspended_at) {
        // Still waiting: this same job row looks again later.
        return deferJob(db, job, workerId, new Date(Number(clock.ms) + confirmationRetrySeconds() * 1000).toISOString());
      }
    }
    await finishJob(db, job, workerId);
  });
}
