import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { query } from "../../src/infra/db";
import { DomainError } from "../../src/infra/errors";
import { createDraft, submitDraft, updateDraft } from "../../src/opportunity/drafts";
import {
  cancelByAdmin, cancelByOrganizer, onAllocationStarted, onClosedAllocated, onClosedNoWinner, onRemainderRequested,
  runActivation, runEnd,
} from "../../src/opportunity/lifecycle";
import { adminDetail, getOpportunity, listMarketplace, listMine } from "../../src/opportunity/queries";
import { approveOpportunity, rejectOpportunity } from "../../src/opportunity/review";
import { ACTIVATE_JOB, END_JOB } from "../../src/opportunity/store";
import { test } from "../harness";
import {
  actor, count, DEFAULT_CONFIG, draftInput, envelope, events, forceEndNow, inHours, lease, pendingOpportunity, resetDb,
  setConfig, shiftSchedule, state,
} from "./helpers";

const code = (p: Promise<unknown>) => p.then(() => "ok", (e: DomainError) => e.code ?? String(e));
const fresh = async (config: Record<string, unknown> = {}) => {
  await resetDb();
  await setConfig({ ...DEFAULT_CONFIG, ...config });
};
async function published(organizer = actor(), extra: Record<string, unknown> = {}) {
  const id = await pendingOpportunity(organizer, extra);
  await approveOpportunity(id, "approver-1", null);
  return id;
}
async function active(organizer = actor(), extra: Record<string, unknown> = {}) {
  const id = await published(organizer, extra);
  await shiftSchedule(id, -1000, 3_600_000);
  await runActivation(await lease(ACTIVATE_JOB, id), "w1");
  return id;
}

test("draft: create, edit with optimistic concurrency, stale version refused", async () => {
  await fresh();
  const organizer = actor();
  const draft = await createDraft(organizer, { transactionCurrency: "irr", quantityCap: "100.50" });
  assert.deepEqual([draft.state, draft.transactionCurrency, draft.quantityCap, draft.rowVersion], ["Draft", "IRR", "100.5", "1"]);
  const edited = await updateDraft(organizer, draft.opportunityId, "1", { title: "SN-500", basePrice: "1250.75" });
  assert.deepEqual([edited.title, edited.basePrice, edited.rowVersion], ["SN-500", "1250.75", "2"]);
  assert.equal(await code(updateDraft(organizer, draft.opportunityId, "1", { title: "stale" })), "VERSION_CONFLICT");
  assert.equal((await getOpportunity(draft.opportunityId, organizer.partyId)).title, "SN-500");
  assert.equal(await code(updateDraft(actor(), draft.opportunityId, "2", { title: "x" })), "NOT_FOUND");
  assert.equal(await code(createDraft(organizer, { transactionCurrency: "EUR", quantityCap: "1" })), "CURRENCY_NOT_ALLOWED");
  assert.equal(await code(createDraft(organizer, { transactionCurrency: "IRR", quantityCap: "1e3" })), "VALIDATION_FAILED");
  assert.equal(await code(createDraft(organizer, { transactionCurrency: "IRR", quantityCap: "1", productGrade: "x" })), "VALIDATION_FAILED");
});

test("submit: incomplete drafts list their problems; lead time D-022 / D-052 at the exact boundary", async () => {
  await fresh();
  const organizer = actor();
  const partial = await createDraft(organizer, { transactionCurrency: "IRR", quantityCap: "100" });
  const failure = await submitDraft(organizer, partial.opportunityId, partial.rowVersion).catch((e: DomainError) => e);
  assert.equal((failure as DomainError).code, "DRAFT_INCOMPLETE");
  assert.ok(((failure as DomainError).details!.problems as unknown[]).length >= 8);

  const soon = await createDraft(organizer, draftInput({ startTime: inHours(3.99), endTime: inHours(6) }));
  assert.equal(await code(submitDraft(organizer, soon.opportunityId, soon.rowVersion)), "START_TOO_SOON");
  assert.equal(await state(soon.opportunityId), "Draft");
  const ok = await createDraft(organizer, draftInput({ startTime: inHours(4.01), endTime: inHours(6) }));
  const submitted = await submitDraft(organizer, ok.opportunityId, ok.rowVersion);
  assert.equal(submitted.state, "Pending approval");
  assert.ok(submitted.submittedAt);
  assert.equal(await code(updateDraft(organizer, ok.opportunityId, submitted.rowVersion, { title: "x" })), "NOT_EDITABLE");

  // The lead time is configuration: with 1 hour the same start is accepted.
  await setConfig({ "publishing.min_start_lead_hours": 1 });
  assert.equal((await submitDraft(organizer, soon.opportunityId, soon.rowVersion)).state, "Pending approval");
});

