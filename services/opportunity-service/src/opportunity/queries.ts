import { getPool, query } from "../infra/db";
import { badRequest, notFound } from "../infra/errors";
import {
  opportunityView, ownerView, PUBLIC_STATES, SELECT_COLUMNS, type OpportunityRow, type OpportunityState,
} from "./model";
import { loadOpportunity } from "./store";

export function parseLimit(value: unknown, max = 100): number {
  if (value === undefined || value === null || value === "") return 20;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > max) throw badRequest("VALIDATION_FAILED", `limit must be 1..${max}`);
  return n;
}

function decodeCursor(value: unknown): { at: string; id: string } | null {
  if (value === undefined || value === null || value === "") return null;
  try {
    const [at, id] = Buffer.from(String(value), "base64url").toString("utf8").split("|");
    if (!at || !id || Number.isNaN(Date.parse(at)) || !/^[0-9a-f-]{36}$/i.test(id)) throw new Error("bad");
    return { at, id };
  } catch {
    throw badRequest("VALIDATION_FAILED", "cursor is not valid");
  }
}
const encodeCursor = (at: Date, id: string) => Buffer.from(`${at.toISOString()}|${id}`, "utf8").toString("base64url");

/** Sort orders of the marketplace list. Each is a stable keyset on (column, id). */
const SORTS = {
  newest: { column: "published_at", direction: "DESC" },
  ending_soon: { column: "end_time", direction: "ASC" },
  starting_soon: { column: "start_time", direction: "ASC" },
} as const;

const LISTABLE: OpportunityState[] = ["Published", "Active"];

export type MarketQuery = {
  limit?: unknown; cursor?: unknown; sort?: unknown; state?: unknown; mode?: unknown; currency?: unknown; q?: unknown;
};

/**
 * M02 Marketplace: published and active opportunities for a registered user.
 * Drafts, pending items and the organizer's identity are never part of this list.
 */
export async function listMarketplace(viewerPartyId: string | null, opts: MarketQuery) {
  const limit = parseLimit(opts.limit);
  const cursor = decodeCursor(opts.cursor);
  const sortKey = opts.sort === undefined || opts.sort === "" ? "newest" : String(opts.sort);
  if (!(sortKey in SORTS)) throw badRequest("VALIDATION_FAILED", "sort is not valid");
  const sort = SORTS[sortKey as keyof typeof SORTS];
  const state = opts.state === undefined || opts.state === "" ? null : String(opts.state);
  if (state && !LISTABLE.includes(state as OpportunityState)) throw badRequest("VALIDATION_FAILED", "state is not valid");
  const mode = opts.mode === undefined || opts.mode === "" ? null : String(opts.mode);
  if (mode && mode !== "auction" && mode !== "tender") throw badRequest("VALIDATION_FAILED", "mode is not valid");
  const currency = opts.currency === undefined || opts.currency === "" ? null : String(opts.currency).toUpperCase();
  if (currency && !/^[A-Z]{3,10}$/.test(currency)) throw badRequest("VALIDATION_FAILED", "currency is not valid");
  const search = typeof opts.q === "string" && opts.q.trim() ? opts.q.trim().slice(0, 100) : null;

  const compare = sort.direction === "DESC" ? "<" : ">";
  const rows = await query<OpportunityRow>(
    `SELECT ${SELECT_COLUMNS} FROM opportunity
      WHERE state = ANY($1::text[])
        AND fee_conditions IS NOT NULL -- a record without bound fee conditions is restricted (D-155)
        AND ($2::text IS NULL OR competition_mode = $2)
        AND ($3::text IS NULL OR transaction_currency = $3)
        AND ($4::text IS NULL OR position(lower($4) IN lower(coalesce(title, ''))) > 0)
        AND ($5::timestamptz IS NULL OR (${sort.column}, opportunity_id) ${compare} ($5::timestamptz, $6::uuid))
      ORDER BY ${sort.column} ${sort.direction}, opportunity_id ${sort.direction}
      LIMIT $7`,
    [state ? [state] : LISTABLE, mode, currency, search, cursor?.at ?? null, cursor?.id ?? null, limit + 1],
  );
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const serverTime = await query<{ now: Date }>("SELECT clock_timestamp() AS now");
  return {
    items: page.map((row) => opportunityView(row, viewerPartyId)),
    nextCursor: rows.length > limit && last
      ? encodeCursor(last[sort.column as "published_at" | "end_time" | "start_time"]!, last.opportunity_id)
      : null,
    serverTime: serverTime[0].now.toISOString(),
  };
}

