import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { declineAllocation, END_JOB, runCompetitionEnd } from "../../src/competition/closure";
import { feeDebtSnapshot, postEstablishedDebts, type EstablishmentInput, type SnapshotDebt } from "../../src/competition/fee-debt";
import { setInvoiceIssuance } from "../../src/competition/invoice-issuance";
import { submitOffer } from "../../src/competition/offers";
import { recordConfirmationWithdrawal, recordPaymentConfirmation } from "../../src/competition/volume-ledger";
import { getPool, query, withTransaction } from "../../src/infra/db";
import { DomainError } from "../../src/infra/errors";
import type { Actor } from "../../src/infra/identity";
import { test } from "../harness";
import { actor, at, count, DEFAULT_CONFIG, END, events, feeConditions, lease, offerBody, publish, resetDb, setConfig, START } from "./helpers";

/**
 * Fee debts (Decisions D-282, D-288, D-289). Every debt below belongs to a real allocation of a real
 * competition. What establishes a transaction is not part of this service yet: the tests state the
 * establishment themselves, as the caller of `postEstablishedDebts` will.
 */
const MID = START + 60_000;
const HOUR = 3_600_000;
const ESTABLISHED = END + 2 * HOUR;
const DUE = ESTABLISHED + 72 * HOUR;
const iso = (ms: number) => new Date(ms).toISOString();

type Made = { opportunityId: string; organizerPartyId: string; bidder: Actor; allocationId: string };
/** One ended competition with one allocation: an offer of 100 at 1300 by one bidder. Its fee conditions announce a payment period of 72 hours. */
async function allocated(conditions: Record<string, unknown> = { paymentDeadlineHours: "72" }): Promise<Made> {
  const published = await publish({ fee_conditions: feeConditions(conditions) });
  const bidder = actor();
  const result = await submitOffer(bidder, offerBody(published.opportunityId, "1300", "100"), at(MID));
  assert.equal((result.body as { status?: string }).status, "accepted", JSON.stringify(result.body));
  await runCompetitionEnd(await lease(END_JOB, published.opportunityId), "w1", at(END));
  const [allocation] = await query<{ allocation_id: string }>("SELECT allocation_id FROM allocation WHERE opportunity_id = $1", [published.opportunityId]);
  return { ...published, bidder, allocationId: allocation.allocation_id };
}
const establish = (allocationId: string, clockMs: number, extra: Partial<EstablishmentInput> = {}) =>
  withTransaction(async (db) =>
    postEstablishedDebts(db, { allocationId, establishedAt: iso(ESTABLISHED), sourceEventId: randomUUID(), ...extra }, await at(clockMs)(db)));
const refusal = (work: Promise<unknown>) => work.then(() => "accepted", (e: unknown) => (e instanceof DomainError ? e.code : `error: ${(e as Error).message}`));
const debtsOf = (allocationId: string) =>
  query<{ debt_id: string; liable_side: string; liable_party_id: string; revision: string; closed_as: string | null; due_at: Date | null }>(
    "SELECT debt_id, liable_side, liable_party_id, revision::text, closed_as, due_at FROM fee_debt WHERE allocation_id = $1 ORDER BY liable_side", [allocationId]);
const invoiceOf = async (allocationId: string, side: string) =>
  (await query<{ invoice_id: string }>("SELECT invoice_id FROM invoice WHERE allocation_id = $1 AND liable_side = $2", [allocationId, side]))[0].invoice_id;
const keys = (value: object) => Object.keys(value).sort();