test("submit: without published configuration the command fails closed", async () => {
  await resetDb();
  await setConfig({ "publishing.currency_allowlist": ["IRR"] });
  const organizer = actor();
  const draft = await createDraft(organizer, draftInput());
  assert.equal(await code(submitDraft(organizer, draft.opportunityId, draft.rowVersion)), "CONFIGURATION_UNAVAILABLE");
  assert.equal(await state(draft.opportunityId), "Draft");
});

test("approval: configured approver count, no self-approval (D-018), publication event and activation job", async () => {
  await fresh({ "publishing.required_approver_count": 2 });
  const organizer = actor();
  const id = await pendingOpportunity(organizer);
  assert.equal(await code(approveOpportunity(id, organizer.accountId, null)), "SELF_APPROVAL_FORBIDDEN");
  assert.equal(await code(approveOpportunity(id, organizer.partyId, null)), "SELF_APPROVAL_FORBIDDEN");
  assert.deepEqual(await approveOpportunity(id, "approver-1", null), { state: "Pending approval", approvals: 1, requiredApprovals: 2 });
  assert.equal(await code(approveOpportunity(id, "approver-1", null)), "ALREADY_DECIDED");
  assert.equal((await approveOpportunity(id, "approver-2", null)).state, "Published");
  const [event] = await events("opportunity.published", id);
  assert.deepEqual(
    [event.organizer_party_id, event.base_price, event.price_weight, event.rule_version, event.is_remainder],
    [organizer.partyId, "1000", "70", "rules-1", false],
  );
  assert.equal(await count("scheduled_job WHERE job_type = $1 AND aggregate_id = $2 AND status = 'pending'", [ACTIVATE_JOB, id]), 1);
  assert.equal(await code(approveOpportunity(id, "approver-3", null)), "NOT_PENDING_APPROVAL");
});

test("approval D-022: a start that is past or inside the lead window blocks publication", async () => {
  await fresh();
  const id = await pendingOpportunity(actor());
  await shiftSchedule(id, -1000, 3_600_000);
  assert.equal(await code(approveOpportunity(id, "approver-1", null)), "START_TIME_NO_LONGER_VALID");
  await shiftSchedule(id, 2 * 3_600_000, 3 * 3_600_000); // future, but under 4 h from submission
  assert.equal(await code(approveOpportunity(id, "approver-1", null)), "START_TIME_NO_LONGER_VALID");
  assert.equal(await state(id), "Pending approval");
  assert.equal(await count("opportunity_approval"), 0);
});

