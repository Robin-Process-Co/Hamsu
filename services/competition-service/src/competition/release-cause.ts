import { randomUUID } from "crypto";
import { query, withTransaction } from "../infra/db";
import { badRequest, conflict, notFound } from "../infra/errors";
import { dbClock, type ClockFn } from "./store";

/**
 * Cause of the release of an allocation, and what it means for the participant's fee
 * (Decision D-281). It applies to an allocation released before its invoice is issued, that is
 * to the obligations recorded while invoice issuance was disabled (D-205).
 *
 * - No record: undetermined. A decline or an expiry alone establishes no fault.
 * - `participant`: the fee stays payable; the obligation waits for the reconciliation.
 * - `platform`, `organizer`, `outside`: the participant pays nothing; the obligation is closed
 *   without an invoice, in the same transaction, and that is final.
 * - `undetermined`, recorded: the case was looked at and is still open; nothing is invoiced or closed.
 *
 * The organizer's obligation of a released allocation is not decided by D-281: it is kept,
 * not invoiced and not closed. The amounts are those recorded at allocation; nothing is recalculated.
 *
 * An allocation whose invoices were issued when it was created (issuance enabled) is outside
 * this rule: nothing here touches an issued invoice, and no cause is recorded for it (OD-069).
 */
export const RELEASE_CAUSES = ["participant", "platform", "organizer", "outside", "undetermined"] as const;
export type ReleaseCause = (typeof RELEASE_CAUSES)[number];
const NO_FEE_CAUSES: readonly ReleaseCause[] = ["platform", "organizer", "outside"];

/** Who recorded it: taken from the verified operator token by the caller, never from the request body. */
export type ReleaseCauseActor = { operatorId: string; sessionId?: string | null; clientId?: string | null; tokenId?: string | null };
export type ReleaseCauseInput = { cause: unknown; reason: unknown; evidenceReference?: unknown };
export type ReleaseCauseRecord = {
  causeId: string; allocationId: string; cause: ReleaseCause; reason: string; evidenceReference: string | null;
  actorId: string; recordedAt: string; participantObligation: "closed_without_invoice" | "payable_pending_invoice" | "held_undetermined";
};

function clean(input: ReleaseCauseInput): { cause: ReleaseCause; reason: string; evidenceReference: string | null } {
  if (typeof input.cause !== "string" || !(RELEASE_CAUSES as readonly string[]).includes(input.cause)) {
    throw badRequest("RELEASE_CAUSE_INVALID", "The cause is not one of the recorded causes");
  }
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason.length < 3 || reason.length > 2000) throw badRequest("REASON_REQUIRED", "A recorded reason is required");
  const evidence = input.evidenceReference === undefined || input.evidenceReference === null ? null
    : typeof input.evidenceReference === "string" ? input.evidenceReference.trim() : "";
  if (evidence !== null && (evidence.length < 1 || evidence.length > 500)) throw badRequest("EVIDENCE_REFERENCE_INVALID", "The evidence reference is not usable");
  // A cause outside the undetermined one is a decision: it names what it rests on.
  if (input.cause !== "undetermined" && evidence === null) throw badRequest("EVIDENCE_REFERENCE_REQUIRED", "A decided cause needs a reference to its evidence");
  return { cause: input.cause as ReleaseCause, reason, evidenceReference: evidence };
}

const dispositionOf = (cause: ReleaseCause): ReleaseCauseRecord["participantObligation"] =>
  NO_FEE_CAUSES.includes(cause) ? "closed_without_invoice" : cause === "participant" ? "payable_pending_invoice" : "held_undetermined";

/**
 * Records the cause of a release. The caller must have established that the actor is the
 * Super Admin. A later record replaces an earlier one until the participant's obligation is
 * invoiced or closed; after that the cause is final.
 */
export async function recordReleaseCause(actor: ReleaseCauseActor, allocationId: string, input: ReleaseCauseInput, clockFn: ClockFn = dbClock): Promise<ReleaseCauseRecord> {
  if (!actor.operatorId || actor.operatorId.length > 200) throw new Error("An actor is required to record a release cause");
  const { cause, reason, evidenceReference } = clean(input);
  return withTransaction(async (db) => {
    const clock = await clockFn(db);
    // The allocation first, then the obligation: the same order as the database guards.
    const allocation = (await query<{ status: string }>("SELECT status FROM allocation WHERE allocation_id = $1 FOR UPDATE", [allocationId], db))[0];
    if (!allocation) throw notFound("Allocation not found");
    if (allocation.status !== "released") throw conflict("ALLOCATION_NOT_RELEASED", "A cause is recorded for a released allocation only");
    const obligation = (await query<{ obligation_id: string; invoice_id: string | null; closed: boolean }>(
      `SELECT o.obligation_id, o.invoice_id, EXISTS (SELECT 1 FROM invoice_obligation_closure c WHERE c.obligation_id = o.obligation_id) AS closed
         FROM invoice_obligation o WHERE o.allocation_id = $1 AND o.liable_side = 'winning_participant' FOR UPDATE OF o`,
      [allocationId], db,
    ))[0];
    if (!obligation) {
      // Its invoices were issued at allocation, or it has neither: D-281 does not reach it.
      throw conflict("RELEASE_CAUSE_NOT_APPLICABLE", "This allocation has no pending invoice obligation; nothing was changed");
    }
    if (obligation.invoice_id !== null || obligation.closed) {
      throw conflict("RELEASE_CAUSE_FINAL", "The participant's obligation of this allocation is already invoiced or closed; nothing was changed");
    }
    const causeId = randomUUID();
    await query(
      `INSERT INTO allocation_release_cause
         (cause_id, allocation_id, cause, source, reason, evidence_reference, actor_id, session_id, client_id, token_id, recorded_at)
       VALUES ($1, $2, $3, 'administrator', $4, $5, $6, $7, $8, $9, $10)`,
      [causeId, allocationId, cause, reason, evidenceReference, actor.operatorId, actor.sessionId ?? null, actor.clientId ?? null, actor.tokenId ?? null, clock.iso],
      db,
    );
    if (NO_FEE_CAUSES.includes(cause)) {
      await query(
        "INSERT INTO invoice_obligation_closure (obligation_id, cause_id, actor_id, closed_at) VALUES ($1, $2, $3, $4)",
        [obligation.obligation_id, causeId, actor.operatorId, clock.iso], db,
      );
    }
    return { causeId, allocationId, cause, reason, evidenceReference, actorId: actor.operatorId, recordedAt: clock.iso, participantObligation: dispositionOf(cause) };
  });
}

