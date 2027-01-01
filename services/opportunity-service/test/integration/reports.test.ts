import assert from "node:assert/strict";
import { query } from "../../src/infra/db";
import { DomainError } from "../../src/infra/errors";
import { cancelByAdmin, onClosedNoWinner, onRemainderRequested, runActivation, runEnd } from "../../src/opportunity/lifecycle";
import { opportunityRecords, opportunityReport, REPORT_MAX_DAYS } from "../../src/opportunity/reports";
import { approveOpportunity } from "../../src/opportunity/review";
import { ACTIVATE_JOB, END_JOB } from "../../src/opportunity/store";
import { test } from "../harness";
import { actor, count, DEFAULT_CONFIG, envelope, forceEndNow, lease, pendingOpportunity, resetDb, setConfig, shiftSchedule, state } from "./helpers";

// Decision D-357 (Docs/proposals/report-reads.md). Synthetic data only. The report functions are
// called directly: their routes refuse every request while the permission names are only proposed.
const DAY = 86_400_000;
const tehran = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tehran" }).format(new Date(ms));
const code = (work: Promise<unknown>) => work.then(() => "ok", (e: DomainError) => e.code);

test("reports D-357: competitions started with their offered quantity, closures without a winner and cancellations are counted from the history; a refused activation is no change of state; no organizer or title is answered", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const range = { from: tehran(Date.now() - DAY), to: tehran(Date.now() + DAY) };
  const publishOne = async (extra: Record<string, unknown> = {}) => {
    const id = await pendingOpportunity(actor(), extra);
    await approveOpportunity(id, "approver-1", null);
    return id;
  };
  // Seven organizers start one competition each: five offer 100 and two offer 50.
  const started: string[] = [];
  for (let i = 0; i < 7; i++) {
    const id = await publishOne(i < 5 ? {} : { quantityCap: "50" });
    await shiftSchedule(id, -1000, 3_600_000);
    await runActivation(await lease(ACTIVATE_JOB, id), "w1");
    assert.equal(await state(id), "Active");
    started.push(id);
  }
  // Five of them end without a winner.
  for (const id of started.slice(0, 5)) {
    await forceEndNow(id);
    await runEnd(await lease(END_JOB, id), "w1");
    await onClosedNoWinner(envelope("competition.closed_no_winner", { opportunity_id: id, reason: "minimum_total_not_met" }));
  }
  // An eighth is activated too late: the activation is refused and recorded without a change of state. It is then cancelled.
  const late = await publishOne();
  await shiftSchedule(late, -3_600_000, -1000);
  await runActivation(await lease(ACTIVATE_JOB, late), "w1");
  assert.equal(await state(late), "Published");
  assert.ok((await query("SELECT 1 FROM opportunity_state_history WHERE opportunity_id = $1 AND from_state = to_state", [late])).length >= 1);
  await cancelByAdmin(late, "operator-1", "not activated before its end", null);

  const report = await opportunityReport(range);
  assert.deepEqual([report.definition, report.smallGroups, report.timeZone], ["draft", { threshold: 5, status: "proposal" }, "Asia/Tehran"]);
  assert.equal(report.stateChanges.some((c) => c.fromState === c.toState), false);
  const to = (name: string) => report.stateChanges.filter((c) => c.toState === name).map((c) => c.count);
  assert.deepEqual([to("Pending approval"), to("Published"), to("Active"), to("Closed, no winner"), to("Cancelled")], [[8], [8], [7], [5], ["<5"]]);
  assert.deepEqual(report.started.map((s) => [s.mode, s.quantityUnit, s.currency, s.count, Number(s.offeredQuantity)]), [["auction", "kg", "IRR", 7, 600]]);
  assert.deepEqual(report.closedWithoutWinner.map((c) => [c.reason, c.count]), [["minimum_total_not_met", 5]]);
  assert.deepEqual(report.cancelled.map((c) => c.count), ["<5"]);
  const perDay = (name: string) => report.days.filter((d) => d.toState === name).reduce((n, d) => n + Number(d.count), 0);
  assert.deepEqual([perDay("Published"), perDay("Active")], [8, 7]);
  // A filter keeps the rule of small groups and changes nothing else.
  assert.deepEqual((await opportunityReport({ ...range, mode: "tender" })).stateChanges, []);

  const records = await opportunityRecords(range, false);
  const exported = await opportunityRecords(range, true) as { rows: unknown[]; complete?: boolean };
  assert.deepEqual([records.rows.length, exported.rows.length, exported.complete, (await opportunityRecords({ ...range, state: "Cancelled" }, false)).rows.length,
    (await opportunityRecords({ ...range, limit: "3", offset: "6" }, false)).rows.length], [8, 8, true, 1, 2]);
  const hidden = await query<{ organizer_party_id: string; created_by_account_id: string; title: string | null }>("SELECT organizer_party_id, created_by_account_id, title FROM opportunity");
  const everything = JSON.stringify([report, records, exported]);
  assert.equal(hidden.some((h) => [h.organizer_party_id, h.created_by_account_id, ...(h.title ? [h.title] : [])].some((value) => everything.includes(value))), false);

  // The range: both days, forward, at most 366 days, and a day the database can hold.
  assert.equal(REPORT_MAX_DAYS, 366);
  assert.deepEqual([
    await code(opportunityReport({ from: "2026-01-01", to: "2027-01-01" })), await code(opportunityReport({ from: "2026-01-01", to: "2027-01-02" })),
    await code(opportunityRecords({ from: "2026-01-01", to: "2027-01-02" }, false)), await code(opportunityReport({ from: "2026-03-01" })),
    await code(opportunityReport({ from: "2026-03-02", to: "2026-03-01" })), await code(opportunityReport({ from: "0000-01-01", to: "0000-01-02" })),
    await code(opportunityRecords({ ...range, state: "Unknown" }, false)), await code(opportunityRecords({ ...range, limit: "0" }, false)), await code(opportunityReport({ ...range, categoryId: "x" })),
  ], ["ok", "REPORT_RANGE_INVALID", "REPORT_RANGE_INVALID", "REPORT_RANGE_REQUIRED", "REPORT_RANGE_INVALID", "REPORT_RANGE_REQUIRED", "REPORT_FILTER_INVALID", "REPORT_FILTER_INVALID", "REPORT_FILTER_INVALID"]);
});

test("reports D-357: remainder opportunities are shown apart in the changes of state and are left out of the daily figures", async () => {
  await resetDb();
  await setConfig({ ...DEFAULT_CONFIG, "remainder.start_delay_minutes": 60 });
  const range = { from: tehran(Date.now() - DAY), to: tehran(Date.now() + DAY) };
  // Five organizers start a competition; each gets a remainder opportunity, published directly.
  for (let i = 0; i < 5; i++) {
    const id = await pendingOpportunity(actor(), { automaticExtensionEnabled: true });
    await approveOpportunity(id, "approver-1", null);
    await shiftSchedule(id, -1000, 3_600_000);
    await runActivation(await lease(ACTIVATE_JOB, id), "w1");
    await onRemainderRequested(envelope("competition.remainder_requested", { opportunity_id: id, remaining_quantity: "40" }));
  }
  assert.equal(await count("opportunity WHERE is_remainder"), 5);
  const report = await opportunityReport(range);
  assert.deepEqual(report.stateChanges.filter((c) => c.toState === "Published").map((c) => [c.remainder, c.count]), [[false, 5], [true, 5]]);
  assert.equal(report.days.filter((d) => d.toState === "Published").reduce((n, d) => n + Number(d.count), 0), 5);
});