test("daily publication limit D-020 / D-051 holds under concurrent approvals; remainders are not counted", async () => {
  await fresh({ "publishing.daily_limit": 3 });
  const organizer = actor();
  const other = actor();
  const ids: string[] = [];
  for (let i = 0; i < 8; i++) ids.push(await pendingOpportunity(organizer));
  const otherId = await pendingOpportunity(other);
  const results = await Promise.all(ids.map((id, i) => code(approveOpportunity(id, `approver-${i}`, null))));
  assert.equal(results.filter((r) => r === "ok").length, 3);
  assert.equal(results.filter((r) => r === "DAILY_PUBLICATION_LIMIT_REACHED").length, 5);
  assert.equal(await count("opportunity WHERE organizer_party_id = $1 AND state = 'Published'", [organizer.partyId]), 3);
  assert.equal(await count("opportunity WHERE organizer_party_id = $1 AND state = 'Pending approval'", [organizer.partyId]), 5);
  // A refused approval leaves no approval row and no event behind.
  assert.equal(await count("opportunity_approval"), 3);
  assert.equal((await events("opportunity.published")).length, 3);
  const counter = await query<{ published_count: number }>("SELECT published_count FROM organizer_publication_day WHERE organizer_party_id = $1", [organizer.partyId]);
  assert.equal(counter[0].published_count, 3);
  // The limit is per organizer.
  assert.equal(await code(approveOpportunity(otherId, "approver-x", null)), "ok");
  // Raising the configured limit takes effect without a code change.
  await setConfig({ "publishing.daily_limit": 4 });
  const pendingIds = ids.filter((_, i) => results[i] !== "ok");
  assert.equal(await code(approveOpportunity(pendingIds[0], "approver-y", null)), "ok");
  assert.equal(await code(approveOpportunity(pendingIds[1], "approver-y", null)), "DAILY_PUBLICATION_LIMIT_REACHED");
});

test("rejection: reason recorded, back to Draft, shown to the organizer, resubmission allowed (D-019, D-020)", async () => {
  await fresh();
  const organizer = actor();
  const id = await pendingOpportunity(organizer);
  await assert.rejects(rejectOpportunity(id, "approver-1", "   ", null));
  assert.equal((await rejectOpportunity(id, "approver-1", "Base price is not on the product sheet", null)).state, "Draft");
  const view = (await getOpportunity(id, organizer.partyId)) as { lastRejection: { reason: string }; rowVersion: string };
  assert.equal(view.lastRejection.reason, "Base price is not on the product sheet");
  for (let round = 0; round < 3; round++) {
    const current = (await getOpportunity(id, organizer.partyId)) as { rowVersion: string };
    await submitDraft(organizer, id, current.rowVersion);
    await rejectOpportunity(id, "approver-1", `round ${round}`, null);
  }
  assert.equal(await state(id), "Draft");
  assert.equal(await count("opportunity_approval WHERE decision = 'rejected'"), 4);
});

test("activation: parameters lock and the configuration version binds at Active (D-069)", async () => {
  await fresh();
  const id = await published();
  const early = await lease(ACTIVATE_JOB, id);
  await assert.rejects(runActivation(early, "w1"), /before the scheduled start/);
  assert.equal(await state(id), "Published");
  await shiftSchedule(id, -1000, 3_600_000);
  await setConfig({ "competition.rule_version": "rules-2" });
  await runActivation(early, "w1");
  const row = (await query<{ state: string; rule_version: string; bound_config_version_id: string; published_parameters: Record<string, unknown>; parameters_locked_at: Date }>(
    "SELECT state, rule_version, bound_config_version_id, published_parameters, parameters_locked_at FROM opportunity WHERE opportunity_id = $1", [id],
  ))[0];
  const version = await query<{ config_version_id: string }>("SELECT config_version_id FROM config_local_read_model WHERE setting_key = 'competition.rule_version'");
  assert.deepEqual([row.state, row.rule_version, row.bound_config_version_id], ["Active", "rules-2", version[0].config_version_id]);
  assert.equal(row.published_parameters.base_price, "1000");
  assert.ok(row.parameters_locked_at);
  assert.equal((await events("opportunity.activated", id))[0].rule_version, "rules-2");

  // A later configuration version does not touch the Active opportunity.
  await setConfig({ "competition.rule_version": "rules-3" });
  for (const change of ["base_price = 2000", "end_time = end_time + interval '1 hour'", "price_weight = 60, quantity_weight = 40", "rule_version = 'rules-3'", "published_parameters = '{}'"]) {
    await assert.rejects(query(`UPDATE opportunity SET ${change} WHERE opportunity_id = $1`, [id]), /locked at Active/);
  }
  await assert.rejects(query("UPDATE opportunity SET transaction_currency = 'USD' WHERE opportunity_id = $1", [id]), /D-016/);
  await assert.rejects(query("DELETE FROM opportunity WHERE opportunity_id = $1", [id]), /never deleted/);
  await assert.rejects(query("UPDATE opportunity SET state = 'Draft' WHERE opportunity_id = $1", [id]), /not allowed/);
  await assert.rejects(query("UPDATE opportunity SET state = 'Closed, allocated' WHERE opportunity_id = $1", [id]), /not allowed/);
});

