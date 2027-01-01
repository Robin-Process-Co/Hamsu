import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { END_JOB, runCompetitionEnd } from "../../src/competition/closure";
import { submitOffer } from "../../src/competition/offers";
import { allocationRecords, allocationReport, debtRecords, financeReport, invoiceRecords, REPORT_MAX_DAYS, reportRange } from "../../src/competition/reports";
import { query } from "../../src/infra/db";
import { DomainError } from "../../src/infra/errors";
import type { Actor } from "../../src/infra/identity";
import { test } from "../harness";
import {
  actor, at, confirmAsWinner, confirmSetAsOrganizer, count, DEFAULT_CONFIG, END, establishAll, lapseUnconfirmed, lease, offerBody, publish, resetDb, setConfig, START,
} from "./helpers";

// Decision D-357 (Docs/proposals/report-reads.md). Synthetic data only.
const HOUR = 3_600_000;
process.env.ALLOCATION_HOLD_RETRY_SECONDS ??= "60";
const tehranDay = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tehran" }).format(new Date(ms));
const code = (work: () => unknown) => {
  try { work(); return "ok"; } catch (e) { return (e as DomainError).code; }
};

test("reports D-357: a range is two calendar days, forward and bounded; an unknown filter is refused", async () => {
  assert.deepEqual(reportRange({ from: "2026-03-01", to: "2026-03-01" }), { from: "2026-03-01", to: "2026-03-01" });
  assert.equal(code(() => reportRange({ from: "2026-03-01" })), "REPORT_RANGE_REQUIRED");
  assert.equal(code(() => reportRange({ from: "2026-02-30", to: "2026-03-01" })), "REPORT_RANGE_REQUIRED");
  assert.equal(code(() => reportRange({ from: "2026-03-01T00:00:00Z", to: "2026-03-02" })), "REPORT_RANGE_REQUIRED");
  assert.equal(code(() => reportRange({ from: "2026-03-02", to: "2026-03-01" })), "REPORT_RANGE_INVALID");
  assert.equal(REPORT_MAX_DAYS, 366);
  assert.equal(code(() => reportRange({ from: "2026-01-01", to: "2027-01-01" })), "ok");
  assert.equal(code(() => reportRange({ from: "2026-01-01", to: "2027-01-02" })), "REPORT_RANGE_INVALID");
  const refused = (work: Promise<unknown>) => work.then(() => "ok", (e: DomainError) => e.code);
  const range = { from: "2026-03-01", to: "2026-03-02" };
  assert.equal(await refused(allocationReport({ ...range, mode: "lottery" })), "REPORT_FILTER_INVALID");
  assert.equal(await refused(allocationRecords({ ...range, status: "partially_paid" }, false)), "REPORT_FILTER_INVALID");
  assert.equal(await refused(allocationRecords({ ...range, limit: "201" }, false)), "REPORT_FILTER_INVALID");
  assert.equal(await refused(invoiceRecords({ ...range, status: "partially_paid" }, false)), "REPORT_FILTER_INVALID");
  assert.equal(await refused(debtRecords({ ...range, state: "late" }, false)), "REPORT_FILTER_INVALID");
  assert.equal(await refused(financeReport({ ...range, liableSide: "platform" })), "REPORT_FILTER_INVALID");
});

