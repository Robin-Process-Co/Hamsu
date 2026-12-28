import { randomUUID } from "crypto";
import type { PoolClient } from "pg";
import { query, withTransaction } from "../infra/db";
import { enqueueEvent } from "../infra/outbox";
import { dbClock, type ClockFn } from "./store";

/**
 * Invoice issuance control (Decision D-205, determination TD-015).
 *
 * One row holds the state. It is read under a row lock by every transaction that would issue an
 * invoice, so a change and an issuance never overlap: either the invoice is issued before the
 * change commits, or the transaction sees the new state. A missing row, and any failure to read
 * it, issues nothing: a missing row counts as disabled and an error ends the transaction.
 */
export async function invoiceIssuanceEnabled(db: PoolClient): Promise<boolean> {
  const rows = await query<{ enabled: boolean }>("SELECT enabled FROM invoice_issuance_control WHERE singleton FOR SHARE", [], db);
  return rows[0]?.enabled === true;
}

/**
 * Whether the command may enable issuance. Closed.
 *
 * Decision D-205 item 5 wants the other financial gates respected before issuance is enabled, and
 * D-213 keeps real issuance for a separate owner approval. One rule is also missing: with issuance
 * enabled an invoice is issued at provisional selection, before the participant answers, and
 * nothing is decided for such an invoice when the allocation is then released (D-281, OD-069).
 * Until those are settled the command reads and disables, and refuses to enable. It opens by a
 * reviewed change of this constant that names the recorded decision, never by a setting.
 */
export const INVOICE_ISSUANCE_ENABLE_PREREQUISITES_MET: boolean = false;

export type InvoiceIssuanceState = { enabled: boolean; changedAt: string | null; changedBy: string | null };

/** The state as stored, without a lock: for display. A missing row reads as disabled. */
export async function readInvoiceIssuance(): Promise<InvoiceIssuanceState> {
  const row = (await query<{ enabled: boolean; changed_at: Date; changed_by: string }>(
    "SELECT enabled, changed_at, changed_by FROM invoice_issuance_control WHERE singleton",
  ))[0];
  return row ? { enabled: row.enabled, changedAt: row.changed_at.toISOString(), changedBy: row.changed_by } : { enabled: false, changedAt: null, changedBy: null };
}

export type InvoiceIssuanceChange = { changeId: string; enabled: boolean; previousEnabled: boolean; actorId: string; changedAt: string };

/** The recorded changes, newest first. */
export async function readInvoiceIssuanceHistory(limit = 100): Promise<InvoiceIssuanceChange[]> {
  const rows = await query<{ change_id: string; enabled: boolean; previous_enabled: boolean; actor_id: string; changed_at: Date }>(
    "SELECT change_id, enabled, previous_enabled, actor_id, changed_at FROM invoice_issuance_change ORDER BY changed_at DESC, change_id LIMIT $1",
    [Math.min(Math.max(Math.trunc(limit), 1), 500)],
  );
  return rows.map((r) => ({ changeId: r.change_id, enabled: r.enabled, previousEnabled: r.previous_enabled, actorId: r.actor_id, changedAt: r.changed_at.toISOString() }));
}

/**
 * Sets the state and records the change. Setting the state it already has changes nothing and
 * records nothing. Enabling issues no invoice for obligations recorded while it was disabled:
 * they stay pending for the reconciliation (D-205 item 5).
 *
 * The caller must have established that the actor is the Super Admin (never assignable): the
 * only HTTP path is `InternalInvoiceIssuanceController`.
 */
export async function setInvoiceIssuance(actorId: string, enabled: boolean, clockFn: ClockFn = dbClock): Promise<{ changed: boolean; state: InvoiceIssuanceState }> {
  if (!actorId || actorId.length > 200) throw new Error("An actor is required to change invoice issuance");
  return withTransaction(async (db) => {
    const clock = await clockFn(db);
    const current = (await query<{ enabled: boolean; changed_at: Date; changed_by: string }>(
      "SELECT enabled, changed_at, changed_by FROM invoice_issuance_control WHERE singleton FOR UPDATE", [], db,
    ))[0];
    const previous = current?.enabled === true;
    if (current && previous === enabled) {
      return { changed: false, state: { enabled: previous, changedAt: current.changed_at.toISOString(), changedBy: current.changed_by } };
    }
    await query(
      `INSERT INTO invoice_issuance_control (singleton, enabled, changed_at, changed_by) VALUES (TRUE, $1, $2, $3)
       ON CONFLICT (singleton) DO UPDATE SET enabled = EXCLUDED.enabled, changed_at = EXCLUDED.changed_at, changed_by = EXCLUDED.changed_by`,
      [enabled, clock.iso, actorId], db,
    );
    // A missing row that is set to disabled is a change of the record, not of the effect: it is still recorded.
    const changeId = randomUUID();
    await query(
      "INSERT INTO invoice_issuance_change (change_id, enabled, previous_enabled, actor_id, changed_at) VALUES ($1, $2, $3, $4, $5)",
      [changeId, enabled, previous, actorId, clock.iso], db,
    );
    await enqueueEvent(db, {
      eventType: "fee.invoice_issuance_changed",
      aggregateId: changeId,
      actorId,
      payload: { change_id: changeId, enabled, previous_enabled: previous, changed_at: clock.iso },
    });
    return { changed: true, state: { enabled, changedAt: clock.iso, changedBy: actorId } };
  });
}

export type InvoiceObligationTerms = {
  allocationId: string; liablePartyId: string; liableSide: string; opportunityId: string;
  feeBasisAmount: string; feeAmountIrr: string; feeRatePercent: string; tariffModel: "fixed" | "tiered";
  tariffConfigVersionId: string; tierDeterminationId: string | null; recordedAt: string;
};

/** Records what an allocation owes an invoice for, in place of the invoice. Unique per allocation and side. */
export async function recordInvoiceObligation(db: PoolClient, terms: InvoiceObligationTerms): Promise<string> {
  const obligationId = randomUUID();
  await query(
    `INSERT INTO invoice_obligation
       (obligation_id, allocation_id, liable_party_id, liable_side, opportunity_id, currency, fee_basis_amount, fee_amount_irr,
        fee_rate_percent, tariff_model, tariff_config_version_id, tier_determination_id, recorded_at)
     VALUES ($1, $2, $3, $4, $5, 'IRR', $6, $7, $8, $9, $10, $11, $12)`,
    [
      obligationId, terms.allocationId, terms.liablePartyId, terms.liableSide, terms.opportunityId, terms.feeBasisAmount,
      terms.feeAmountIrr, terms.feeRatePercent, terms.tariffModel, terms.tariffConfigVersionId, terms.tierDeterminationId, terms.recordedAt,
    ],
    db,
  );
  return obligationId;
}