test("lifecycle: Active → Ended → Allocating → Closed, allocated, driven by the end job and competition events", async () => {
  await fresh();
  const id = await active();
  await assert.rejects(runEnd(await lease(END_JOB, id), "w1"), /before the scheduled end/);
  await forceEndNow(id);
  // The competition outcome may arrive before this service's own end job: the end is applied first.
  await onAllocationStarted(envelope("competition.allocation_started", { opportunity_id: id }));
  assert.equal(await state(id), "Allocating");
  await onAllocationStarted(envelope("competition.allocation_started", { opportunity_id: id })); // redelivery
  await onClosedAllocated(envelope("competition.closed_allocated", { opportunity_id: id }));
  await onClosedAllocated(envelope("competition.closed_allocated", { opportunity_id: id }));
  assert.equal(await state(id), "Closed, allocated");
  const history = await query<{ from_state: string | null; to_state: string }>("SELECT from_state, to_state FROM opportunity_state_history WHERE opportunity_id = $1 ORDER BY occurred_at, history_id", [id]);
  assert.deepEqual(history.map((h) => h.to_state), ["Draft", "Pending approval", "Published", "Active", "Ended", "Allocating", "Closed, allocated"]);
  await assert.rejects(query("UPDATE opportunity_state_history SET reason = 'x'"), /append-only/);
});

test("lifecycle: no winner closes with a recorded reason; end job alone moves Active to Ended", async () => {
  await fresh();
  const id = await active();
  await forceEndNow(id);
  await runEnd(await lease(END_JOB, id), "w1");
  assert.equal(await state(id), "Ended");
  await onClosedNoWinner(envelope("competition.closed_no_winner", { opportunity_id: id, reason: "minimum_total_not_met" }));
  const row = await query<{ state: string; closure_reason: string }>("SELECT state, closure_reason FROM opportunity WHERE opportunity_id = $1", [id]);
  assert.deepEqual([row[0].state, row[0].closure_reason], ["Closed, no winner", "minimum_total_not_met"]);
});

test("cancellation D-024: draft is free; after publication reason, penalty and self-cancel count are recorded", async () => {
  await fresh();
  const organizer = actor();
  const draft = await createDraft(organizer, draftInput());
  assert.equal((await cancelByOrganizer(organizer, draft.opportunityId, undefined)).state, "Cancelled");
  const draftCancel = await query<{ counts_toward_self_cancel: boolean; penalty_points: string | null }>("SELECT counts_toward_self_cancel, penalty_points::text FROM opportunity_cancellation WHERE opportunity_id = $1", [draft.opportunityId]);
  assert.deepEqual([draftCancel[0].counts_toward_self_cancel, draftCancel[0].penalty_points], [false, null]);
  assert.equal((await events("opportunity.cancelled", draft.opportunityId)).length, 0);

  const pending = await pendingOpportunity(organizer);
  assert.equal(await code(cancelByOrganizer(organizer, pending, "changed my mind")), "NOT_CANCELLABLE");

  const id = await active(organizer);
  assert.equal(await code(cancelByOrganizer(organizer, id, "")), "REASON_REQUIRED");
  assert.equal(await code(cancelByOrganizer(actor(), id, "not mine")), "NOT_FOUND");
  await setConfig({ "cancellation.self_cancel_penalty_points": -2 });
  assert.equal((await cancelByOrganizer(organizer, id, "Supply is no longer available")).state, "Cancelled");
  const [event] = await events("opportunity.cancelled", id);
  assert.deepEqual(
    [event.cancelled_by, event.previous_state, event.counts_toward_self_cancel, event.penalty_points, event.reason],
    ["organizer", "Active", true, -2, "Supply is no longer available"],
  );
  const stored = await query<{ penalty_points: string; config_version_id: string | null }>("SELECT penalty_points::text, config_version_id FROM opportunity_cancellation WHERE opportunity_id = $1", [id]);
  assert.equal(stored[0].penalty_points, "-2");
  assert.ok(stored[0].config_version_id);
  assert.equal(await code(cancelByOrganizer(organizer, id, "again")), "NOT_CANCELLABLE");
  assert.equal(await count("scheduled_job WHERE aggregate_id = $1 AND status = 'pending'", [id]), 0);
  assert.equal(await count("opportunity WHERE opportunity_id = $1", [id]), 1); // never deleted
});