export type ReleasedObligation = {
  obligationId: string; allocationId: string; opportunityId: string; liableSide: "organizer" | "winning_participant"; liablePartyId: string;
  feeAmountIrr: string; recordedAt: string; releasedAt: string | null; releaseReason: string | null;
  cause: ReleaseCause; causeRecordedAt: string | null; causeRecordedBy: string | null;
  /** What the reconciliation may do with it. `held_*` and `closed_without_invoice` issue nothing. */
  disposition: "invoiced" | "closed_without_invoice" | "payable_pending_invoice" | "held_undetermined" | "held_organizer_rule_open";
};

export type ReleasedObligationQuery = {
  /** Also the invoiced and the closed ones. Without it only those still waiting are listed. */
  includeSettled?: boolean;
  /** The `obligationId` of the last item of the page before. */
  after?: string | null;
  limit?: number;
};

/**
 * The obligations of released allocations with the cause in force, oldest release first, in pages.
 * By default only those still waiting for a cause, a rule or an invoice, so that settled ones never
 * push an undecided one out of sight. For the Super Admin.
 */
export async function listReleasedObligations(opts: ReleasedObligationQuery = {}): Promise<{ items: ReleasedObligation[]; nextAfter: string | null }> {
  const limit = Math.min(Math.max(Math.trunc(opts.limit ?? 100), 1), 500);
  const rows = await query<{
    obligation_id: string; allocation_id: string; opportunity_id: string; liable_side: "organizer" | "winning_participant"; liable_party_id: string;
    fee: string; recorded_at: Date; released_at: Date | null; release_reason: string | null; invoice_id: string | null; closed: boolean;
    cause: ReleaseCause | null; cause_at: Date | null; cause_by: string | null;
  }>(
    `SELECT o.obligation_id, o.allocation_id, o.opportunity_id, o.liable_side, o.liable_party_id, o.fee_amount_irr::text AS fee, o.recorded_at,
            a.released_at, a.release_reason, o.invoice_id,
            EXISTS (SELECT 1 FROM invoice_obligation_closure c WHERE c.obligation_id = o.obligation_id) AS closed,
            k.cause, k.recorded_at AS cause_at, k.actor_id AS cause_by
       FROM invoice_obligation o
       JOIN allocation a ON a.allocation_id = o.allocation_id AND a.status = 'released'
       LEFT JOIN LATERAL (
         SELECT cause, recorded_at, actor_id FROM allocation_release_cause r
          WHERE r.allocation_id = o.allocation_id ORDER BY r.cause_seq DESC LIMIT 1) k ON TRUE
      WHERE ($2::boolean OR (o.invoice_id IS NULL AND NOT EXISTS (SELECT 1 FROM invoice_obligation_closure c WHERE c.obligation_id = o.obligation_id)))
        AND ($3::uuid IS NULL OR (a.released_at, o.obligation_id) > (
              SELECT pa.released_at, po.obligation_id FROM invoice_obligation po JOIN allocation pa ON pa.allocation_id = po.allocation_id
               WHERE po.obligation_id = $3::uuid))
      ORDER BY a.released_at, o.obligation_id
      LIMIT $1`,
    [limit + 1, opts.includeSettled === true, opts.after ?? null],
  );
  const page = rows.slice(0, limit);
  const items = page.map((r) => {
    const cause: ReleaseCause = r.cause ?? "undetermined";
    const disposition: ReleasedObligation["disposition"] = r.invoice_id !== null ? "invoiced"
      : r.closed ? "closed_without_invoice"
      : r.liable_side === "organizer" ? "held_organizer_rule_open"
      : cause === "participant" ? "payable_pending_invoice" : "held_undetermined";
    return {
      obligationId: r.obligation_id, allocationId: r.allocation_id, opportunityId: r.opportunity_id, liableSide: r.liable_side, liablePartyId: r.liable_party_id,
      feeAmountIrr: r.fee, recordedAt: r.recorded_at.toISOString(), releasedAt: r.released_at ? r.released_at.toISOString() : null, releaseReason: r.release_reason,
      cause, causeRecordedAt: r.cause_at ? r.cause_at.toISOString() : null, causeRecordedBy: r.cause_by, disposition,
    };
  });
  return { items, nextAfter: rows.length > limit ? page[page.length - 1].obligation_id : null };
}