async function latestRejection(opportunityId: string) {
  const rows = await query<{ justification: string; decided_at: Date }>(
    `SELECT justification, decided_at FROM opportunity_approval
      WHERE opportunity_id = $1 AND decision = 'rejected' ORDER BY decided_at DESC LIMIT 1`,
    [opportunityId],
  );
  return rows[0] ? { reason: rows[0].justification, decidedAt: rows[0].decided_at.toISOString() } : null;
}

async function history(opportunityId: string) {
  const rows = await query<{
    from_state: string | null; to_state: string; actor_type: string; reason: string | null; occurred_at: Date;
  }>(
    `SELECT from_state, to_state, actor_type, reason, occurred_at FROM opportunity_state_history
      WHERE opportunity_id = $1 ORDER BY occurred_at, history_id`,
    [opportunityId],
  );
  return rows.map((r) => ({
    from: r.from_state, to: r.to_state, actorType: r.actor_type, reason: r.reason, at: r.occurred_at.toISOString(),
  }));
}

/**
 * Opportunity detail. Other users see it only from `Published` onward; the organizer also
 * sees its own drafts, the latest rejection reason (Decision D-019) and the status history.
 */
export async function getOpportunity(id: string, viewerPartyId: string | null) {
  const row = await loadOpportunity(getPool(), id);
  if (!row) throw notFound("Opportunity not found");
  const owner = row.organizer_party_id === viewerPartyId;
  if (!owner && !PUBLIC_STATES.includes(row.state)) throw notFound("Opportunity not found");
  if (!owner) {
    const view = opportunityView(row, viewerPartyId);
    // Decision D-151: the holder of a finalized allocation sees what delivery needs; nobody else does.
    const counterparty = await query(
      "SELECT 1 FROM opportunity_counterparty WHERE opportunity_id = $1 AND party_id = $2 LIMIT 1", [id, viewerPartyId]);
    return counterparty.length > 0
      ? { ...view, producer: row.producer, deliveryLocation: row.delivery_location, deliveryDetailsDisclosed: true }
      : view;
  }
  return { ...ownerView(row), lastRejection: await latestRejection(id), history: await history(id) };
}

/** M03 My Opportunities: everything the organizer created, in every state. */
export async function listMine(partyId: string | null, opts: { limit?: unknown; cursor?: unknown; state?: unknown }) {
  const limit = parseLimit(opts.limit);
  const cursor = decodeCursor(opts.cursor);
  const state = opts.state === undefined || opts.state === "" ? null : String(opts.state);
  const rows = await query<OpportunityRow>(
    `SELECT ${SELECT_COLUMNS} FROM opportunity
      WHERE organizer_party_id = $1
        AND ($2::text IS NULL OR state = $2)
        AND ($3::timestamptz IS NULL OR (updated_at, opportunity_id) < ($3::timestamptz, $4::uuid))
      ORDER BY updated_at DESC, opportunity_id DESC LIMIT $5`,
    [partyId, state, cursor?.at ?? null, cursor?.id ?? null, limit + 1],
  );
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page.map(ownerView),
    nextCursor: rows.length > limit && last ? encodeCursor(last.updated_at, last.opportunity_id) : null,
  };
}

/**
 * TD-014: a `Published` opportunity whose end time has passed was never activated and never will
 * be. Nothing cancels or reschedules it by itself; it waits for an operator to cancel it. The
 * supervision reads mark it so that it is not mistaken for an opportunity that is still to start.
 * Read from the state and the database clock, so it also holds before the activation job has run.
 */
export const UNACTIVATED_PAST_END = "unactivated_past_end";
const UNACTIVATED_PAST_END_SQL = "(state = 'Published' AND end_time IS NOT NULL AND end_time <= clock_timestamp())";