test("cancellation: without the published penalty the organizer cancel fails closed", async () => {
  await fresh();
  const organizer = actor();
  const id = await published(organizer);
  await query("DELETE FROM config_local_read_model WHERE setting_key = 'cancellation.self_cancel_penalty_points'");
  assert.equal(await code(cancelByOrganizer(organizer, id, "reason given")), "CONFIGURATION_UNAVAILABLE");
  assert.equal(await state(id), "Published");
});

test("administrative cancellation D-075 does not count toward the organizer's self-cancel total", async () => {
  await fresh();
  const id = await published();
  assert.deepEqual(await cancelByAdmin(id, "operator-7", "Regulatory hold on the product", null), { opportunityId: id, state: "Cancelled" });
  const [event] = await events("opportunity.cancelled", id);
  assert.deepEqual([event.cancelled_by, event.counts_toward_self_cancel, event.penalty_points], ["admin", false, null]);
  const detail = await adminDetail(id);
  assert.deepEqual([detail.cancellation!.by, detail.cancellation!.countsTowardSelfCancel], ["admin:operator-7", false]);
  assert.equal(await code(cancelByAdmin(id, "operator-7", "again", null)), "NOT_CANCELLABLE");
});

test("Automatic Extension remainder: published directly, once per parent, no chain, no quota (D-009, D-010)", async () => {
  await fresh({ "publishing.daily_limit": 1, "remainder.start_delay_minutes": 30 });
  const organizer = actor();
  const parent = await active(organizer, { automaticExtensionEnabled: true });
  const request = envelope("competition.remainder_requested", { opportunity_id: parent, remaining_quantity: "40" });
  await onRemainderRequested(request);
  await onRemainderRequested(envelope("competition.remainder_requested", { opportunity_id: parent, remaining_quantity: "40" }));
  const children = await query<{ opportunity_id: string; state: string; qcap: string; is_remainder: boolean; automatic_extension_enabled: boolean; base_price: string; start_time: Date; end_time: Date }>(
    "SELECT opportunity_id, state, qcap::text, is_remainder, automatic_extension_enabled, base_price::text, start_time, end_time FROM opportunity WHERE parent_opportunity_id = $1", [parent],
  );
  assert.equal(children.length, 1);
  const child = children[0];
  assert.deepEqual([child.state, child.qcap, child.is_remainder, child.automatic_extension_enabled, child.base_price], ["Published", "40", true, false, "1000"]);
  const [event] = await events("opportunity.published", child.opportunity_id);
  assert.deepEqual([event.is_remainder, event.parent_opportunity_id, event.qcap], [true, parent, "40"]);
  const history = await query<{ reason: string }>("SELECT reason FROM opportunity_state_history WHERE opportunity_id = $1", [child.opportunity_id]);
  assert.match(history[0].reason, /human approval skipped under D-010/);
  // The organizer's daily quota (1, already used by the parent) was not consumed or checked.
  const counter = await query<{ published_count: number }>("SELECT published_count FROM organizer_publication_day WHERE organizer_party_id = $1", [organizer.partyId]);
  assert.equal(counter[0].published_count, 1);
  // A remainder never produces another remainder.
  await onRemainderRequested(envelope("competition.remainder_requested", { opportunity_id: child.opportunity_id, remaining_quantity: "10" }));
  assert.equal(await count("opportunity WHERE parent_opportunity_id = $1", [child.opportunity_id]), 0);
  await assert.rejects(query("UPDATE opportunity SET automatic_extension_enabled = TRUE WHERE opportunity_id = $1", [child.opportunity_id]), /opportunity_remainder_no_chain/);
});

