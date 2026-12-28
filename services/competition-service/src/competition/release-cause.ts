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
/**
 * `expectedCauseId` is the cause the operator saw when deciding: its id, or null when none was
 * recorded. It must be stated, and the command is refused when another cause is in force by then,
 * so a decision is never taken on a screen that is out of date.
 */
export type ReleaseCauseInput = { cause: unknown; reason: unknown; evidenceReference?: unknown; expectedCauseId: unknown };
export type ReleaseCauseRecord = {
  causeId: string; allocationId: string; cause: ReleaseCause; reason: string; evidenceReference: string | null;
  actorId: string; recordedAt: string; participantObligation: "closed_without_invoice" | "payable_pending_invoice" | "held_undetermined";
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function clean(input: ReleaseCauseInput): { cause: ReleaseCause; reason: string; evidenceReference: string | null; expectedCauseId: string | null } {
  if (input.expectedCauseId !== null && (typeof input.expectedCauseId !== "string" || !UUID_RE.test(input.expectedCauseId))) {
    throw badRequest("EXPECTED_CAUSE_REQUIRED", "State the cause last seen for this allocation: its id, or null when none was recorded");
  }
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
  return { cause: input.cause as ReleaseCause, reason, evidenceReference: evidence, expectedCauseId: input.expectedCauseId === null ? null : input.expectedCauseId.toLowerCase() };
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
  const { cause, reason, evidenceReference, expectedCauseId } = clean(input);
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
    const inForce = (await query<{ cause_id: string }>(
      "SELECT cause_id FROM allocation_release_cause WHERE allocation_id = $1 ORDER BY cause_seq DESC LIMIT 1", [allocationId], db,
    ))[0]?.cause_id ?? null;
    if (inForce !== expectedCauseId) {
      throw conflict("RELEASE_CAUSE_CHANGED", "Another cause is in force for this allocation than the one this decision was based on; nothing was changed", { causeInForce: inForce });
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

export type ReleaseCauseEntry = {
  causeId: string; cause: ReleaseCause; reason: string; evidenceReference: string | null; recordedAt: string; recordedBy: string;
};
export type ReleasedObligation = {
  obligationId: string; liableSide: "organizer" | "winning_participant"; liablePartyId: string; feeAmountIrr: string; recordedAt: string;
  /** What the reconciliation may do with it. `held_*` and `closed_without_invoice` issue nothing. */
  disposition: "invoiced" | "closed_without_invoice" | "payable_pending_invoice" | "held_undetermined" | "held_organizer_rule_open";
};
export type ReleasedAllocation = {
  allocationId: string; opportunityId: string; releasedAt: string | null; releaseReason: string | null;
  /** The cause in force; `undetermined` also when nothing was recorded (`causeInForce` is then null). */
  cause: ReleaseCause;
  causeInForce: ReleaseCauseEntry | null;
  /** Every record, oldest first; the last one is the cause in force. */
  history: ReleaseCauseEntry[];
  /** Both sides of the allocation, always together. */
  obligations: ReleasedObligation[];
};

export type ReleasedAllocationQuery = {
  /** Also the allocations with nothing left waiting. Without it only those with an obligation that still waits are listed. */
  includeSettled?: boolean;
  /** The `allocationId` of the last item of the page before. */
  after?: string | null;
  limit?: number;
};

const WAITING_SQL = "(o.invoice_id IS NULL AND NOT EXISTS (SELECT 1 FROM invoice_obligation_closure c WHERE c.obligation_id = o.obligation_id))";

/**
 * Released allocations that have invoice obligations, with the cause in force, the whole record of
 * causes and both obligations, oldest release first, in pages of allocations. By default only those
 * with an obligation still waiting for a cause, a rule or an invoice, so that settled ones never
 * push an undecided one out of sight. `nextAfter` is null when no further page exists. For the Super Admin.
 */
export async function listReleasedAllocations(opts: ReleasedAllocationQuery = {}): Promise<{ items: ReleasedAllocation[]; nextAfter: string | null }> {
  const limit = Math.min(Math.max(Math.trunc(opts.limit ?? 50), 1), 200);
  const allocations = await query<{ allocation_id: string; opportunity_id: string; released_at: Date | null; release_reason: string | null }>(
    `SELECT a.allocation_id, a.opportunity_id, a.released_at, a.release_reason
       FROM allocation a
      WHERE a.status = 'released'
        AND EXISTS (SELECT 1 FROM invoice_obligation o WHERE o.allocation_id = a.allocation_id AND ($2::boolean OR ${WAITING_SQL}))
        AND ($3::uuid IS NULL OR (a.released_at, a.allocation_id) > (SELECT p.released_at, p.allocation_id FROM allocation p WHERE p.allocation_id = $3::uuid))
      ORDER BY a.released_at, a.allocation_id
      LIMIT $1`,
    [limit + 1, opts.includeSettled === true, opts.after ?? null],
  );
  const page = allocations.slice(0, limit);
  const ids = page.map((a) => a.allocation_id);
  const obligations = ids.length === 0 ? [] : await query<{
    obligation_id: string; allocation_id: string; liable_side: "organizer" | "winning_participant"; liable_party_id: string;
    fee: string; recorded_at: Date; invoice_id: string | null; closed: boolean;
  }>(
    `SELECT o.obligation_id, o.allocation_id, o.liable_side, o.liable_party_id, o.fee_amount_irr::text AS fee, o.recorded_at, o.invoice_id,
            EXISTS (SELECT 1 FROM invoice_obligation_closure c WHERE c.obligation_id = o.obligation_id) AS closed
       FROM invoice_obligation o WHERE o.allocation_id = ANY($1::uuid[]) ORDER BY o.liable_side`,
    [ids],
  );
  const causes = ids.length === 0 ? [] : await query<{
    allocation_id: string; cause_id: string; cause: ReleaseCause; reason: string; evidence_reference: string | null; recorded_at: Date; actor_id: string;
  }>(
    `SELECT allocation_id, cause_id, cause, reason, evidence_reference, recorded_at, actor_id
       FROM allocation_release_cause WHERE allocation_id = ANY($1::uuid[]) ORDER BY cause_seq`,
    [ids],
  );
  const items = page.map((a): ReleasedAllocation => {
    const history = causes.filter((c) => c.allocation_id === a.allocation_id).map((c): ReleaseCauseEntry => ({
      causeId: c.cause_id, cause: c.cause, reason: c.reason, evidenceReference: c.evidence_reference,
      recordedAt: c.recorded_at.toISOString(), recordedBy: c.actor_id,
    }));
    const causeInForce = history.length > 0 ? history[history.length - 1] : null;
    const cause: ReleaseCause = causeInForce?.cause ?? "undetermined";
    return {
      allocationId: a.allocation_id, opportunityId: a.opportunity_id,
      releasedAt: a.released_at ? a.released_at.toISOString() : null, releaseReason: a.release_reason,
      cause, causeInForce, history,
      obligations: obligations.filter((o) => o.allocation_id === a.allocation_id).map((o): ReleasedObligation => ({
        obligationId: o.obligation_id, liableSide: o.liable_side, liablePartyId: o.liable_party_id, feeAmountIrr: o.fee, recordedAt: o.recorded_at.toISOString(),
        disposition: o.invoice_id !== null ? "invoiced"
          : o.closed ? "closed_without_invoice"
          : o.liable_side === "organizer" ? "held_organizer_rule_open"
          : cause === "participant" ? "payable_pending_invoice" : "held_undetermined",
      })),
    };
  });
  return { items, nextAfter: allocations.length > limit ? page[page.length - 1].allocation_id : null };
}