/**
 * Admin supervision list and approval queue. Served only on the internal command API.
 * `attention=unactivated_past_end` lists only the opportunities that need that action.
 */
export async function adminList(opts: { limit?: unknown; cursor?: unknown; state?: unknown; attention?: unknown }) {
  const limit = parseLimit(opts.limit);
  const cursor = decodeCursor(opts.cursor);
  const state = opts.state === undefined || opts.state === "" ? null : String(opts.state);
  if (opts.attention !== undefined && opts.attention !== "" && opts.attention !== UNACTIVATED_PAST_END) {
    throw badRequest("VALIDATION_FAILED", "attention is not a known filter");
  }
  const rows = await query<OpportunityRow & { unactivated_past_end: boolean }>(
    `SELECT ${SELECT_COLUMNS}, ${UNACTIVATED_PAST_END_SQL} AS unactivated_past_end FROM opportunity
      WHERE ($1::text IS NULL OR state = $1)
        AND ($2::timestamptz IS NULL OR (updated_at, opportunity_id) < ($2::timestamptz, $3::uuid))
        AND (NOT $5::boolean OR ${UNACTIVATED_PAST_END_SQL})
      ORDER BY updated_at DESC, opportunity_id DESC LIMIT $4`,
    [state, cursor?.at ?? null, cursor?.id ?? null, limit + 1, opts.attention === UNACTIVATED_PAST_END],
  );
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page.map((row) => ({
      ...ownerView(row), organizerPartyId: row.organizer_party_id, needsAction: row.unactivated_past_end ? UNACTIVATED_PAST_END : null,
    })),
    nextCursor: rows.length > limit && last ? encodeCursor(last.updated_at, last.opportunity_id) : null,
  };
}

export async function adminDetail(id: string) {
  const row = await loadOpportunity(getPool(), id);
  if (!row) throw notFound("Opportunity not found");
  const approvals = await query<{
    approver_actor_id: string; decision: string; justification: string | null; submitted_at: Date; decided_at: Date;
  }>(
    `SELECT approver_actor_id, decision, justification, submitted_at, decided_at
       FROM opportunity_approval WHERE opportunity_id = $1 ORDER BY decided_at`,
    [id],
  );
  const cancellation = await query<{
    cancelled_by_actor_id: string | null; reason: string | null; cancelled_at: Date;
    counts_toward_self_cancel: boolean; penalty_points: string | null; cause: string; quota_restoration: string; platform_failure_recorded: boolean | null;
  }>(
    `SELECT cancelled_by_actor_id, reason, cancelled_at, counts_toward_self_cancel, penalty_points::text, cause, quota_restoration, platform_failure_recorded
       FROM opportunity_cancellation WHERE opportunity_id = $1`,
    [id],
  );
  const attention = await query<{ unactivated_past_end: boolean }>(
    `SELECT ${UNACTIVATED_PAST_END_SQL} AS unactivated_past_end FROM opportunity WHERE opportunity_id = $1`, [id]);
  return {
    ...ownerView(row),
    organizerPartyId: row.organizer_party_id,
    needsAction: attention[0]?.unactivated_past_end ? UNACTIVATED_PAST_END : null,
    createdByAccountId: row.created_by_account_id,
    boundConfigVersionId: row.bound_config_version_id,
    history: await history(id),
    approvals: approvals.map((a) => ({
      approver: a.approver_actor_id, decision: a.decision, reason: a.justification,
      round: a.submitted_at.toISOString(), decidedAt: a.decided_at.toISOString(),
    })),
    cancellation: cancellation[0]
      ? {
          by: cancellation[0].cancelled_by_actor_id, reason: cancellation[0].reason,
          at: cancellation[0].cancelled_at.toISOString(),
          countsTowardSelfCancel: cancellation[0].counts_toward_self_cancel,
          penaltyPoints: cancellation[0].penalty_points,
          // `unrecorded` for a cancellation from before causes were recorded (TD-019).
          cause: cancellation[0].cause, quotaRestoration: cancellation[0].quota_restoration,
          // Whether the platform had recorded its own refused start on this opportunity; null before `V9`.
          platformFailureRecorded: cancellation[0].platform_failure_recorded,
        }
      : null,
  };
}