test("remainder: not published when the option is off, the schedule is unconfigured or a minimum cannot hold", async () => {
  await fresh();
  const off = await active(actor(), { automaticExtensionEnabled: false });
  await onRemainderRequested(envelope("competition.remainder_requested", { opportunity_id: off, remaining_quantity: "40" }));
  const noSchedule = await active(actor(), { automaticExtensionEnabled: true });
  await onRemainderRequested(envelope("competition.remainder_requested", { opportunity_id: noSchedule, remaining_quantity: "40" }));
  await setConfig({ "remainder.start_delay_minutes": 30 });
  const tooSmall = await active(actor(), { automaticExtensionEnabled: true, minimumQuantity: "50" });
  await onRemainderRequested(envelope("competition.remainder_requested", { opportunity_id: tooSmall, remaining_quantity: "40" }));
  assert.equal(await count("opportunity WHERE is_remainder"), 0);
  const notes = await query<{ reason: string }>("SELECT reason FROM opportunity_state_history WHERE reason LIKE 'remainder_not_published%' ORDER BY occurred_at");
  assert.deepEqual(notes.map((n) => n.reason.split(":")[1]), ["schedule_configuration_unavailable", "inherited_minimum_exceeds_remaining_quantity"]);
});

test("marketplace: only published and active opportunities; filters, sort and cursor pagination", async () => {
  await fresh({ "publishing.daily_limit": 50 });
  const organizer = actor();
  const viewer = randomUUID();
  await createDraft(organizer, draftInput({ title: "hidden draft" }));
  await pendingOpportunity(organizer, { title: "hidden pending" });
  const ids: string[] = [];
  for (let i = 0; i < 7; i++) {
    ids.push(await published(organizer, {
      title: `Lot ${i}`, mode: i % 2 ? "tender" : "auction", transactionCurrency: i === 6 ? "USD" : "IRR",
      startTime: inHours(5 + i), endTime: inHours(20 - i),
    }));
  }
  const all: string[] = [];
  let cursor: string | null = null;
  do {
    const page: { items: Array<{ opportunityId: string }>; nextCursor: string | null } = await listMarketplace(viewer, { limit: 3, cursor });
    all.push(...page.items.map((i) => i.opportunityId));
    cursor = page.nextCursor;
  } while (cursor);
  assert.deepEqual([...all].sort(), [...ids].sort());
  assert.equal(new Set(all).size, 7);
  assert.equal((await listMarketplace(viewer, { mode: "tender" })).items.length, 3);
  assert.equal((await listMarketplace(viewer, { currency: "usd" })).items.length, 1);
  assert.deepEqual((await listMarketplace(viewer, { q: "lot 4" })).items.map((i) => i.title), ["Lot 4"]);
  assert.deepEqual((await listMarketplace(viewer, { sort: "ending_soon", limit: 2 })).items.map((i) => i.title), ["Lot 6", "Lot 5"]);
  assert.deepEqual((await listMarketplace(viewer, { sort: "starting_soon", limit: 2 })).items.map((i) => i.title), ["Lot 0", "Lot 1"]);
  assert.equal(await code(listMarketplace(viewer, { state: "Draft" })), "VALIDATION_FAILED");
  assert.equal(JSON.stringify(await listMarketplace(viewer, {})).includes(organizer.partyId), false);

  const draftId = (await listMine(organizer.partyId, { state: "Draft" })).items[0].opportunityId;
  assert.equal(await code(getOpportunity(draftId, viewer)), "NOT_FOUND");
  assert.equal((await listMine(organizer.partyId, {})).items.length, 9);
  assert.equal((await listMine(viewer, {})).items.length, 0);
});
