import { randomUUID } from "crypto";
import type { PoolClient } from "pg";
import { query, withTransaction } from "../infra/db";
import { enqueueEvent } from "../infra/outbox";
import { productionEnvironment, syntheticOnly } from "../infra/synthetic-only";
import { takeInvoiceNumber } from "./invoice-number";
import { dbClock, type Clock, type ClockFn } from "./store";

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
 * D-213 keeps real issuance for a separate owner approval. Until that is given the command reads
 * and disables, and refuses to enable. It opens by a reviewed change of this constant that names
 * the recorded decision, never by a setting. (The earlier open point, an invoice issued at
 * selection and then released, no longer exists: invoices are issued at establishment, D-326.)
 */
export const INVOICE_ISSUANCE_ENABLE_PREREQUISITES_MET: boolean = false;

/**
 * Whether the command may enable issuance in the environment with this name (`HAMSU_APP_ENV`).
 *
 * Decision D-362 item 4 allows synthetic invoices on the Iranian Test/Stage server. So the one
 * environment named exactly `stage` may enable, and what it then issues is test invoices for listed
 * test accounts only (`issueEstablishedInvoices`). Every other name, a missing name, `production`
 * and `development` included, is decided by the constant above: real issuance stays refused.
 * The caller passes the environment; this module reads no setting.
 */
export function invoiceIssuanceEnableAllowed(environmentName: string | undefined): boolean {
  return INVOICE_ISSUANCE_ENABLE_PREREQUISITES_MET || environmentName === "stage";
}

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
 * records nothing. Enabling issues no invoice for allocations established while it was disabled:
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

/**
 * Issues the invoice of every open obligation of an allocation that has just been established
 * (Decision D-326). Must run in the transaction that establishes it, after the allocation row was
 * updated there: the row lock is the one the database guards take first.
 *
 * While issuance is disabled, absent or unreadable it issues nothing and the obligations stay as
 * they are (D-205). An obligation that already has its invoice, or that was closed, is left alone,
 * so a repeat issues nothing twice. The amounts are those recorded at selection; nothing is
 * calculated again. The number is taken here, for the year of the instant that becomes `issued_at`.
 *
 * Decision D-362 item 4: where only test accounts may act, an invoice is a test invoice and is
 * issued only when every liable party of the open obligations is in `listedTestParties`, the set
 * identity reported as listed test accounts just before this transaction. Without the set, or with
 * one party missing from it, nothing is issued for the allocation and its obligations stay open;
 * the establishment itself goes on. Elsewhere the set is not looked at and no invoice is a test.
 *
 * In the environment named `production` the stored state alone issues nothing: the constant above
 * must be open as well. A database whose state was enabled on Stage and that is later run under
 * the name production (a restore, a wrong setting) therefore issues no real invoice.
 */
export async function issueEstablishedInvoices(
  db: PoolClient, allocationId: string, clock: Clock, listedTestParties: ReadonlySet<string> | null = null,
): Promise<string[]> {
  if (!(await invoiceIssuanceEnabled(db))) return [];
  if (productionEnvironment() && !INVOICE_ISSUANCE_ENABLE_PREREQUISITES_MET) return [];
  const testOnly = syntheticOnly();
  const open = await query<{
    obligation_id: string; liable_party_id: string; liable_side: string; opportunity_id: string; basis: string; fee: string; rate: string;
    tariff_model: string; tariff_config_version_id: string; tier_determination_id: string | null; tier_index: number | null; volume_irr: string | null;
  }>(
    `SELECT o.obligation_id, o.liable_party_id, o.liable_side, o.opportunity_id, o.fee_basis_amount::text AS basis, o.fee_amount_irr::text AS fee,
            o.fee_rate_percent::text AS rate, o.tariff_model, o.tariff_config_version_id, o.tier_determination_id, d.tier_index, d.volume_irr::text AS volume_irr
       FROM invoice_obligation o LEFT JOIN party_tier_determination d ON d.determination_id = o.tier_determination_id
      WHERE o.allocation_id = $1 AND o.invoice_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM invoice_obligation_closure c WHERE c.obligation_id = o.obligation_id)
      ORDER BY o.liable_side
        FOR UPDATE OF o`,
    [allocationId],
    db,
  );
  if (testOnly && !(listedTestParties && open.every((o) => listedTestParties.has(o.liable_party_id)))) return [];
  const issued: string[] = [];
  for (const o of open) {
    const invoiceId = randomUUID();
    const number = await takeInvoiceNumber(db, clock);
    await query(
      `INSERT INTO invoice
         (invoice_id, allocation_id, liable_party_id, liable_side, opportunity_id, currency, fee_basis_amount,
          fee_amount_irr, fee_rate_percent, tariff_model, tariff_config_version_id, status, issued_at, updated_at, tier_determination_id,
          number_year, number_seq, synthetic_test)
       VALUES ($1, $2, $3, $4, $5, 'IRR', $6, $7, $8, $9, $10, 'issued', $11, $11, $12, $13, $14, $15)`,
      [
        invoiceId, allocationId, o.liable_party_id, o.liable_side, o.opportunity_id, o.basis, o.fee, o.rate, o.tariff_model,
        o.tariff_config_version_id, clock.iso, o.tier_determination_id, number.year, number.seq.toString(), testOnly,
      ],
      db,
    );
    await query("UPDATE invoice_obligation SET invoice_id = $2, reconciled_at = $3 WHERE obligation_id = $1", [o.obligation_id, invoiceId, clock.iso], db);
    await enqueueEvent(db, {
      eventType: "fee.invoice_issued",
      aggregateId: invoiceId,
      actorId: "system",
      payload: {
        invoice_id: invoiceId, invoice_number: number.text, allocation_id: allocationId, opportunity_id: o.opportunity_id,
        liable_party_id: o.liable_party_id, liable_side: o.liable_side, fee_amount_irr: o.fee, fee_basis_amount: o.basis,
        fee_rate_percent: o.rate, tariff_model: o.tariff_model,
        tariff_config_version_id: o.tariff_config_version_id,
        ...(o.tier_determination_id ? { tier_determination_id: o.tier_determination_id, tier_index: o.tier_index, settled_volume_irr: o.volume_irr } : {}),
        // Always stated (D-362 item 4): true on a test invoice, which every reader shows as a test, false on any other.
        // An event sent before this field was always stated has none; a reader takes that as unknown.
        synthetic_test: testOnly,
      },
    });
    issued.push(invoiceId);
  }
  return issued;
}