test("fee debt D-289: recorded once per liable party at establishment, from the obligation while issuance is disabled, with no amount and no invoice", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  await setInvoiceIssuance("super-admin-1", false, at(START));
  const c = await allocated();
  assert.deepEqual([await count("invoice"), await count("invoice_obligation")], [0, 2]);

  // Nothing is owed before the establishment is stated.
  assert.equal(await count("fee_debt"), 0);
  const first = await establish(c.allocationId, ESTABLISHED + 1000);
  assert.deepEqual([first.posted.length, first.existing.length], [2, 0]);
  const debts = await debtsOf(c.allocationId);
  assert.deepEqual(
    debts.map((d) => [d.liable_side, d.liable_party_id, d.revision, d.closed_as, d.due_at?.getTime()]),
    [["organizer", c.organizerPartyId, "1", null, DUE], ["winning_participant", c.bidder.partyId, "1", null, DUE]],
  );
  const posted = await events("fee.debt_posted");
  assert.deepEqual(
    posted.map((p) => [p.debt_id, p.party_id, p.side, p.revision, p.due_at, p.restriction_paused, p.occurred_at]).sort(),
    [
      [debts[0].debt_id, c.organizerPartyId, "organizer", 1, iso(DUE), false, iso(ESTABLISHED + 1000)],
      [debts[1].debt_id, c.bidder.partyId, "participant", 1, iso(DUE), false, iso(ESTABLISHED + 1000)],
    ].sort(),
  );
  // The contract of the reader: these fields and nothing else. No amount, no name, no invoice.
  for (const p of posted) assert.deepEqual(keys(p), ["debt_id", "due_at", "occurred_at", "party_id", "restriction_paused", "revision", "side"]);
  assert.deepEqual([await count("invoice"), (await events("fee.invoice_issued")).length, (await events("fee.debt_closed")).length], [0, 0, 0]);

  // Stated again, also with other times: nothing is recorded, nothing is announced, the first record stands.
  const again = await establish(c.allocationId, ESTABLISHED + 5000, { establishedAt: iso(ESTABLISHED + HOUR) });
  assert.deepEqual([again.posted, again.existing.sort()], [[], debts.map((d) => d.debt_id).sort()]);
  assert.deepEqual([await count("fee_debt"), await count("fee_debt_revision"), (await events("fee.debt_posted")).length], [2, 2, 2]);
  assert.deepEqual((await debtsOf(c.allocationId)).map((d) => d.due_at?.getTime()), [DUE, DUE]);

  // Refused, with nothing recorded.
  assert.equal(await refusal(establish(c.allocationId, ESTABLISHED, { establishedAt: "soon" })), "FEE_DEBT_TIMES_INVALID");
  assert.equal(await refusal(establish(randomUUID(), ESTABLISHED)), "error: Allocation is not known yet");
  const released = await allocated();
  await declineAllocation(released.bidder, released.opportunityId, released.allocationId, at(END + HOUR));
  assert.equal(await refusal(establish(released.allocationId, ESTABLISHED)), "ALLOCATION_NOT_ESTABLISHABLE");
  // D-033: the period is the one the opportunity announced. None announced, or an unusable one: no debt, and no 72 hours in its place.
  for (const conditions of [{ paymentDeadlineHours: null }, { paymentDeadlineHours: "0" }, { paymentDeadlineHours: "three days" }, { paymentDeadlineHours: 72 }, { paymentDeadlineHours: "999999999999999" }]) {
    const unannounced = await allocated(conditions);
    assert.equal(await refusal(establish(unannounced.allocationId, ESTABLISHED)), "PAYMENT_PERIOD_NOT_BOUND", JSON.stringify(conditions));
  }
  // The announced period is applied as it is: half an hour.
  const short = await allocated({ paymentDeadlineHours: "0.5" });
  await establish(short.allocationId, ESTABLISHED);
  assert.deepEqual((await debtsOf(short.allocationId)).map((d) => d.due_at?.getTime()), [ESTABLISHED + HOUR / 2, ESTABLISHED + HOUR / 2]);
  // One side without a fee record is a fault, not a debt to leave out. Only a test can produce it: the record is guarded.
  const oneSided = await allocated();
  await withTransaction(async (db) => {
    await db.query("SET LOCAL session_replication_role = replica");
    await db.query("DELETE FROM invoice_obligation WHERE allocation_id = $1 AND liable_side = 'organizer'", [oneSided.allocationId]);
  });
  assert.equal(await refusal(establish(oneSided.allocationId, ESTABLISHED)), "FEE_RECORD_MISSING");
  assert.deepEqual([await count("fee_debt"), await count("fee_debt_revision")], [4, 4]);

  // The record itself: never removed, never given to another party, changed only by its next revision; the history never changes.
  const id = debts[0].debt_id;
  for (const statement of [
    "DELETE FROM fee_debt WHERE debt_id = $1",
    "UPDATE fee_debt SET liable_party_id = gen_random_uuid() WHERE debt_id = $1",
    "UPDATE fee_debt SET established_at = established_at + interval '1 day' WHERE debt_id = $1",
    "UPDATE fee_debt SET revision = revision + 2 WHERE debt_id = $1",
    "UPDATE fee_debt SET due_at = due_at + interval '1 day' WHERE debt_id = $1",
    "UPDATE fee_debt_revision SET due_at = due_at + interval '1 day' WHERE debt_id = $1",
    "DELETE FROM fee_debt_revision WHERE debt_id = $1",
  ]) {
    await assert.rejects(query(statement, [id]), /fee debt/, statement);
  }
  // The two tables refer to each other, so only both together can be named; the guard refuses that.
  await assert.rejects(query("TRUNCATE fee_debt_revision, fee_debt"), /cannot be truncated/);
  await assert.rejects(query("TRUNCATE fee_debt_revision"), /cannot truncate a table referenced in a foreign key constraint/);
  // A next revision without its history row would be invisible to the snapshot: the commit is refused.
  await assert.rejects(
    withTransaction(async (db) => void (await db.query("UPDATE fee_debt SET revision = revision + 1 WHERE debt_id = $1", [id]))),
    /fee_debt_current_revision_fk/,
  );
  assert.equal((await debtsOf(c.allocationId))[0].revision, "1");
});

