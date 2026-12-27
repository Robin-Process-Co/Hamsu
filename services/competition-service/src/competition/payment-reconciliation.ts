import { query, type Db } from "../infra/db";
import { unavailable } from "../infra/errors";

/**
 * Reconciliation of payment confirmations between their owner (`contract-service`) and what this
 * service applied (FEE-settlement-integration.md B.4). The ledger's own reconciliation
 * (`reconcileLedger`) cannot see a confirmation that was never delivered; this one can.
 *
 * It reads and reports. It writes nothing, applies nothing and sends nothing again: a difference
 * is resolved by the owner of the record delivering its event again.
 */
export type SourcePaymentRecord = {
  paymentConfirmationId: string;
  invoiceId: string;
  paidAt: string;
  confirmedAt: string;
  event: { eventId: string; published: boolean } | null;
  withdrawal: { withdrawalId: string; withdrawnAt: string; event: { eventId: string; published: boolean } | null } | null;
};

/** The read of the authoritative records, by period and page. */
export type PaymentRecordSource = {
  page(input: { from: string; before: string; after: string | null; limit: number }): Promise<{ records: SourcePaymentRecord[]; next: string | null }>;
};

/** No approved read of `contract-service` exists yet, so nothing can be reconciled: fail closed, never "no differences". */
const unavailableSource: PaymentRecordSource = {
  async page() {
    throw unavailable("CONFIRMATION_SOURCE_UNAVAILABLE", "The payment confirmations cannot be read from their owner");
  },
};
let source: PaymentRecordSource = unavailableSource;
/** Installs the read; `null` restores the fail-closed default. */
export function setPaymentRecordSource(port: PaymentRecordSource | null): void {
  source = port ?? unavailableSource;
}

type Undelivered = { paymentConfirmationId: string; invoiceId: string; eventId: string | null; eventPublished: boolean | null };

export type PaymentReconciliation = {
  from: string;
  before: string;
  /** Confirmations the owner holds for the period. */
  sourceConfirmations: number;
  /** Held by the owner, not recorded here: the event was lost, is still in the owner's outbox, or is held or dead-lettered here. */
  confirmationsNotApplied: Undelivered[];
  /** Withdrawn at the owner, no withdrawal recorded here. */
  withdrawalsNotApplied: Array<Undelivered & { withdrawalId: string }>;
  /** Recorded here with another invoice or other times than the owner states. */
  differing: Array<{ paymentConfirmationId: string; fields: string[] }>;
  /** Recorded here from an event for the period, unknown to the owner. */
  unknownToSource: Array<{ paymentConfirmationId: string; invoiceId: string }>;
  /** Withdrawals recorded here that the owner does not state for a confirmation it holds. */
  withdrawalsUnknownToSource: Array<{ paymentConfirmationId: string; withdrawalId: string }>;
  /** True when the two sides agree for the period. */
  consistent: boolean;
};

const PAGE = 500;
const same = (a: Date | null, b: string | null) => (a === null ? b === null : b !== null && a.getTime() === Date.parse(b));

/** Compares the owner's records for [from, before) with this service's settlements and corrections. Read-only. */
export async function reconcilePaymentRecords(db: Db, period: { from: string; before: string }): Promise<PaymentReconciliation> {
  const records: SourcePaymentRecord[] = [];
  let after: string | null = null;
  do {
    const page = await source.page({ from: period.from, before: period.before, after, limit: PAGE });
    records.push(...page.records);
    after = page.next;
  } while (after);

  const ids = records.map((r) => r.paymentConfirmationId);
  const applied = new Map(
    (await query<{ payment_confirmation_id: string; invoice_id: string; confirmed_at: Date; paid_at: Date | null }>(
      "SELECT payment_confirmation_id, invoice_id, confirmed_at, paid_at FROM invoice_settlement WHERE payment_confirmation_id = ANY($1::text[])", [ids], db,
    )).map((row) => [row.payment_confirmation_id, row]),
  );
  const corrected = new Map(
    (await query<{ payment_confirmation_id: string; withdrawal_id: string }>(
      "SELECT payment_confirmation_id, withdrawal_id FROM volume_correction WHERE payment_confirmation_id = ANY($1::text[])", [ids], db,
    )).map((row) => [row.payment_confirmation_id, row.withdrawal_id]),
  );
  const report: PaymentReconciliation = {
    from: period.from, before: period.before, sourceConfirmations: records.length,
    confirmationsNotApplied: [], withdrawalsNotApplied: [], differing: [], unknownToSource: [], withdrawalsUnknownToSource: [], consistent: false,
  };
  for (const record of records) {
    const here = applied.get(record.paymentConfirmationId);
    if (!here) {
      report.confirmationsNotApplied.push({
        paymentConfirmationId: record.paymentConfirmationId, invoiceId: record.invoiceId,
        eventId: record.event?.eventId ?? null, eventPublished: record.event?.published ?? null,
      });
    } else {
      const fields = [
        here.invoice_id === record.invoiceId ? null : "invoice_id",
        same(here.confirmed_at, record.confirmedAt) ? null : "confirmed_at",
        same(here.paid_at, record.paidAt) ? null : "paid_at",
      ].filter((f): f is string => f !== null);
      if (fields.length) report.differing.push({ paymentConfirmationId: record.paymentConfirmationId, fields });
    }
    const withdrawalHere = corrected.get(record.paymentConfirmationId);
    if (record.withdrawal && withdrawalHere !== record.withdrawal.withdrawalId) {
      report.withdrawalsNotApplied.push({
        paymentConfirmationId: record.paymentConfirmationId, invoiceId: record.invoiceId, withdrawalId: record.withdrawal.withdrawalId,
        eventId: record.withdrawal.event?.eventId ?? null, eventPublished: record.withdrawal.event?.published ?? null,
      });
    }
    if (withdrawalHere && withdrawalHere !== record.withdrawal?.withdrawalId) {
      report.withdrawalsUnknownToSource.push({ paymentConfirmationId: record.paymentConfirmationId, withdrawalId: withdrawalHere });
    }
  }
  const known = new Set(ids);
  const local = await query<{ payment_confirmation_id: string; invoice_id: string }>(
    `SELECT payment_confirmation_id, invoice_id FROM invoice_settlement
      WHERE source = 'event' AND confirmed_at >= $1 AND confirmed_at < $2 ORDER BY payment_confirmation_id`,
    [period.from, period.before], db,
  );
  for (const row of local) {
    if (!known.has(row.payment_confirmation_id)) report.unknownToSource.push({ paymentConfirmationId: row.payment_confirmation_id, invoiceId: row.invoice_id });
  }
  report.consistent = report.confirmationsNotApplied.length + report.withdrawalsNotApplied.length + report.differing.length
    + report.unknownToSource.length + report.withdrawalsUnknownToSource.length === 0;
  return report;
}
