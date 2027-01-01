import { randomUUID } from "crypto";
import type { PoolClient } from "pg";
import { CONFIG_KEYS, requirePositiveNumber } from "../infra/config";
import { getPool, query, withTransaction, type Db } from "../infra/db";
import { badRequest, conflict, notFound, unavailable } from "../infra/errors";
import { cancelPendingJobs, deferJob, finishJob, scheduleJob, type Job } from "../infra/jobs";
import { enqueueEvent } from "../infra/outbox";
import { resultConfirmationPort } from "../infra/result-confirmation-port";
import { ORGANIZER_NOT_CONFIRMED_RELEASE, releaseAllocation, RESERVATION_JOB, resumeDelaySeconds } from "./closure";
import { bumpLock, dbClock, loadCompetition, lockCompetition, type Clock, type ClockFn } from "./store";

/**
 * Review of a result confirmation that ended in silence (Decision D-323; contract:
 * `Docs/proposals/result-confirmation.md` §8).
 *
 * A case is the suspension of one allocation: the organizer alone was silent at the ordinary end of
 * the window, or both parties were. A reviewer may record notes and may extend the window once, with
 * a reason. Nothing here confirms for a party, establishes a transaction, records a debt or lifts an
 * identity hold. Other allocations of the competition are not touched.
 *
 * Closing a case releases the winner, by a reviewer's cancellation or at the limit. A case in
 * review is always one whose organizer did not confirm, so its close follows Decision D-353: no
 * reserve is invited and the quantity stays unallocated (`closeCase`).
 */
export const REVIEW_LIMIT_JOB = "confirmation_review_limit";

/** The limits of Decision D-323. The published values may be lower and never higher. */
export const REVIEW_LIMIT_MAX_HOURS = 48;
export const REVIEW_EXTENSION_MAX_HOURS = 24;

type SuspensionReason = "organizer_not_confirmed" | "both_not_confirmed";
export type ReviewOperator = { operatorId: string };

type CaseRow = {
  allocation_id: string; opportunity_id: string; opening_reason: SuspensionReason; opened_at: Date; limit_hours: number; limit_at: Date;
  extended_at: Date | null; extended_by: string | null; extension_hours: number | null; extension_ends_at: Date | null; limit_passed_at: Date | null;
  status: "provisional" | "finalized" | "released" | "superseded"; confirmation_suspended_at: Date | null; reservation_expires_at: Date | null;
  confirmed_at: Date | null; organizer_confirmed_at: Date | null; established_at: Date | null; released_at: Date | null; release_reason: string | null;
  participant_party_id: string; organizer_party_id: string;
};

const CASES = `
  SELECT r.allocation_id, r.opportunity_id, r.opening_reason, r.opened_at, r.limit_hours, r.limit_at, r.extended_at, r.extended_by,
         r.extension_hours, r.extension_ends_at, r.limit_passed_at, a.status, a.confirmation_suspended_at, a.reservation_expires_at,
         a.confirmed_at, a.organizer_confirmed_at, a.established_at, a.released_at, a.release_reason, a.participant_party_id, c.organizer_party_id
    FROM confirmation_review r
    JOIN allocation a ON a.allocation_id = r.allocation_id
    JOIN competition_opportunity c ON c.opportunity_id = a.opportunity_id`;

const iso = (value: Date | null) => (value ? value.toISOString() : null);

/** A whole number of hours from the published configuration, refused when it exceeds the limit of the decision. */
async function publishedHours(key: string, max: number, db: Db): Promise<{ value: number; configVersionId: string }> {
  const found = await requirePositiveNumber(key, db);
  if (!Number.isInteger(found.value) || found.value > max) {
    throw unavailable("CONFIGURATION_INVALID", `Published configuration "${key}" is not a whole number of hours up to ${max}`);
  }
  return found;
}

async function step(db: Db, allocationId: string, name: string, actorId: string, clock: Clock, note: string | null = null, detail: Record<string, unknown> | null = null): Promise<void> {
  await query(
    "INSERT INTO confirmation_review_step (step_id, allocation_id, step, actor_id, note, detail, recorded_at) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)",
    [randomUUID(), allocationId, name, actorId, note, detail === null ? null : JSON.stringify(detail), clock.iso], db);
}

/**
 * Called in the transaction that suspends an allocation, before the suspension is written. The first
 * suspension opens the case and fixes its limit; a suspension after the extension returns the case
 * to review and moves nothing. Without a readable limit it throws, so nothing is suspended and the
 * lapse job tries again.
 */