test("fee debt D-289: a settled invoice closes its debt, a withdrawn confirmation opens it again with its due time, each as the next revision", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const c = await allocated();
  assert.equal(await count("invoice"), 2);
  await establish(c.allocationId, ESTABLISHED);
  const [organizer, participant] = await debtsOf(c.allocationId);
  const invoiceId = await invoiceOf(c.allocationId, "winning_participant");

  const confirm = (confirmationId: string, clockMs: number) =>
    recordPaymentConfirmation({ invoiceId, paymentConfirmationId: confirmationId, confirmedAt: iso(clockMs - 1000), fullySettled: true, eventId: randomUUID() }, at(clockMs));
  await confirm("pc-1", ESTABLISHED + HOUR);
  const closed = await events("fee.debt_closed", participant.debt_id);
  assert.deepEqual(closed, [{ debt_id: participant.debt_id, party_id: c.bidder.partyId, revision: 2, closed_as: "settled", closed_at: iso(ESTABLISHED + HOUR) }]);
  // The other party's debt is its own: still open.
  assert.deepEqual((await debtsOf(c.allocationId)).map((d) => [d.revision, d.closed_as]), [["1", null], ["2", "settled"]]);
  assert.equal((await events("fee.debt_closed", organizer.debt_id)).length, 0);

  // The same confirmation delivered again changes nothing.
  await confirm("pc-1", ESTABLISHED + 90 * 60_000);
  assert.equal((await debtsOf(c.allocationId))[1].revision, "2");

  await recordConfirmationWithdrawal(
    { withdrawalId: randomUUID(), paymentConfirmationId: "pc-1", invoiceId, withdrawnAt: iso(ESTABLISHED + 2 * HOUR), actorId: "operator-1", eventId: randomUUID() },
    at(ESTABLISHED + 2 * HOUR),
  );
  const reopened = (await events("fee.debt_posted", participant.debt_id))[1];
  assert.deepEqual(reopened, {
    debt_id: participant.debt_id, party_id: c.bidder.partyId, revision: 3, side: "participant", due_at: iso(DUE), restriction_paused: false,
    occurred_at: iso(ESTABLISHED + 2 * HOUR),
  });
  await confirm("pc-2", ESTABLISHED + 3 * HOUR);
  assert.deepEqual((await events("fee.debt_closed", participant.debt_id)).map((e) => [e.revision, e.closed_at]), [[2, iso(ESTABLISHED + HOUR)], [4, iso(ESTABLISHED + 3 * HOUR)]]);
  assert.deepEqual(
    (await query<{ revision: string; cause: string; closed_as: string | null }>(
      "SELECT revision::text, cause, closed_as FROM fee_debt_revision WHERE debt_id = $1 ORDER BY revision", [participant.debt_id])).map((r) => [r.revision, r.cause, r.closed_as]),
    [["1", "transaction_established", null], ["2", "payment_confirmed", "settled"], ["3", "confirmation_withdrawn", null], ["4", "payment_confirmed", "settled"]],
  );

  // An invoice paid before the establishment: its debt is recorded and closed in one transaction, the other party's stays open.
  const early = await allocated();
  const paid = await invoiceOf(early.allocationId, "organizer");
  await recordPaymentConfirmation({ invoiceId: paid, paymentConfirmationId: "pc-early", confirmedAt: iso(END + HOUR), fullySettled: true, eventId: randomUUID() }, at(END + HOUR + 1000));
  assert.equal(await count("fee_debt WHERE allocation_id = $1", [early.allocationId]), 0);
  await establish(early.allocationId, ESTABLISHED);
  assert.deepEqual((await debtsOf(early.allocationId)).map((d) => [d.liable_side, d.revision, d.closed_as]), [["organizer", "2", "settled"], ["winning_participant", "1", null]]);
});