test("reports D-357: allocations, reserves, established transactions, invoices and debts of a period are counted from the records, by Tehran day, without any party or price", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const c = await publish();
  const bidders: Actor[] = [];
  for (const [i, [price, quantity]] of [["1400", "60"], ["1300", "40"], ["1200", "40"]].entries()) {
    bidders.push(actor());
    const result = await submitOffer(bidders[i], offerBody(c.opportunityId, price, quantity), at(START + 60_000 + i));
    assert.equal((result.body as { status?: string }).status, "accepted", JSON.stringify(result.body));
  }
  await runCompetitionEnd(await lease(END_JOB, c.opportunityId), "w1", at(END));
  const [a, b] = (await query<{ allocation_id: string }>(
    "SELECT allocation_id FROM allocation WHERE opportunity_id = $1 ORDER BY created_at, rank_at_selection", [c.opportunityId])).map((r) => r.allocation_id);
  // The first winner is established; the second stays silent and a reserve is invited.
  await confirmAsWinner(bidders[0], c.opportunityId, a, END + HOUR);
  await lapseUnconfirmed(c.opportunityId, b, END + HOUR);
  const [stored] = await query<{ established: Date; released: Date }>(
    "SELECT (SELECT established_at FROM allocation WHERE allocation_id = $1) AS established, (SELECT released_at FROM allocation WHERE allocation_id = $2) AS released", [a, b]);
  const range = { from: tehranDay(START), to: tehranDay(stored.released.getTime()) };

  const report = await allocationReport(range, at(END + 30 * HOUR));
  assert.deepEqual([report.from, report.to, report.timeZone, report.filters, report.definition, report.smallGroups],
    [range.from, range.to, "Asia/Tehran", { mode: null }, "draft", { threshold: 5, status: "proposal" }]);
  // Every group here is made of one party: the group is named, its count reads "<5" and no other number is shown.
  assert.deepEqual(report.selected.map((s) => [s.status, s.reserveInvitation, s.count, s.quantity]),
    [["finalized", false, "<5", "hidden"], ["provisional", true, "<5", "hidden"], ["released", false, "<5", "hidden"]]);
  assert.deepEqual(report.released.map((r) => [r.reason, r.count, r.quantity]), [["response_deadline_expired", "<5", "hidden"]]);
  assert.deepEqual(report.established.map((e) => [e.currency, e.count, e.quantity, e.value]), [["IRR", "<5", "hidden", "hidden"]]);
  assert.deepEqual(report.reviewCases, []);
  assert.deepEqual([...new Set(report.days.map((d) => d.measure))].sort(), ["established", "released", "selected"]);
  assert.ok(report.days.every((d) => d.count === "<5"));
  assert.ok(report.days.some((d) => d.day === tehranDay(stored.established.getTime()) && d.measure === "established"));
  // The days of the range are whole Tehran days. The two winners are selected on the day of the end. The reserve is
  // selected when it is invited, which is when the silent winner's time runs out: on the day of that release, here
  // the next day. So that day holds one selection too, and the day before the end and the day after the release none.
  const selectionDay = tehranDay(END);
  const reserveDay = tehranDay(stored.released.getTime());
  const [reserve] = await query<{ created_at: Date }>("SELECT created_at FROM allocation WHERE opportunity_id = $1 AND is_reserve_invitation", [c.opportunityId]);
  assert.deepEqual([tehranDay(reserve.created_at.getTime()), reserveDay === selectionDay], [reserveDay, false]);
  const measures = async (day: string) => (await allocationReport({ from: day, to: day })).days.filter((d) => d.measure === "selected").length;
  assert.deepEqual(
    [await measures(selectionDay), await measures(tehranDay(END - 24 * HOUR)), await measures(reserveDay), await measures(tehranDay(stored.released.getTime() + 24 * HOUR))],
    [1, 0, 1, 0],
  );
  // Another mode, and the day before the range: nothing.
  assert.deepEqual((await allocationReport({ ...range, mode: "tender" })).selected, []);
  const dayBefore = tehranDay(START - 48 * HOUR);
  const empty = await allocationReport({ from: dayBefore, to: dayBefore });
  assert.deepEqual([empty.selected, empty.released, empty.established, empty.days], [[], [], [], []]);

  const records = await allocationRecords(range, false);
  // The two winners are selected at the same instant, so their order among themselves is by id and means nothing:
  // they are compared as a set. The reserve is selected later and comes last.
  const shown = records.rows.map((r) => JSON.stringify([r.status, r.reserveInvitation, Number(r.quantity), r.releaseReason]));
  assert.deepEqual(shown.slice(0, 2).sort(), [JSON.stringify(["finalized", false, 60, null]), JSON.stringify(["released", false, 40, "response_deadline_expired"])]);
  assert.equal(shown[2], JSON.stringify(["provisional", true, 40, null]));
  assert.deepEqual([(await allocationRecords({ ...range, status: "released" }, false)).rows.length, (await allocationRecords({ ...range, reserve: "true" }, false)).rows.length,
    (await allocationRecords({ ...range, limit: "2" }, false)).rows.length, (await allocationRecords({ ...range, limit: "2", offset: "2" }, false)).rows.length], [1, 1, 2, 1]);
  const exported = await allocationRecords(range, true) as { rows: unknown[]; complete?: boolean };
  assert.deepEqual([exported.rows.length, exported.complete], [3, true]);

  // Finance: counted from the stored debts and invoices, whatever the issuance switch is.
  const finance = await financeReport(range);
  const debts = await count("fee_debt");
  const invoices = await count("invoice");
  assert.ok(debts >= 2);
  assert.deepEqual([finance.currency, finance.paymentsConfirmed.count, finance.confirmationsWithdrawn.count, finance.definition], ["IRR", 0, 0, "draft"]);
  // Two liable parties: a small group. The state is named and no number of it is shown.
  assert.ok(finance.debts.length >= 1 && finance.debts.every((d) => ["outstanding", "overdue"].includes(d.state) && ["<5", "hidden"].includes(String(d.count)) && [null, "hidden"].includes(d.feeAmount) && d.withoutInvoice === "hidden"));
  assert.ok(finance.invoicesIssued.every((i) => ["<5", "hidden"].includes(String(i.count)) && i.feeAmount === "hidden"));
  assert.ok(invoices === 0 ? finance.invoicesOpen.count === 0 : ["<5", "hidden"].includes(String(finance.invoicesOpen.count)));
  assert.deepEqual([(await debtRecords(range, false)).rows.length, (await debtRecords({ ...range, liableSide: "organizer" }, true)).rows.length, (await invoiceRecords(range, false)).rows.length],
    [debts, 1, invoices]);

  // No party and no offer price in any answer.
  const everything = JSON.stringify([report, records, exported, finance, await debtRecords(range, true), await invoiceRecords(range, true)]);
  for (const hidden of [c.organizerPartyId, ...bidders.map((x) => x.partyId)]) assert.equal(everything.includes(hidden), false);
  assert.equal(/party|alias|unit_?price|offerId|offer_id/i.test(everything), false);
});