export async function reviewAtSuspension(db: PoolClient, opportunityId: string, allocationId: string, reason: SuspensionReason, clock: Clock): Promise<void> {
  const known = await query("SELECT 1 FROM confirmation_review WHERE allocation_id = $1", [allocationId], db);
  if (known.length > 0) {
    await step(db, allocationId, "returned", "system", clock, null, { reason });
    return;
  }
  const limit = await publishedHours(CONFIG_KEYS.reviewLimitHours, REVIEW_LIMIT_MAX_HOURS, db);
  const limitAt = new Date(Number(clock.ms) + limit.value * 3_600_000).toISOString();
  await query(
    `INSERT INTO confirmation_review (allocation_id, opportunity_id, opening_reason, opened_at, limit_hours, limit_at, config_version_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [allocationId, opportunityId, reason, clock.iso, limit.value, limitAt, limit.configVersionId], db);
  await step(db, allocationId, "opened", "system", clock, null, { reason, limit_at: limitAt });
  await scheduleJob(db, { jobType: REVIEW_LIMIT_JOB, aggregateId: opportunityId, payload: { allocation_id: allocationId, limit_at: limitAt }, runAt: limitAt });
}

/**
 * The window of an extended case that was held while no code could be asked for, when codes can be
 * asked for again. It is the same one extension started anew: its own hours from now, never past the
 * limit of the case. `limit_passed` when the limit has arrived: no window is given and the caller
 * returns the allocation to review. Null for an allocation without an extended case.
 */
export async function reviewWindowAfterHold(db: PoolClient, allocationId: string, clock: Clock): Promise<{ endsAt: string } | "limit_passed" | null> {
  const [found] = await query<{ extension_hours: number | null; limit_at: Date }>(
    "SELECT extension_hours, limit_at FROM confirmation_review WHERE allocation_id = $1", [allocationId], db);
  if (!found || found.extension_hours === null) return null;
  if (clock.ms >= BigInt(found.limit_at.getTime())) return "limit_passed";
  const endsAt = new Date(Math.min(Number(clock.ms) + found.extension_hours * 3_600_000, found.limit_at.getTime())).toISOString();
  await step(db, allocationId, "window_restarted", "system", clock, null, { ends_at: endsAt });
  return { endsAt };
}

function stateOf(row: CaseRow): "in_review" | "extended" | "establishment_pending" | "established" | "released" {
  if (row.status === "finalized") return "established";
  if (row.status !== "provisional") return "released";
  if (row.confirmation_suspended_at) return "in_review";
  return row.confirmed_at && row.organizer_confirmed_at ? "establishment_pending" : "extended";
}

/** A case as a reviewer reads it. No party, no amount and no confirmation evidence is part of it. */
function view(row: CaseRow, clock: Clock) {
  const state = stateOf(row);
  const open = state === "in_review" || state === "extended";
  return {
    allocationId: row.allocation_id,
    opportunityId: row.opportunity_id,
    state,
    openingReason: row.opening_reason,
    openedAt: row.opened_at.toISOString(),
    limitAt: row.limit_at.toISOString(),
    limitPassedAt: iso(row.limit_passed_at),
    /** Whole seconds to the limit while the case is open; never negative. */
    remainingSeconds: open ? Math.max(0, Math.floor((row.limit_at.getTime() - Number(clock.ms)) / 1000)) : null,
    participantConfirmedAt: iso(row.confirmed_at),
    organizerConfirmedAt: iso(row.organizer_confirmed_at),
    confirmDeadline: state === "extended" ? iso(row.reservation_expires_at) : null,
    extension: row.extended_at
      ? { extendedAt: row.extended_at.toISOString(), hours: row.extension_hours, endsAt: iso(row.extension_ends_at), operatorId: row.extended_by }
      : null,
    establishedAt: iso(row.established_at),
    releasedAt: iso(row.released_at),
    releaseReason: row.status === "released" ? row.release_reason : null,
    serverTime: clock.iso,
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Open cases first by their limit; `includeClosed` adds the established and released ones. At most 200. */
export async function listReviewCases(options: { includeClosed: boolean }, clockFn: ClockFn = dbClock) {
  const db = getPool();
  const clock = await clockFn(db);
  const rows = await query<CaseRow>(
    `${CASES} WHERE ($1::boolean OR a.status = 'provisional') ORDER BY (a.status = 'provisional') DESC, r.limit_at, r.allocation_id LIMIT 200`,
    [options.includeClosed], db);
  return { serverTime: clock.iso, cases: rows.map((row) => view(row, clock)) };
}

async function load(db: Db, allocationId: string): Promise<CaseRow> {
  const row = UUID.test(allocationId) ? (await query<CaseRow>(`${CASES} WHERE r.allocation_id = $1`, [allocationId], db))[0] : undefined;
  if (!row) throw notFound("Review case not found");
  return row;
}

export async function getReviewCase(allocationId: string, clockFn: ClockFn = dbClock) {
  const db = getPool();
  const row = await load(db, allocationId);
  const steps = await query<{ step: string; actor_id: string; note: string | null; detail: Record<string, unknown> | null; recorded_at: Date }>(
    "SELECT step, actor_id, note, detail, recorded_at FROM confirmation_review_step WHERE allocation_id = $1 ORDER BY step_no", [row.allocation_id], db);
  return {
    ...view(row, await clockFn(db)),
    steps: steps.map((s) => ({ step: s.step, actorId: s.actor_id, note: s.note, detail: s.detail, recordedAt: s.recorded_at.toISOString() })),
  };
}

function requireText(value: unknown, code: string): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (text.length < 3 || text.length > 2000) throw badRequest(code, "A text of 3 to 2000 characters is required");
  return text;
}

/** A note of the reviewer: taking the case, what was found, the outcome. It changes nothing but the record, also after the case ended. */
export async function recordReviewNote(operator: ReviewOperator, allocationId: string, body: unknown, clockFn: ClockFn = dbClock) {
  const note = requireText((body as Record<string, unknown> | null)?.note, "NOTE_REQUIRED");
  await withTransaction(async (db) => {
    const row = await load(db, allocationId);
    await step(db, row.allocation_id, "noted", operator.operatorId, await clockFn(db), note);
  });
  return getReviewCase(allocationId, clockFn);
}

/**
 * The one extension of a case (D-323 item 3): the suspension is lifted and the sides still missing
 * get a window that ends after the given hours and never after the limit of the case.
 */
export async function extendReviewCase(operator: ReviewOperator, allocationId: string, body: unknown, clockFn: ClockFn = dbClock) {
  const input = (body ?? {}) as Record<string, unknown>;
  const reason = requireText(input.reason, "REASON_REQUIRED");
  const opportunityId = (await load(getPool(), allocationId)).opportunity_id;
  await withTransaction(async (db) => {
    if (!(await lockCompetition(db, opportunityId))) throw notFound("Review case not found");
    const clock = await clockFn(db);
    const row = await load(db, allocationId);
    if (row.status !== "provisional" || !row.confirmation_suspended_at) throw conflict("REVIEW_NOT_OPEN", "This allocation is not in review");
    if (row.extended_at) throw conflict("REVIEW_ALREADY_EXTENDED", "The window of this allocation was extended before");
    if (row.limit_passed_at || clock.ms >= BigInt(row.limit_at.getTime())) throw conflict("REVIEW_LIMIT_PASSED", "The limit of this review has passed");
    const max = await publishedHours(CONFIG_KEYS.reviewExtensionMaxHours, REVIEW_EXTENSION_MAX_HOURS, db);
    const hours = input.hours;
    if (typeof hours !== "number" || !Number.isInteger(hours) || hours < 1 || hours > max.value) {
      throw badRequest("EXTENSION_HOURS_INVALID", `A whole number of hours from 1 to ${max.value} is required`, { maxHours: max.value });
    }
    // No window runs while a code cannot be asked for.
    if (!resultConfirmationPort().enabled()) throw unavailable("CONFIRMATION_NOT_AVAILABLE", "The confirmation cannot be handled now");
    const endsAt = new Date(Math.min(Number(clock.ms) + hours * 3_600_000, row.limit_at.getTime())).toISOString();
    const previous = iso(row.reservation_expires_at);
    await query(
      `UPDATE allocation SET confirmation_suspended_at = NULL, confirmation_suspension_reason = NULL, reservation_expires_at = $2, updated_at = $3
        WHERE allocation_id = $1 AND status = 'provisional'`,
      [row.allocation_id, endsAt, clock.iso], db);
    await query(
      "UPDATE confirmation_review SET extended_at = $2, extended_by = $3, extension_hours = $4, extension_ends_at = $5 WHERE allocation_id = $1",
      [row.allocation_id, clock.iso, operator.operatorId, hours, endsAt], db);
    await step(db, row.allocation_id, "extended", operator.operatorId, clock, reason, { hours, ends_at: endsAt, previous_deadline: previous });
    await cancelPendingJobs(db, RESERVATION_JOB, opportunityId, { allocation_id: row.allocation_id });
    await scheduleJob(db, { jobType: RESERVATION_JOB, aggregateId: opportunityId, payload: { allocation_id: row.allocation_id, expires_at: endsAt }, runAt: endsAt });
    await enqueueEvent(db, {
      eventType: "allocation.confirmation_deadline_extended",
      aggregateId: opportunityId,
      actorId: operator.operatorId,
      payload: {
        allocation_id: row.allocation_id, opportunity_id: opportunityId, previous_deadline: previous, confirm_deadline: endsAt,
        // Not a verified disruption: the one extension of a review (D-323). The reviewer's reason stays in the record of the case.
        disruption_id: null, reason: "review_extension",
        participant_party_id: row.participant_party_id, organizer_party_id: row.organizer_party_id,
      },
    });
    await bumpLock(db, opportunityId);
  });
  return getReviewCase(allocationId, clockFn);
}

/**
 * Releases the suspended allocation of a case (Decisions D-323 items 4, 6 and 7, D-353). The
 * organizer did not confirm, so no reserve is invited and the quantity stays unallocated; no
 * transaction is established, no party is disclosed and no fee or penalty follows. Other
 * allocations of the competition are not touched.
 */
async function closeCase(db: PoolClient, row: CaseRow, clock: Clock, actorId: string): Promise<void> {
  const competition = (await loadCompetition(db, row.opportunity_id))!;
  const [allocation] = await query<{
    allocation_id: string; offer_id: string; participant_party_id: string; accepted_quantity: string; status: "provisional";
    is_reserve_invitation: boolean; reservation_expires_at: Date | null; confirmed_at: Date | null;
  }>(
    `SELECT allocation_id, offer_id, participant_party_id, accepted_quantity::text, status, is_reserve_invitation, reservation_expires_at, confirmed_at
       FROM allocation WHERE allocation_id = $1 AND status = 'provisional'`, [row.allocation_id], db);
  await releaseAllocation(db, competition, allocation, ORGANIZER_NOT_CONFIRMED_RELEASE, clock, actorId);
}

/**
 * Administrative cancellation of a case (D-323 item 4), with a reason that stays in the record.
 * Only a case in review is cancelled: while an extended window runs, its end decides.
 */
export async function cancelReviewCase(operator: ReviewOperator, allocationId: string, body: unknown, clockFn: ClockFn = dbClock) {
  const reason = requireText((body as Record<string, unknown> | null)?.reason, "REASON_REQUIRED");
  const opportunityId = (await load(getPool(), allocationId)).opportunity_id;
  await withTransaction(async (db) => {
    if (!(await lockCompetition(db, opportunityId))) throw notFound("Review case not found");
    const clock = await clockFn(db);
    const row = await load(db, allocationId);
    if (row.status !== "provisional" || !row.confirmation_suspended_at) throw conflict("REVIEW_NOT_OPEN", "This allocation is not in review");
    await step(db, row.allocation_id, "cancelled", operator.operatorId, clock, reason, { released: true });
    await cancelPendingJobs(db, REVIEW_LIMIT_JOB, opportunityId, { allocation_id: row.allocation_id });
    await closeCase(db, row, clock, operator.operatorId);
  });
  return getReviewCase(allocationId, clockFn);
}

/**
 * The limit of a case (D-323 items 6 and 7). A case still in review is closed: the passing of the
 * limit is recorded once and the allocation is released without a reserve (D-353). While a window
 * of the extension is still open or held at the limit, its own end decides first (a confirmation
 * given inside it stands), so the job waits and comes back; both confirmations in place need nothing.
 */
export async function runReviewLimit(job: Job, workerId: string, clockFn: ClockFn = dbClock): Promise<void> {
  const opportunityId = job.aggregateId!;
  const allocationId = String(job.payload.allocation_id);
  await withTransaction(async (db) => {
    if (!(await lockCompetition(db, opportunityId))) return finishJob(db, job, workerId);
    const clock = await clockFn(db);
    const row = (await query<CaseRow>(`${CASES} WHERE r.allocation_id = $1`, [allocationId], db))[0];
    if (row && clock.ms < BigInt(row.limit_at.getTime())) return deferJob(db, job, workerId, row.limit_at);
    const unresolved = !!row && row.status === "provisional" && !(row.confirmed_at && row.organizer_confirmed_at);
    if (row && unresolved && !row.confirmation_suspended_at) {
      return deferJob(db, job, workerId, new Date(Number(clock.ms) + resumeDelaySeconds() * 1000).toISOString());
    }
    if (row && unresolved) {
      // A limit recorded earlier without a release stays as it was written; the release follows now.
      if (!row.limit_passed_at) await query("UPDATE confirmation_review SET limit_passed_at = $2 WHERE allocation_id = $1", [allocationId, clock.iso], db);
      await step(db, allocationId, "limit_passed", "system", clock, null, { released: true });
      await closeCase(db, row, clock, "system");
    }
    await finishJob(db, job, workerId);
  });
}