test("fee debt snapshot D-289: every debt once with its revision at one instant; pages of one snapshot do not move when a debt changes between them", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const a = await allocated();
  const b = await allocated();
  await establish(a.allocationId, ESTABLISHED);
  await establish(b.allocationId, ESTABLISHED + 1000);
  const all = (await query<{ debt_id: string }>("SELECT debt_id FROM fee_debt ORDER BY debt_id")).map((d) => d.debt_id);
  assert.equal(all.length, 4);
  const FIELDS = ["closed_as", "closed_at", "debt_id", "due_at", "occurred_at", "party_id", "restriction_paused", "revision", "side"];

  const snapshotAt = ESTABLISHED + HOUR;
  const first = await feeDebtSnapshot(getPool(), null, at(snapshotAt), 3);
  assert.deepEqual([first.snapshot_at, first.debts.length, typeof first.next_cursor], [iso(snapshotAt), 3, "string"]);

  // Between the two pages: one debt of the first page and the debt of the second page are settled, and a new debt is recorded.
  for (const [n, debtId] of [all[0], all[3]].entries()) {
    const [debt] = await query<{ allocation_id: string; liable_side: string }>("SELECT allocation_id, liable_side FROM fee_debt WHERE debt_id = $1", [debtId]);
    await recordPaymentConfirmation(
      { invoiceId: await invoiceOf(debt.allocation_id, debt.liable_side), paymentConfirmationId: `pc-${n}`, confirmedAt: iso(snapshotAt + HOUR), fullySettled: true, eventId: randomUUID() },
      at(snapshotAt + HOUR + 1000),
    );
  }
  const later = await allocated();
  await establish(later.allocationId, snapshotAt + 2 * HOUR);

  const second = await feeDebtSnapshot(getPool(), first.next_cursor, at(snapshotAt + 3 * HOUR), 3);
  assert.deepEqual([second.snapshot_at, second.next_cursor], [iso(snapshotAt), null]);
  const pages = [...first.debts, ...second.debts];
  // Each debt of that instant once, in the state of that instant: open, revision 1. The later debt is not part of it.
  assert.deepEqual(pages.map((d) => d.debt_id), all);
  assert.deepEqual(pages.map((d) => [d.revision, d.closed_as, d.closed_at, d.due_at, d.restriction_paused]), all.map(() => [1, null, null, iso(DUE), false]));
  for (const d of pages) assert.deepEqual(keys(d), FIELDS);

  // A new snapshot shows the present: six debts, the two settled ones closed with their closing time, side and due time still given.
  const now = snapshotAt + 3 * HOUR;
  const whole: SnapshotDebt[] = [];
  let cursor: string | null = null;
  let pagesRead = 0;
  do {
    const page = await feeDebtSnapshot(getPool(), cursor, at(now), 4);
    assert.equal(page.snapshot_at, iso(now));
    whole.push(...page.debts);
    cursor = page.next_cursor;
    pagesRead += 1;
  } while (cursor !== null);
  assert.deepEqual([pagesRead, whole.length, new Set(whole.map((d) => d.debt_id)).size], [2, 6, 6]);
  const settled = whole.filter((d) => d.closed_as !== null);
  assert.deepEqual(settled.map((d) => d.debt_id).sort(), [all[0], all[3]].sort());
  for (const d of settled) {
    assert.deepEqual([d.revision, d.closed_as, d.closed_at, d.occurred_at, d.due_at], [2, "settled", iso(snapshotAt + HOUR + 1000), iso(snapshotAt + HOUR + 1000), iso(DUE)]);
    assert.ok(d.side === "organizer" || d.side === "participant");
  }
  // Before anything was recorded the snapshot is empty and complete.
  assert.deepEqual(await feeDebtSnapshot(getPool(), null, at(END)), { snapshot_at: iso(END), debts: [], next_cursor: null });

  // A cursor that this service did not write is refused.
  for (const bad of ["x", Buffer.from("2027-01-01T00:00:00.000Z|not-an-id").toString("base64url"), Buffer.from(`yesterday|${all[0]}`).toString("base64url"),
    Buffer.from(`${iso(now)}|${all[0]}|more`).toString("base64url")]) {
    assert.equal(await refusal(feeDebtSnapshot(getPool(), bad, at(now))), "CURSOR_INVALID", bad);
  }
});