test("reports D-357: a group of five parties or more shows its exact numbers beside a small group, which reads \"<5\" for its count and \"hidden\" for its other numbers", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const c = await publish();
  // Six winners share the 100 on offer.
  for (const [i, [price, quantity]] of [["1500", "20"], ["1450", "20"], ["1400", "20"], ["1350", "20"], ["1300", "10"], ["1250", "10"]].entries()) {
    const result = await submitOffer(actor(), offerBody(c.opportunityId, price, quantity), at(START + 60_000 + i));
    assert.equal((result.body as { status?: string }).status, "accepted", JSON.stringify(result.body));
  }
  await runCompetitionEnd(await lease(END_JOB, c.opportunityId), "w1", at(END));
  assert.equal(await count("allocation"), 6);
  const range = { from: tehranDay(START), to: tehranDay(END + 48 * HOUR) };
  const before = await allocationReport(range);
  assert.deepEqual(before.selected.map((s) => [s.status, s.reserveInvitation, s.count, Number(s.quantity)]), [["provisional", false, 6, 100]]);
  assert.deepEqual(before.days.map((d) => [d.measure, d.count]), [["selected", 6]]);

  // One winner lapses: five are left in one group and one stands alone in another.
  const [{ allocation_id: last }] = await query<{ allocation_id: string }>(
    "SELECT allocation_id FROM allocation WHERE opportunity_id = $1 ORDER BY rank_at_selection DESC LIMIT 1", [c.opportunityId]);
  await lapseUnconfirmed(c.opportunityId, last, END + HOUR);
  const after = await allocationReport(range);
  assert.deepEqual(after.selected.map((s) => [s.status, s.count, s.quantity === "hidden" ? s.quantity : Number(s.quantity)]), [["provisional", 5, 90], ["released", "<5", "hidden"]]);
  assert.deepEqual(after.released.map((r) => [r.reason, r.count, r.quantity]), [["response_deadline_expired", "<5", "hidden"]]);
  // The day figure of the six selections stays: it is one group of six parties and names no status.
  assert.deepEqual(after.days.filter((d) => d.measure === "selected").map((d) => d.count), [6]);
  // A filter does not open a small group.
  assert.equal((await allocationRecords({ ...range, status: "released" }, false)).rows.length, 1);
});

test("reports D-357: the last moment of a Tehran day is inside that day and the first moment of the next day is outside; 366 days are answered and 367 refused", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  // Tehran is 3 h 30 min ahead of UTC all year. The first moment of the day after the one that holds END:
  const OFFSET = 3.5 * HOUR;
  const nextDay = (Math.floor((END + OFFSET) / (24 * HOUR)) + 1) * 24 * HOUR - OFFSET;
  const [dayOne, dayTwo] = [tehranDay(nextDay - 1), tehranDay(nextDay)];
  assert.notEqual(dayOne, dayTwo);
  // The two competitions have different quantity units: their quantities are never added together.
  for (const [selectedAt, unit] of [[nextDay - 1, "tonne"], [nextDay, "litre"]] as const) {
    const c = await publish({ quantity_unit: unit });
    const result = await submitOffer(actor(), offerBody(c.opportunityId, "1400", "60"), at(START + 60_000));
    assert.equal((result.body as { status?: string }).status, "accepted", JSON.stringify(result.body));
    await runCompetitionEnd(await lease(END_JOB, c.opportunityId), "w1", at(selectedAt));
  }
  assert.deepEqual((await query<{ t: Date }>("SELECT created_at AS t FROM allocation ORDER BY created_at")).map((r) => r.t.getTime()), [nextDay - 1, nextDay]);
  const selected = async (from: string, to: string) => (await allocationReport({ from, to })).days.filter((d) => d.measure === "selected").map((d) => d.day);
  assert.deepEqual([await selected(dayOne, dayOne), await selected(dayTwo, dayTwo), await selected(dayOne, dayTwo)], [[dayOne], [dayTwo], [dayOne, dayTwo]]);
  assert.deepEqual([(await allocationRecords({ from: dayOne, to: dayOne }, false)).rows.length, (await allocationRecords({ from: dayTwo, to: dayTwo }, false)).rows.length], [1, 1]);
  assert.deepEqual((await allocationReport({ from: dayOne, to: dayTwo })).selected.map((s) => s.quantityUnit).sort(), ["litre", "tonne"]);
  assert.deepEqual((await allocationRecords({ from: dayOne, to: dayTwo }, false)).rows.map((r) => r.quantityUnit), ["tonne", "litre"]);
  assert.equal(code(() => reportRange({ from: "0000-01-01", to: "0000-01-02" })), "REPORT_RANGE_REQUIRED");

  // The longest range: 366 days are answered, one day more is refused, by the figures and by the records.
  const plus = (days: number) => new Date(Date.parse(`${dayOne}T00:00:00Z`) + days * 24 * HOUR).toISOString().slice(0, 10);
  assert.equal(REPORT_MAX_DAYS, 366);
  assert.deepEqual(await selected(dayOne, plus(365)), [dayOne, dayTwo]);
  assert.equal((await financeReport({ from: dayOne, to: plus(365) })).to, plus(365));
  for (const work of [() => allocationReport({ from: dayOne, to: plus(366) }), () => financeReport({ from: dayOne, to: plus(366) }), () => allocationRecords({ from: dayOne, to: plus(366) }, false)]) {
    await assert.rejects(work, (e: DomainError) => e.code === "REPORT_RANGE_INVALID");
  }
});

test("reports D-357: an invoice with two confirmations is one payment; a withdrawal stops it counting only when no confirmation of it is left in force", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const c = await publish();
  for (const [i, [price, quantity]] of [["1500", "20"], ["1450", "20"], ["1400", "20"], ["1350", "20"], ["1300", "10"], ["1250", "10"]].entries()) {
    const result = await submitOffer(actor(), offerBody(c.opportunityId, price, quantity), at(START + 60_000 + i));
    assert.equal((result.body as { status?: string }).status, "accepted", JSON.stringify(result.body));
  }
  await runCompetitionEnd(await lease(END_JOB, c.opportunityId), "w1", at(END));
  await establishAll(c.opportunityId, END + HOUR);
  // Six winners, each liable for one invoice: a group large enough to show its numbers.
  const invoices = await query<{ invoice_id: string; fee: string }>(
    "SELECT invoice_id, fee_amount_irr::text AS fee FROM invoice WHERE liable_side = 'winning_participant' ORDER BY issued_at, invoice_id");
  assert.equal(invoices.length, 6);
  const total = invoices.reduce((sum, i) => sum + Number(i.fee), 0);
  // Each invoice gets two confirmations, on two different Tehran days.
  const [first, second] = [END + 2 * HOUR, END + 26 * HOUR];
  const [dayOne, dayTwo] = [tehranDay(first), tehranDay(second)];
  assert.notEqual(dayOne, dayTwo);
  for (const [i, invoice] of invoices.entries()) {
    for (const [n, ms] of [[1, first], [2, second]]) {
      await query("INSERT INTO invoice_settlement (payment_confirmation_id, invoice_id, confirmed_at, source) VALUES ($1, $2, $3, 'import')", [`pc-${i}-${n}`, invoice.invoice_id, new Date(ms).toISOString()]);
    }
  }
  const SIDE = { liableSide: "winning_participant" };
  const paid = async (from: string, to: string) => {
    const f = await financeReport({ from, to, ...SIDE });
    return [f.paymentsConfirmed.count, f.days.filter((d) => d.measure === "paymentsConfirmed").map((d) => [d.day, d.count]), f.confirmationsWithdrawn.count];
  };
  // One payment per invoice, on the day of its first confirmation: no fee appears in two periods.
  assert.deepEqual([await paid(dayOne, dayOne), await paid(dayTwo, dayTwo), await paid(dayOne, dayTwo)],
    [[6, [[dayOne, 6]], 0], [0, [], 0], [6, [[dayOne, 6]], 0]]);
  assert.equal(Number((await financeReport({ from: dayOne, to: dayTwo, ...SIDE })).paymentsConfirmed.feeAmount), total);

  const withdraw = (invoice: number, n: number) => query(
    `INSERT INTO volume_correction (correction_id, withdrawal_id, payment_confirmation_id, invoice_id, actor_id, withdrawn_at, confirmation_known, before_state)
     VALUES ($1, $2, $3, $4, 'operator-1', $5, TRUE, '{}'::jsonb)`, [randomUUID(), `w-${invoice}-${n}`, `pc-${invoice}-${n}`, invoices[invoice].invoice_id, new Date(second + HOUR).toISOString()]);
  // The first confirmation of five invoices is withdrawn: each still has one in force and moves to its day.
  for (const i of [0, 1, 2, 3, 4]) await withdraw(i, 1);
  assert.deepEqual([await paid(dayOne, dayOne), await paid(dayTwo, dayTwo), await paid(dayOne, dayTwo)],
    [["<5", [[dayOne, "<5"]], 0], [5, [[dayTwo, 5]], 5], [6, [[dayOne, "<5"], [dayTwo, 5]], 5]]);
  // The second confirmation of one of them is withdrawn too: that invoice is paid no more, and it is
  // still one withdrawn invoice among five, not a sixth.
  await withdraw(0, 2);
  const after = await financeReport({ from: dayOne, to: dayTwo, ...SIDE });
  assert.deepEqual([after.paymentsConfirmed.count, Number(after.paymentsConfirmed.feeAmount), after.confirmationsWithdrawn.count],
    [5, total - Number(invoices[0].fee), 5]);
});

test("reports D-357: one party with five records is still a small group; its count reads \"hidden\", never \"<5\"", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const one = actor();
  for (let i = 0; i < 5; i++) {
    const c = await publish();
    const result = await submitOffer(one, offerBody(c.opportunityId, "1400", "60"), at(START + 60_000));
    assert.equal((result.body as { status?: string }).status, "accepted", JSON.stringify(result.body));
    await runCompetitionEnd(await lease(END_JOB, c.opportunityId), "w1", at(END));
  }
  assert.equal(await count("allocation"), 5);
  const report = await allocationReport({ from: tehranDay(START), to: tehranDay(END + 24 * HOUR) });
  assert.deepEqual(report.selected.map((s) => [s.status, s.count, s.quantity]), [["provisional", "hidden", "hidden"]]);
  assert.deepEqual(report.days.map((d) => [d.measure, d.count]), [["selected", "hidden"]]);
});
