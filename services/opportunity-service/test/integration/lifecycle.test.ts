import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { query } from "../../src/infra/db";
import { DomainError } from "../../src/infra/errors";
import { createDraft, submitDraft, updateDraft } from "../../src/opportunity/drafts";
import {
  ACTIVATION_REFUSED_END_PASSED, ACTIVATION_REFUSED_NO_FEE_CONDITIONS, cancelByAdmin, cancelByOrganizer, onAllocationStarted, onClosedAllocated, onClosedNoWinner, onRemainderRequested,
  REMAINDER_JOB, runActivation, runEnd, runRemainder,
} from "../../src/opportunity/lifecycle";
import { adminDetail, adminList, getOpportunity, listMarketplace, listMine } from "../../src/opportunity/queries";
import { approveOpportunity, rejectOpportunity } from "../../src/opportunity/review";
import { ACTIVATE_JOB, END_JOB } from "../../src/opportunity/store";
import { test } from "../harness";
import {
  actor, count, DEFAULT_CONFIG, draftInput, envelope, events, forceEndNow, inHours, lease, pendingOpportunity, resetDb,
  setConfig, shiftSchedule, state, TEST_ZONE,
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
    [organizer.partyId, "1000", "70", "competition-v1", false],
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

test("rejection: the reason reaches the organizer only, also after a later publication (D-019)", async () => {
  await fresh();
  const organizer = actor();
  const reason = "Synthetic refusal reason for the organizer only";
  const id = await pendingOpportunity(organizer);
  await rejectOpportunity(id, "approver-1", reason, null);
  const others = [actor().partyId, null];
  for (const viewer of others) assert.equal(await code(getOpportunity(id, viewer)), "NOT_FOUND");

  const draft = (await getOpportunity(id, organizer.partyId)) as { rowVersion: string };
  await submitDraft(organizer, id, draft.rowVersion);
  await approveOpportunity(id, "approver-1", null);
  assert.equal(await state(id), "Published");
  for (const viewer of others) {
    const view = await getOpportunity(id, viewer);
    assert.equal("lastRejection" in view || "history" in view, false);
    const listed = await listMarketplace(viewer, {});
    assert.equal(listed.items.length, 1);
    assert.equal(JSON.stringify([view, listed]).includes(reason), false);
  }
  const own = (await getOpportunity(id, organizer.partyId)) as { lastRejection: { reason: string } };
  assert.equal(own.lastRejection.reason, reason);
});

test("activation: parameters lock and the configuration version binds at Active (D-069)", async () => {
  await fresh();
  const id = await published();
  const early = await lease(ACTIVATE_JOB, id);
  await assert.rejects(runActivation(early, "w1"), /before the scheduled start/);
  assert.equal(await state(id), "Published");
  await shiftSchedule(id, -1000, 3_600_000);
  await setConfig({ "competition.rule_version": "competition-v2" });
  await runActivation(early, "w1");
  const row = (await query<{ state: string; rule_version: string; bound_config_version_id: string; published_parameters: Record<string, unknown>; parameters_locked_at: Date }>(
    "SELECT state, rule_version, bound_config_version_id, published_parameters, parameters_locked_at FROM opportunity WHERE opportunity_id = $1", [id],
  ))[0];
  const version = await query<{ config_version_id: string }>("SELECT config_version_id FROM config_local_read_model WHERE setting_key = 'competition.rule_version'");
  assert.deepEqual([row.state, row.rule_version, row.bound_config_version_id], ["Active", "competition-v2", version[0].config_version_id]);
  assert.equal(row.published_parameters.base_price, "1000");
  assert.ok(row.parameters_locked_at);
  assert.equal((await events("opportunity.activated", id))[0].rule_version, "competition-v2");

  // A later configuration version does not touch the Active opportunity.
  await setConfig({ "competition.rule_version": "competition-v1" });
  for (const change of ["base_price = 2000", "end_time = end_time + interval '1 hour'", "price_weight = 60, quantity_weight = 40", "rule_version = 'competition-v1'", "published_parameters = '{}'"]) {
    await assert.rejects(query(`UPDATE opportunity SET ${change} WHERE opportunity_id = $1`, [id]), /locked at Active/);
  }
  await assert.rejects(query("UPDATE opportunity SET transaction_currency = 'USD' WHERE opportunity_id = $1", [id]), /D-016/);
  await assert.rejects(query("DELETE FROM opportunity WHERE opportunity_id = $1", [id]), /never deleted/);
  await assert.rejects(query("UPDATE opportunity SET state = 'Draft' WHERE opportunity_id = $1", [id]), /not allowed/);
  await assert.rejects(query("UPDATE opportunity SET state = 'Closed, allocated' WHERE opportunity_id = $1", [id]), /not allowed/);
});

test("activation TD-014: an activation that runs at or after the end time does not happen; the opportunity stays Published and can be cancelled", async () => {
  await fresh();
  const id = await published();
  // The job comes late: start and end have both passed.
  await shiftSchedule(id, -3_600_000, -1000);
  const job = await lease(ACTIVATE_JOB, id);
  await runActivation(job, "w1");
  assert.equal(await state(id), "Published");
  assert.equal((await events("opportunity.activated", id)).length, 0);
  assert.equal(await count("opportunity_state_history WHERE opportunity_id = $1 AND reason = $2", [id, ACTIVATION_REFUSED_END_PASSED]), 1);
  assert.equal(await count("scheduled_job WHERE job_id = $1 AND status IN ('pending', 'leased')", [job.jobId]), 0);
  assert.equal(await count("opportunity WHERE opportunity_id = $1 AND parameters_locked_at IS NULL", [id]), 1);

  // The supervision reads mark it as needing an operator, and only it: a published opportunity still to start is not marked.
  const waiting = await published();
  const attention = async () => (await adminList({ attention: "unactivated_past_end" })).items.map((o) => o.opportunityId);
  const marks = async () => Object.fromEntries((await adminList({})).items.map((o) => [o.opportunityId, o.needsAction]));
  assert.deepEqual(await attention(), [id]);
  assert.deepEqual([(await marks())[id], (await marks())[waiting]], ["unactivated_past_end", null]);
  assert.deepEqual([(await adminDetail(id)).needsAction, (await adminDetail(waiting)).needsAction], ["unactivated_past_end", null]);
  await assert.rejects(adminList({ attention: "anything" }), (e: { code: string }) => e.code === "VALIDATION_FAILED");

  await cancelByAdmin(id, "operator-1", "not activated before its end", null);
  assert.equal(await state(id), "Cancelled");
  assert.deepEqual([await attention(), (await adminDetail(id)).needsAction], [[], null]);
});

test("activation: an opportunity without bound fee conditions is not activated and stays Published (D-155)", async () => {
  await fresh();
  const id = await published();
  await shiftSchedule(id, -1000, 3_600_000);
  // A record published before the binding existed: the guard allows no such change today.
  await query("ALTER TABLE opportunity DISABLE TRIGGER USER");
  try {
    await query("UPDATE opportunity SET fee_conditions = NULL, fee_config_version_id = NULL WHERE opportunity_id = $1", [id]);
  } finally {
    await query("ALTER TABLE opportunity ENABLE TRIGGER USER");
  }
  const job = await lease(ACTIVATE_JOB, id);
  await runActivation(job, "w1");
  assert.equal(await state(id), "Published");
  assert.equal((await events("opportunity.activated", id)).length, 0);
  assert.equal(await count("opportunity_state_history WHERE opportunity_id = $1 AND reason = $2", [id, ACTIVATION_REFUSED_NO_FEE_CONDITIONS]), 1);
  // The refusal is final for this job: nothing retries, and no fee conditions were invented.
  assert.equal(await count("scheduled_job WHERE job_id = $1 AND status IN ('pending', 'leased')", [job.jobId]), 0);
  assert.equal(await count("opportunity WHERE opportunity_id = $1 AND fee_conditions IS NULL AND bound_config_version_id IS NULL", [id]), 1);
  // It is not offered in the marketplace, and it can still be cancelled.
  assert.equal((await listMarketplace(randomUUID(), {})).items.length, 0);
  await cancelByAdmin(id, "operator-1", "published without fee conditions", null);
  assert.equal(await state(id), "Cancelled");
});

test("cancellation cause and publication quota TD-019, D-241, D-253: given back once for the platform's own recorded failure, within the publication day only", async () => {
  await fresh();
  const organizer = actor();
  const counter = async () => (await query<{ n: number }>("SELECT COALESCE(SUM(published_count), 0)::int AS n FROM organizer_publication_day WHERE organizer_party_id = $1", [organizer.partyId]))[0].n;
  const record = async (id: string) => (await query<{ cause: string; quota_restoration: string; counts_toward_self_cancel: boolean; penalty_points: string | null }>(
    "SELECT cause, quota_restoration, counts_toward_self_cancel, penalty_points::text FROM opportunity_cancellation WHERE opportunity_id = $1", [id]))[0];
  const recorded = async (id: string) => (await query<{ r: boolean }>("SELECT platform_failure_recorded AS r FROM opportunity_cancellation WHERE opportunity_id = $1", [id]))[0].r;
  /** The platform records that it could not start the opportunity for a reason of its own. */
  const platformFailure = async (id: string) => {
    await shiftSchedule(id, -1000, 3_600_000);
    await query("ALTER TABLE opportunity DISABLE TRIGGER USER");
    try {
      await query("UPDATE opportunity SET fee_conditions = NULL, fee_config_version_id = NULL WHERE opportunity_id = $1", [id]);
    } finally {
      await query("ALTER TABLE opportunity ENABLE TRIGGER USER");
    }
    await runActivation(await lease(ACTIVATE_JOB, id), "w1");
  };

  const failed = await published(organizer);
  const ordinary = await published(organizer);
  const own = await published(organizer);
  const late = await published(organizer);
  assert.deepEqual([await counter(), await count("publication_quota_use")], [4, 4]);

  // The platform's own record makes the cause; the operator states none. The unit of that day comes back.
  await platformFailure(failed);
  const answer = await cancelByAdmin(failed, "operator-1", "published without fee conditions", null);
  assert.deepEqual([answer.cause, answer.quotaRestoration], ["platform_failure", "restored"]);
  assert.deepEqual(await record(failed), { cause: "platform_failure", quota_restoration: "restored", counts_toward_self_cancel: false, penalty_points: null });
  assert.deepEqual([await counter(), await count("publication_quota_restoration WHERE opportunity_id = $1 AND cause = 'platform_failure'", [failed])], [3, 1]);
  const event = (await events("opportunity.cancelled", failed))[0];
  assert.deepEqual([event.cause, event.quota_restoration, event.counts_toward_self_cancel, event.penalty_points], ["platform_failure", "restored", false, null]);
  assert.deepEqual([(await adminDetail(failed)).cancellation?.cause, (await adminDetail(failed)).cancellation?.quotaRestoration], ["platform_failure", "restored"]);

  // An administrator's cancellation without such a record, and the organizer's own, give nothing back.
  assert.deepEqual([(await cancelByAdmin(ordinary, "operator-1", "requested by compliance", null)).cause, (await record(ordinary)).quota_restoration], ["other", "not_eligible"]);
  await cancelByOrganizer(organizer, own, "no longer needed");
  assert.deepEqual([(await record(own)).cause, (await record(own)).quota_restoration, (await record(own)).counts_toward_self_cancel], ["organizer", "not_eligible", true]);
  assert.equal(await counter(), 3);

  assert.deepEqual([await recorded(failed), await recorded(ordinary), await recorded(own)], [true, false, false]);

  // The organizer's own cancellation of an opportunity the platform could not start stays the organizer's (D-024):
  // cause, penalty and count as before, nothing given back. Only the fact is stored, for the owner's answer (OD-075).
  const ownAfterFailure = await published(organizer);
  await platformFailure(ownAfterFailure);
  await cancelByOrganizer(organizer, ownAfterFailure, "it never started");
  assert.deepEqual(await record(ownAfterFailure), { cause: "organizer", quota_restoration: "not_eligible", counts_toward_self_cancel: true, penalty_points: "-1" });
  assert.deepEqual([await recorded(ownAfterFailure), (await events("opportunity.cancelled", ownAfterFailure))[0].platform_failure_recorded, await counter()], [true, true, 4]);
  assert.equal((await adminDetail(ownAfterFailure)).cancellation?.platformFailureRecorded, true);

  // D-253: once the platform day of the publication has ended, nothing is given back and nothing is carried forward.
  await platformFailure(late);
  await query("ALTER TABLE publication_quota_use DISABLE TRIGGER USER");
  try {
    await query("INSERT INTO organizer_publication_day (organizer_party_id, platform_day, published_count) VALUES ($1, current_date - 3, 1)", [organizer.partyId]);
    await query("UPDATE organizer_publication_day SET published_count = published_count - 1 WHERE organizer_party_id = $1 AND platform_day <> current_date - 3", [organizer.partyId]);
    await query("UPDATE publication_quota_use SET platform_day = current_date - 3 WHERE opportunity_id = $1", [late]);
  } finally {
    await query("ALTER TABLE publication_quota_use ENABLE TRIGGER USER");
  }
  assert.deepEqual([(await cancelByAdmin(late, "operator-1", "published without fee conditions", null)).quotaRestoration, await counter()], ["day_ended", 4]);
  assert.deepEqual([(await record(late)).cause, await count("publication_quota_restoration")], ["platform_failure", 1]);

  // The database keeps the rules by itself.
  const direct = (cause: string, outcome: string, opportunityId: string) => query(
    `INSERT INTO opportunity_cancellation (cancellation_id, opportunity_id, reason, cancelled_at, cause, quota_restoration, platform_failure_recorded)
     VALUES (gen_random_uuid(), $3, 'direct', clock_timestamp(), $1, $2, FALSE)`, [cause, outcome, opportunityId]);
  const spare = await published(organizer);
  await assert.rejects(direct("organizer", "restored", spare), /restoration_cause_chk/);
  await assert.rejects(direct("unrecorded", "not_eligible", spare), /states its cause/);
  await assert.rejects(direct("fault", "not_eligible", spare), /check constraint/);
  for (const penalty of ["counts_toward_self_cancel = TRUE", "penalty_points = -1"]) {
    const [column, value] = penalty.split(" = ");
    await assert.rejects(query(
      `INSERT INTO opportunity_cancellation (cancellation_id, opportunity_id, reason, cancelled_at, cause, quota_restoration, platform_failure_recorded, ${column})
       VALUES (gen_random_uuid(), $1, 'direct', clock_timestamp(), 'platform_failure', 'not_consumed', TRUE, ${value})`, [spare]), /penalty_cause_chk/);
  }
  // A second restoration for one opportunity, or one that its cancellation does not say, is refused.
  const cancellationOf = async (id: string) => (await query<{ cancellation_id: string }>("SELECT cancellation_id FROM opportunity_cancellation WHERE opportunity_id = $1", [id]))[0].cancellation_id;
  const restore = async (id: string, cause = "platform_failure") => query(
    `INSERT INTO publication_quota_restoration (opportunity_id, cancellation_id, cause, platform_day, restored_at)
     SELECT opportunity_id, $2, $3, platform_day, clock_timestamp() FROM publication_quota_use WHERE opportunity_id = $1`, [id, await cancellationOf(id), cause]);
  await assert.rejects(restore(failed), /duplicate key/);
  await assert.rejects(restore(ordinary, "platform_failure"), /belongs to the cancellation/);
  await assert.rejects(restore(late), /belongs to the cancellation/);
  await assert.rejects(query("UPDATE publication_quota_restoration SET cause = 'verification_error'"), /append-only/);
  await assert.rejects(query("DELETE FROM publication_quota_use"), /append-only/);
  // Only the approval of the spare opportunity moved the counter since; no refused write did.
  assert.equal(await counter(), 5);
});

test("submit: an indivisible opportunity carries none of the divisible allocation conditions (§3.3)", async () => {
  await fresh();
  const organizer = actor();
  const draft = await createDraft(organizer, draftInput({
    divisible: false, minAllocationQuantity: "20", minTotalAllocation: "50", maxWinnerCount: 2, fullCompletionRequired: true,
  }));
  const failure = await submitDraft(organizer, draft.opportunityId, draft.rowVersion).catch((e: DomainError) => e) as DomainError;
  assert.equal(failure.code, "DRAFT_INCOMPLETE");
  const refused = (failure.details!.problems as Array<{ field: string; code: string }>).filter((p) => p.code === "DIVISIBLE_ONLY");
  assert.deepEqual(refused.map((p) => p.field).sort(), ["fullCompletionRequired", "maxWinnerCount", "minAllocationQuantity", "minTotalAllocation"]);
  const whole = await pendingOpportunity(organizer, { divisible: false });
  assert.equal(await state(whole), "Pending approval");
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
  // Delivered again, as after the "apply once" marker has expired, and with another reason: nothing changes.
  const before = await query("SELECT state, closure_reason, updated_at FROM opportunity WHERE opportunity_id = $1", [id]);
  const transitions = await count("opportunity_state_history WHERE opportunity_id = $1", [id]);
  await onClosedNoWinner(envelope("competition.closed_no_winner", { opportunity_id: id, reason: "minimum_total_not_met" }));
  await onClosedNoWinner(envelope("competition.closed_no_winner", { opportunity_id: id, reason: "another_reason" }));
  assert.deepEqual(await query("SELECT state, closure_reason, updated_at FROM opportunity WHERE opportunity_id = $1", [id]), before);
  assert.equal(await count("opportunity_state_history WHERE opportunity_id = $1", [id]), transitions);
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
  assert.deepEqual(await cancelByAdmin(id, "operator-7", "Regulatory hold on the product", null), { opportunityId: id, state: "Cancelled", cause: "other", quotaRestoration: "not_eligible" });
  const [event] = await events("opportunity.cancelled", id);
  assert.deepEqual([event.cancelled_by, event.counts_toward_self_cancel, event.penalty_points], ["admin", false, null]);
  const detail = await adminDetail(id);
  assert.deepEqual([detail.cancellation!.by, detail.cancellation!.countsTowardSelfCancel], ["admin:operator-7", false]);
  assert.deepEqual([detail.cancellation!.cause, detail.cancellation!.quotaRestoration, detail.cancellation!.platformFailureRecorded], ["other", "not_eligible", false]);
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

test("remainder: not published when the option is off or a minimum cannot hold", async () => {
  await fresh({ "remainder.start_delay_minutes": 60 });
  const off = await active(actor(), { automaticExtensionEnabled: false });
  await onRemainderRequested(envelope("competition.remainder_requested", { opportunity_id: off, remaining_quantity: "40" }));
  const tooSmall = await active(actor(), { automaticExtensionEnabled: true, minimumQuantity: "50" });
  await onRemainderRequested(envelope("competition.remainder_requested", { opportunity_id: tooSmall, remaining_quantity: "40" }));
  assert.equal(await count("opportunity WHERE is_remainder"), 0);
  assert.equal(await count("scheduled_job WHERE job_type = $1", [REMAINDER_JOB]), 0);
  const notes = await query<{ reason: string }>("SELECT reason FROM opportunity_state_history WHERE reason LIKE 'remainder_not_published%' ORDER BY occurred_at");
  assert.deepEqual(notes.map((n) => n.reason.split(":")[1]), ["inherited_minimum_exceeds_remaining_quantity"]);
});

test("remainder D-158: starts 60 minutes after creation, runs for the parent's duration and the delay is configurable", async () => {
  await fresh({ "remainder.start_delay_minutes": 60 });
  const first = await active(actor(), { automaticExtensionEnabled: true });
  const before = Date.now();
  await onRemainderRequested(envelope("competition.remainder_requested", { opportunity_id: first, remaining_quantity: "40" }));
  const child = async (parent: string) => (await query<{ start_time: Date; end_time: Date; published_at: Date }>(
    "SELECT start_time, end_time, published_at FROM opportunity WHERE parent_opportunity_id = $1", [parent]))[0];
  const one = await child(first);
  assert.equal(one.start_time.getTime() - one.published_at.getTime(), 60 * 60_000);
  assert.ok(Math.abs(one.published_at.getTime() - before) < 30_000);
  const parentRow = (await query<{ start_time: Date; end_time: Date }>("SELECT start_time, end_time FROM opportunity WHERE opportunity_id = $1", [first]))[0];
  // A new opportunity with its own window; the parent's competition is not extended (D-025).
  assert.equal(one.end_time.getTime() - one.start_time.getTime(), parentRow.end_time.getTime() - parentRow.start_time.getTime());

  await setConfig({ "remainder.start_delay_minutes": 15 });
  const second = await active(actor(), { automaticExtensionEnabled: true });
  await onRemainderRequested(envelope("competition.remainder_requested", { opportunity_id: second, remaining_quantity: "40" }));
  const two = await child(second);
  assert.equal(two.start_time.getTime() - two.published_at.getTime(), 15 * 60_000);
});

test("remainder: unavailable or stale configuration leaves one durable pending operation that is retried without duplicates", async () => {
  await fresh();
  const parent = await active(actor(), { automaticExtensionEnabled: true });
  const request = () => onRemainderRequested(envelope("competition.remainder_requested", { opportunity_id: parent, remaining_quantity: "40" }));
  await request();
  await request(); // redelivery
  assert.equal(await count("opportunity WHERE is_remainder"), 0);
  assert.equal(await count("scheduled_job WHERE job_type = $1 AND aggregate_id = $2 AND status = 'pending'", [REMAINDER_JOB, parent]), 1);
  assert.equal(await count("opportunity_state_history WHERE opportunity_id = $1 AND reason = 'remainder_pending:configuration_unavailable'", [parent]), 1);

  // Still unavailable: the job fails and stays for the next attempt.
  const job = await lease(REMAINDER_JOB, parent);
  await assert.rejects(runRemainder(job, "w1"), /waiting for configuration/);
  assert.equal(await count("opportunity WHERE is_remainder"), 0);
  await query("UPDATE scheduled_job SET status = 'pending', lease_owner = NULL WHERE job_id = $1", [job.jobId]);

  // The delay is published but synchronization is 900 s old: still waiting.
  await setConfig({ "remainder.start_delay_minutes": 60 });
  await query("UPDATE config_sync_state SET last_synced_at = clock_timestamp() - interval '900 seconds'");
  const stale = await lease(REMAINDER_JOB, parent);
  await assert.rejects(runRemainder(stale, "w1"), /waiting for configuration/);
  await query("UPDATE scheduled_job SET status = 'pending', lease_owner = NULL WHERE job_id = $1", [stale.jobId]);

  // Recovery.
  await query("UPDATE config_sync_state SET last_synced_at = clock_timestamp()");
  await runRemainder(await lease(REMAINDER_JOB, parent), "w1");
  assert.equal(await count("opportunity WHERE parent_opportunity_id = $1", [parent]), 1);
  assert.equal(await count("scheduled_job WHERE job_type = $1 AND status IN ('pending', 'leased')", [REMAINDER_JOB]), 0);
  // A late duplicate of the event or the job changes nothing.
  await request();
  assert.equal(await count("opportunity WHERE parent_opportunity_id = $1", [parent]), 1);
  assert.equal(await count("scheduled_job WHERE job_type = $1 AND status IN ('pending', 'leased')", [REMAINDER_JOB]), 0);
});

const feeOf = async (id: string) => (await query<{ fee_conditions: Record<string, unknown> | null; fee_config_version_id: string | null }>(
  "SELECT fee_conditions, fee_config_version_id FROM opportunity WHERE opportunity_id = $1", [id]))[0];
const versionOf = async (key: string) => (await query<{ config_version_id: string }>("SELECT config_version_id FROM config_local_read_model WHERE setting_key = $1", [key]))[0].config_version_id;

test("fee conditions D-155: bound at publication, announced in the event, unchanged by later configuration, activation and allocation", async () => {
  await fresh({ "remainder.start_delay_minutes": 60 });
  const organizer = actor();
  const id = await pendingOpportunity(organizer, { automaticExtensionEnabled: true });
  // Before publication nothing is bound: a change made now applies to this opportunity.
  assert.deepEqual(await feeOf(id), { fee_conditions: null, fee_config_version_id: null });
  await setConfig({ "fees.fixed_percent": "1.5", "allocation.response_deadline_hours": "12" });
  const boundVersion = await versionOf("fees.tariff_model");
  await approveOpportunity(id, "approver-1", null);
  const bound = await feeOf(id);
  assert.deepEqual(
    [bound.fee_conditions!.tariffModel, bound.fee_conditions!.fixedPercent, bound.fee_conditions!.responseDeadlineHours, bound.fee_conditions!.signatureDeadlineHours, bound.fee_config_version_id],
    ["fixed", "1.5", "12", "24", boundVersion],
  );
  const [event] = await events("opportunity.published", id);
  assert.deepEqual(event.fee_conditions, bound.fee_conditions);

  // After publication: a later version changes nothing for this opportunity.
  await setConfig({ "fees.tariff_model": "fixed", "fees.fixed_percent": "3", "allocation.response_deadline_hours": "1", "allocation.signature_deadline_hours": "1" });
  assert.deepEqual(await feeOf(id), bound);
  // During the Active competition (D-069 lock for the other parameters) and after it ends.
  await shiftSchedule(id, -1000, 3_600_000);
  await runActivation(await lease(ACTIVATE_JOB, id), "w1");
  await setConfig({ "fees.fixed_percent": "4" });
  assert.deepEqual(await feeOf(id), bound);
  const locked = (await query<{ published_parameters: { fee_conditions: unknown } }>("SELECT published_parameters FROM opportunity WHERE opportunity_id = $1", [id]))[0];
  assert.deepEqual(locked.published_parameters.fee_conditions, bound.fee_conditions);
  // The database refuses a rewrite.
  await assert.rejects(query("UPDATE opportunity SET fee_conditions = '{}'::jsonb WHERE opportunity_id = $1", [id]), /bound and cannot change/);

  // An opportunity published now takes the new conditions.
  const later = await published(actor());
  assert.equal((await feeOf(later)).fee_conditions!.fixedPercent, "4");

  // D-225: an automatic remainder keeps its parent's conditions and their version; the later tariff does not reach the chain.
  await onRemainderRequested(envelope("competition.remainder_requested", { opportunity_id: id, remaining_quantity: "40" }));
  const child = (await query<{ opportunity_id: string }>("SELECT opportunity_id FROM opportunity WHERE parent_opportunity_id = $1", [id]))[0];
  assert.deepEqual(await feeOf(child.opportunity_id), bound);
  assert.deepEqual(await feeOf(id), bound);
});

test("tariff D-159: an incomplete Tiered model refuses publication, Fixed is never substituted; a complete one is bound as published", async () => {
  await fresh({ "fees.tariff_model": "tiered" });
  const id = await pendingOpportunity(actor());
  assert.equal(await code(approveOpportunity(id, "approver-1", null)), "CONFIGURATION_UNAVAILABLE");
  assert.equal(await state(id), "Pending approval");
  assert.deepEqual(await feeOf(id), { fee_conditions: null, fee_config_version_id: null });
  assert.equal(await count("opportunity_approval WHERE opportunity_id = $1", [id]), 0); // the refused approval left nothing behind

  await setConfig({ "fees.tiered_schedule": [{ upTo: "1000", percent: "2" }, { upTo: null, percent: "1" }] });
  assert.equal(await code(approveOpportunity(id, "approver-1", null)), "CONFIGURATION_UNAVAILABLE"); // window still missing
  await setConfig({ "fees.tiered_window_days": 30 });
  await approveOpportunity(id, "approver-1", null);
  const bound = (await feeOf(id)).fee_conditions!;
  assert.deepEqual([bound.tariffModel, bound.fixedPercent, bound.tieredWindowDays, bound.tieredSchedule],
    ["tiered", null, 30, [{ upTo: "1000", percent: "2" }, { upTo: null, percent: "1" }]]);

  await setConfig({ "fees.tariff_model": "fixed" });
  await query("DELETE FROM config_local_read_model WHERE setting_key = 'fees.fixed_percent'");
  const noRate = await pendingOpportunity(actor());
  assert.equal(await code(approveOpportunity(noRate, "approver-1", null)), "CONFIGURATION_UNAVAILABLE");
});

test("duration D-158: 240 and 1440 minutes are inside the range, one minute outside is refused; a whole day never fits one day's hours (D-236 item 6)", async () => {
  await fresh({ "policy.min_duration_minutes": 240, "policy.max_duration_minutes": 1440 });
  const organizer = actor();
  const attempt = async (minutes: number) => {
    const start = Date.now() + 5 * 3_600_000;
    const draft = await createDraft(organizer, draftInput({ startTime: new Date(start).toISOString(), endTime: new Date(start + minutes * 60_000).toISOString() }));
    return code(submitDraft(organizer, draft.opportunityId, draft.rowVersion));
  };
  assert.deepEqual([await attempt(239), await attempt(240), await attempt(1440), await attempt(1441)],
    ["DURATION_OUT_OF_RANGE", "ok", "OUTSIDE_OPERATING_HOURS", "DURATION_OUT_OF_RANGE"]);
  // The range is duration, not lead time: a start five hours ahead with a four-hour window passes both.
  await query("DELETE FROM config_local_read_model WHERE setting_key = 'policy.max_duration_minutes'");
  assert.equal(await attempt(240), "CONFIGURATION_UNAVAILABLE");
});

test("outage D-157: at 900 s publication and activation stop, bound work continues, recovery restores them", async () => {
  await fresh();
  const running = await active(actor());
  const waiting = await published(actor());
  const pending = await pendingOpportunity(actor());
  await query("UPDATE config_sync_state SET last_synced_at = clock_timestamp() - interval '895 seconds'");
  const justInTime = await pendingOpportunity(actor());
  assert.equal((await approveOpportunity(justInTime, "approver-1", null)).state, "Published");

  await query("UPDATE config_sync_state SET last_synced_at = clock_timestamp() - interval '900 seconds'");
  assert.equal(await code(approveOpportunity(pending, "approver-1", null)), "CONFIGURATION_STALE");
  assert.equal(await state(pending), "Pending approval");
  await shiftSchedule(waiting, -1000, 3_600_000);
  const job = await lease(ACTIVATE_JOB, waiting);
  await assert.rejects(runActivation(job, "w1"), (e: DomainError) => e.code === "CONFIGURATION_STALE");
  assert.equal(await state(waiting), "Published");
  // An Active competition keeps its bound rules and still ends on time.
  await forceEndNow(running);
  await runEnd(await lease(END_JOB, running), "w1");
  assert.equal(await state(running), "Ended");
  // Document authorization and other controls are not relaxed: drafts still need a valid session actor.
  assert.equal(await code(updateDraft(actor(), pending, "1", { title: "x" })), "NOT_FOUND");

  await query("UPDATE config_sync_state SET last_synced_at = clock_timestamp()");
  await query("UPDATE scheduled_job SET status = 'pending', lease_owner = NULL WHERE job_id = $1", [job.jobId]);
  await runActivation(await lease(ACTIVATE_JOB, waiting), "w1");
  assert.equal(await state(waiting), "Active");
  assert.equal((await approveOpportunity(pending, "approver-1", null)).state, "Published");
});

/** The date of the first Tehran calendar day of that weekday that begins at least two days from now. */
function tehranDate(weekday: "Fri" | "Sat"): string {
  for (let ahead = 2; ahead < 10; ahead++) {
    const at = new Date(Date.now() + ahead * 24 * 3_600_000);
    if (new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Tehran", weekday: "short" }).format(at) === weekday) {
      return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tehran" }).format(at);
    }
  }
  throw new Error("no such weekday");
}
const day = { open: "08:00", close: "20:00" };
// The documented default (D-262): Saturday to Thursday 08:00 to 20:00, Friday closed.
const D262_WEEK = { saturday: day, sunday: day, monday: day, tuesday: day, wednesday: day, thursday: day, friday: null };
const TEHRAN_HOURS = { "publishing.platform_timezone": "Asia/Tehran", "competition.operating_hours_weekly": D262_WEEK };

test("operating hours D-236: a submission lies inside the hours of one Tehran day; the end may be the closing time; each refusal names its field and reason", async () => {
  await fresh(TEHRAN_HOURS);
  const organizer = actor();
  const saturday = tehranDate("Sat");
  const sunday = new Date(Date.parse(`${saturday}T12:00:00+03:30`) + 24 * 3_600_000).toISOString().slice(0, 10);
  const friday = tehranDate("Fri");
  const attempt = async (startTime: string, endTime: string) => {
    const draft = await createDraft(organizer, draftInput({ startTime, endTime }));
    const result = await submitDraft(organizer, draft.opportunityId, draft.rowVersion).then(() => null, (e: DomainError) => e);
    if (!result) return "ok";
    // A refusal leaves the draft a draft.
    assert.equal(await state(draft.opportunityId), "Draft");
    return result.code === "OUTSIDE_OPERATING_HOURS" ? `${result.details!.reason}/${result.details!.field}` : result.code;
  };
  assert.deepEqual(
    [
      await attempt(`${saturday}T08:00:00+03:30`, `${saturday}T20:00:00+03:30`),
      await attempt(`${saturday}T16:00:00+03:30`, `${saturday}T20:00:00.001+03:30`),
      await attempt(`${saturday}T07:59:59.999+03:30`, `${saturday}T12:00:00+03:30`),
      await attempt(`${friday}T10:00:00+03:30`, `${friday}T14:00:00+03:30`),
      await attempt(`${saturday}T19:00:00+03:30`, `${sunday}T09:00:00+03:30`),
    ],
    ["ok", "ENDS_AFTER_CLOSING/endTime", "STARTS_BEFORE_OPENING/startTime", "DAY_CLOSED/startTime", "SCHEDULE_SPANS_DAYS/endTime"],
  );
  // The refusal carries what the form shows: the day, its hours and the zone they are stated in.
  const late = await createDraft(organizer, draftInput({ startTime: `${saturday}T16:00:00+03:30`, endTime: `${saturday}T21:00:00+03:30` }));
  const refusal = await submitDraft(organizer, late.opportunityId, late.rowVersion).catch((e: DomainError) => e) as DomainError;
  assert.equal(refusal.getStatus(), 422);
  assert.deepEqual(refusal.details, { reason: "ENDS_AFTER_CLOSING", field: "endTime", weekday: "saturday", open: "08:00", close: "20:00", timeZone: "Asia/Tehran" });
  // The minimum duration is judged first and is not a matter of the hours (D-263 items 2 and 5).
  await setConfig({ "policy.min_duration_minutes": 240 });
  assert.equal(await attempt(`${saturday}T08:00:00+03:30`, `${saturday}T11:59:00+03:30`), "DURATION_OUT_OF_RANGE");
});

test("operating hours TD-032: without published hours a submission and an approval are refused, not waved through", async () => {
  await fresh(TEHRAN_HOURS);
  const organizer = actor();
  const saturday = tehranDate("Sat");
  const schedule = { startTime: `${saturday}T10:00:00+03:30`, endTime: `${saturday}T14:00:00+03:30` };
  const pending = await pendingOpportunity(organizer, schedule);
  const draft = await createDraft(organizer, draftInput(schedule));
  await query("DELETE FROM config_local_read_model WHERE setting_key = 'competition.operating_hours_weekly'");
  assert.equal(await code(submitDraft(organizer, draft.opportunityId, draft.rowVersion)), "CONFIGURATION_UNAVAILABLE");
  assert.equal(await code(approveOpportunity(pending, "approver-1", null)), "CONFIGURATION_UNAVAILABLE");
  // Hours that are not a schedule are not interpreted either.
  await setConfig({ "competition.operating_hours_weekly": { ...D262_WEEK, saturday: { open: "20:00", close: "02:00" } } });
  assert.equal(await code(approveOpportunity(pending, "approver-1", null)), "CONFIGURATION_INVALID");
  assert.deepEqual([await state(draft.opportunityId), await state(pending)], ["Draft", "Pending approval"]);
});

test("operating hours D-236 items 31 and 33: new hours apply to a pending approval; a published opportunity keeps its schedule", async () => {
  await fresh(TEHRAN_HOURS);
  const organizer = actor();
  const saturday = tehranDate("Sat");
  const afternoon = { startTime: `${saturday}T14:00:00+03:30`, endTime: `${saturday}T19:00:00+03:30` };
  const pending = await pendingOpportunity(organizer, afternoon);
  const publishedBefore = await published(organizer, afternoon);
  // The hours now close at 18:00 on every open day.
  const shorter = Object.fromEntries(Object.entries(D262_WEEK).map(([k, v]) => [k, v && { open: "08:00", close: "18:00" }]));
  await setConfig({ "competition.operating_hours_weekly": shorter });
  const refusal = await approveOpportunity(pending, "approver-1", null).catch((e: DomainError) => e) as DomainError;
  assert.deepEqual([refusal.code, refusal.getStatus(), refusal.details!.reason, refusal.details!.close], ["OUTSIDE_OPERATING_HOURS", 409, "ENDS_AFTER_CLOSING", "18:00"]);
  assert.equal(await state(pending), "Pending approval");
  // Nothing was published by the refused approval, and the opportunity published earlier is as it was.
  const kept = await query<{ state: string; start_time: Date; end_time: Date }>("SELECT state, start_time, end_time FROM opportunity WHERE opportunity_id = $1", [publishedBefore]);
  assert.deepEqual([kept[0].state, kept[0].start_time.toISOString(), kept[0].end_time.toISOString()],
    ["Published", new Date(afternoon.startTime).toISOString(), new Date(afternoon.endTime).toISOString()]);
  // With hours that hold the schedule again the same approval goes through.
  await setConfig({ "competition.operating_hours_weekly": D262_WEEK });
  await approveOpportunity(pending, "approver-1", null);
  assert.equal(await state(pending), "Published");
});

test("daily limit D-158: the platform day is the Asia/Tehran calendar day, not the server's or UTC's", async () => {
  await fresh({ "publishing.platform_timezone": "Asia/Tehran" });
  const organizer = actor();
  // Tomorrow 10:00 to 11:00 in Tehran: inside one Tehran day whenever the test runs.
  const tomorrow = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tehran" }).format(new Date(Date.now() + 24 * 3_600_000));
  await published(organizer, { startTime: `${tomorrow}T10:00:00+03:30`, endTime: `${tomorrow}T11:00:00+03:30` });
  const day = await query<{ platform_day: string; tehran: string }>(
    `SELECT platform_day::text, (clock_timestamp() AT TIME ZONE 'Asia/Tehran')::date::text AS tehran
       FROM organizer_publication_day WHERE organizer_party_id = $1`, [organizer.partyId]);
  assert.equal(day[0].platform_day, day[0].tehran);
  // 20:30 UTC is 00:00 in Tehran (UTC+03:30): the calendar day changes there, whatever the server zone.
  const edge = await query<{ before: string; after: string; utc: string }>(
    `SELECT (timestamptz '2026-12-24 20:29:59+00' AT TIME ZONE 'Asia/Tehran')::date::text AS before,
            (timestamptz '2026-12-24 20:30:00+00' AT TIME ZONE 'Asia/Tehran')::date::text AS after,
            (timestamptz '2026-12-24 20:30:00+00' AT TIME ZONE 'UTC')::date::text AS utc`);
  assert.deepEqual(edge[0], { before: "2026-12-24", after: "2026-12-25", utc: "2026-12-24" });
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

test("approval D-235, D-246: a pending opportunity whose quantities are off the step is refused, nothing is recorded and no quota is used", async () => {
  await fresh({ "publishing.daily_limit": 3 });
  const organizer = actor();
  // A draft submitted before the step rules existed: its total quantity is not a multiple of the step (5).
  const id = await pendingOpportunity(organizer);
  await query("UPDATE opportunity SET qcap = 102 WHERE opportunity_id = $1", [id]);
  const refusal = await approveOpportunity(id, "approver-1", null).catch((e: DomainError) => e);
  assert.equal((refusal as DomainError).code, "QUANTITIES_NOT_MULTIPLES_OF_STEP");
  assert.equal((refusal as DomainError).getStatus(), 409);
  assert.deepEqual((refusal as DomainError).details!.problems, [{ field: "quantityCap", code: "NOT_A_MULTIPLE_OF_QUANTITY_STEP" }]);
  assert.equal(await state(id), "Pending approval");
  assert.equal(await count("opportunity_approval"), 0);
  assert.equal((await events("opportunity.published")).length, 0);
  assert.equal(await count("organizer_publication_day WHERE organizer_party_id = $1 AND published_count > 0", [organizer.partyId]), 0);
  // The quantity is reported, never changed.
  assert.equal((await query<{ qcap: string }>("SELECT qcap::text FROM opportunity WHERE opportunity_id = $1", [id]))[0].qcap, "102");
  // Once the quantity is a multiple again the same approval goes through.
  await query("UPDATE opportunity SET qcap = 100 WHERE opportunity_id = $1", [id]);
  assert.equal(await code(approveOpportunity(id, "approver-1", null)), "ok");
  assert.equal(await state(id), "Published");
});

test("remainder D-203, D-225, D-226: without the two completion conditions, with the parent's fee conditions and rule version, never past the delivery start", async () => {
  await fresh({ "remainder.start_delay_minutes": 60, "competition.rule_version": "competition-v2", "fees.fixed_percent": "1.5" });
  const notices = (id: string) => events("opportunity.remainder_not_published", id);
  const request = (id: string, remaining = "40") => onRemainderRequested(envelope("competition.remainder_requested", { opportunity_id: id, remaining_quantity: remaining }));
  const childOf = async (id: string) => (await query<{
    opportunity_id: string; min_total_allocation: string | null; full_completion_required: boolean; rule_version: string;
    min_allocation_quantity: string | null; max_winner_count: number | null; delivery_start: string | null;
  }>(
    `SELECT opportunity_id, min_total_allocation::text, full_completion_required, rule_version, min_allocation_quantity::text,
            max_winner_count, delivery_start::text FROM opportunity WHERE parent_opportunity_id = $1`, [id]))[0];

  // The parent asks for a minimum total of 60 and full completion. 40 remain: before D-203 that stopped the remainder.
  const parent = await active(actor(), { automaticExtensionEnabled: true, minTotalAllocation: "60", fullCompletionRequired: true, minAllocationQuantity: "10", maxWinnerCount: 3 });
  const parentBound = await feeOf(parent);
  // Tariff and rule version change after the parent was bound.
  await setConfig({ "fees.fixed_percent": "4", "competition.rule_version": "competition-v1" });
  await request(parent);
  const child = await childOf(parent);
  assert.deepEqual(
    [child.min_total_allocation, child.full_completion_required, child.min_allocation_quantity, child.max_winner_count, child.rule_version],
    [null, false, "10", 3, "competition-v2"],
  );
  assert.deepEqual(await feeOf(child.opportunity_id), parentBound);
  assert.equal(parentBound.fee_conditions!.fixedPercent, "1.5");
  const published = (await events("opportunity.published", child.opportunity_id))[0];
  assert.deepEqual([published.rule_version, published.is_remainder], ["competition-v2", true]);
  assert.equal(await count("opportunity_state_history WHERE opportunity_id = $1 AND reason LIKE '%not inherited (D-203)%' AND reason LIKE '%inherited (D-225)%'", [child.opportunity_id]), 1);
  assert.equal((await notices(parent)).length, 0);
  // The parent itself is untouched.
  assert.equal(await count("opportunity WHERE opportunity_id = $1 AND min_total_allocation = 60 AND full_completion_required", [parent]), 1);

  // D-226: the remainder would run from +60 to +120 minutes. Delivery starting today (00:00 Asia/Tehran has passed) is too early.
  const today = (await query<{ d: string }>("SELECT (clock_timestamp() AT TIME ZONE 'Asia/Tehran')::date::text AS d"))[0].d;
  const tight = await active(actor(), { automaticExtensionEnabled: true });
  const setDelivery = async (id: string, date: string) => {
    await query("ALTER TABLE opportunity DISABLE TRIGGER USER");
    try {
      await query("UPDATE opportunity SET delivery_start = $2::date WHERE opportunity_id = $1", [id, date]);
    } finally {
      await query("ALTER TABLE opportunity ENABLE TRIGGER USER");
    }
  };
  await setDelivery(tight, today);
  await request(tight);
  await request(tight); // redelivery
  assert.equal(await count("opportunity WHERE parent_opportunity_id = $1", [tight]), 0);
  assert.equal(await count("opportunity_state_history WHERE opportunity_id = $1 AND reason = 'remainder_not_published:would_end_after_delivery_start'", [tight]), 1);
  const [notice, ...more] = await notices(tight);
  assert.deepEqual([notice.reason, notice.remaining_quantity, notice.extension_consumed, more.length], ["would_end_after_delivery_start", "40", true, 0]);
  assert.equal(await count("opportunity WHERE opportunity_id = $1 AND created_by_account_id::text = $2 AND organizer_party_id::text = $3", [tight, String(notice.created_by_account_id), String(notice.organizer_party_id)]), 1);
  // The finding is final: moving the delivery date afterwards does not publish it, and the parent's dates were not changed by the service.
  await setDelivery(tight, "2099-01-01");
  await request(tight);
  assert.deepEqual([await count("opportunity WHERE parent_opportunity_id = $1", [tight]), (await notices(tight)).length], [0, 1]);

  // A delivery start far enough ahead, or none at all, does not stop the remainder; the date is inherited as it is.
  const ahead = await active(actor(), { automaticExtensionEnabled: true });
  await setDelivery(ahead, "2099-01-01");
  await request(ahead);
  assert.equal((await childOf(ahead)).delivery_start, "2099-01-01");

  // D-225: a parent that was never bound to fee conditions gets no remainder; today's conditions are not put in their place.
  const unbound = await active(actor(), { automaticExtensionEnabled: true });
  await query("ALTER TABLE opportunity DISABLE TRIGGER USER");
  try {
    await query("UPDATE opportunity SET fee_conditions = NULL, fee_config_version_id = NULL WHERE opportunity_id = $1", [unbound]);
  } finally {
    await query("ALTER TABLE opportunity ENABLE TRIGGER USER");
  }
  await request(unbound);
  assert.deepEqual([await count("opportunity WHERE parent_opportunity_id = $1", [unbound]), (await notices(unbound)).map((n) => n.reason)], [0, ["parent_conditions_not_bound"]]);

  // D-224: a remainder no valid offer fits is announced once with its reason.
  const small = await active(actor(), { automaticExtensionEnabled: true, minimumQuantity: "50" });
  await request(small);
  await request(small);
  assert.deepEqual((await notices(small)).map((n) => n.reason), ["inherited_minimum_exceeds_remaining_quantity"]);
});

test("delivery start D-231: optional; when given, the competition ends before 00:00 Asia/Tehran of that date, at submission and at publication", async () => {
  await fresh();
  const organizer = actor();
  const today = (await query<{ d: string }>("SELECT (clock_timestamp() AT TIME ZONE 'Asia/Tehran')::date::text AS d"))[0].d;
  const submit = async (extra: Record<string, unknown>) => {
    const draft = await createDraft(organizer, draftInput(extra));
    return { id: draft.opportunityId, result: await submitDraft(organizer, draft.opportunityId, draft.rowVersion).then(() => "ok", (e: DomainError) => e) };
  };
  // No date: nothing to compare. A date far ahead: accepted.
  assert.equal((await submit({})).result, "ok");
  const ahead = await submit({ deliveryStart: "2099-01-01" });
  assert.equal(ahead.result, "ok");
  // The competition ends hours from now; a delivery that starts today began at 00:00 already.
  const early = await submit({ deliveryStart: today });
  const refusal = early.result as DomainError;
  assert.deepEqual([refusal.code, refusal.getStatus(), (refusal.details as { field: string; deliveryStart: string }).field, (refusal.details as { deliveryStart: string }).deliveryStart],
    ["COMPETITION_ENDS_AFTER_DELIVERY_START", 422, "endTime", today]);
  assert.equal(await state(early.id), "Draft");

  // The boundary itself: an end exactly at 00:00 Asia/Tehran of the delivery start is accepted, one millisecond later is refused.
  // The operating hours (D-236) keep a competition inside one platform day. For these two schedules the platform zone is one
  // where 00:00 Asia/Tehran is midday, so the hours never decide this boundary.
  await setConfig({ "publishing.platform_timezone": "Etc/GMT+8" });
  const edge = (await query<{ day: string; midnight: Date }>(
    `SELECT d.day::text AS day, (d.day::timestamp AT TIME ZONE 'Asia/Tehran') AS midnight
       FROM (SELECT ((clock_timestamp() AT TIME ZONE 'Asia/Tehran')::date + 3) AS day) d`))[0];
  const window = (endMs: number) => ({ deliveryStart: edge.day, startTime: new Date(endMs - 3_600_000).toISOString(), endTime: new Date(endMs).toISOString() });
  assert.equal((await submit(window(edge.midnight.getTime()))).result, "ok");
  const justAfter = (await submit(window(edge.midnight.getTime() + 1))).result as DomainError;
  assert.deepEqual([justAfter.code, (justAfter.details as { latestEnd: string }).latestEnd], ["COMPETITION_ENDS_AFTER_DELIVERY_START", edge.midnight.toISOString()]);

  await setConfig({ "publishing.platform_timezone": TEST_ZONE });

  // Publication checks again: a record that reached approval with a conflicting date is not published.
  await query("UPDATE opportunity SET delivery_start = $2::date WHERE opportunity_id = $1", [ahead.id, today]);
  const refused = await approveOpportunity(ahead.id, "approver-1", null).then(() => null, (e: DomainError) => e);
  assert.deepEqual([refused?.code, refused?.getStatus(), await state(ahead.id)], ["COMPETITION_ENDS_AFTER_DELIVERY_START", 409, "Pending approval"]);
  // Nothing of the refused approval stays: no approval row, no quota, no fee conditions.
  assert.deepEqual([await count("opportunity_approval WHERE opportunity_id = $1", [ahead.id]), await count("organizer_publication_day WHERE published_count > 0")], [0, 0]);
  await query("UPDATE opportunity SET delivery_start = '2099-01-01' WHERE opportunity_id = $1", [ahead.id]);
  await approveOpportunity(ahead.id, "approver-1", null);
  assert.equal(await state(ahead.id), "Published");
});

test("remainder D-235: a quantity off the parent's grid is not published and never rounded; on the grid it is a multiple of the step", async () => {
  await fresh({ "remainder.start_delay_minutes": 60 });
  // Parent: minimum 10, step 5. 42 is off the grid; 40 is on it.
  const off = await active(actor(), { automaticExtensionEnabled: true });
  await onRemainderRequested(envelope("competition.remainder_requested", { opportunity_id: off, remaining_quantity: "42" }));
  assert.equal(await count("opportunity WHERE is_remainder"), 0);
  assert.equal(await count("opportunity_state_history WHERE opportunity_id = $1 AND reason = 'remainder_not_published:remaining_quantity_off_grid'", [off]), 1);
  const on = await active(actor(), { automaticExtensionEnabled: true });
  await onRemainderRequested(envelope("competition.remainder_requested", { opportunity_id: on, remaining_quantity: "40" }));
  const child = await query<{ qcap: string; qmin: string; quantity_step: string }>(
    "SELECT qcap::text, qmin::text, quantity_step::text FROM opportunity WHERE parent_opportunity_id = $1", [on]);
  assert.deepEqual(child.map((c) => [c.qcap, c.qmin, c.quantity_step]), [["40", "10", "5"]]);
});

test("quantity step D-235: an off-step quantity is refused when a draft is created, edited and submitted; nothing is rounded or saved", async () => {
  await fresh();
  const organizer = actor();
  const refused = async (p: Promise<unknown>) => {
    const e = (await p.catch((err: DomainError) => err)) as DomainError;
    return [e.code, e.getStatus?.(), (e.details?.problems as Array<{ field: string; code: string }> | undefined)?.map((x) => x.field)];
  };
  // Create: every supplied quantity is checked against the supplied step.
  assert.deepEqual(await refused(createDraft(organizer, draftInput({ quantityCap: "102" }))), ["QUANTITY_NOT_ON_STEP", 422, ["quantityCap"]]);
  assert.deepEqual(
    await refused(createDraft(organizer, draftInput({ minimumQuantity: "12", minAllocationQuantity: "12.5", minTotalAllocation: "52" }))),
    ["QUANTITY_NOT_ON_STEP", 422, ["minimumQuantity", "minAllocationQuantity", "minTotalAllocation"]],
  );
  assert.equal(await count("opportunity"), 0);
  // A partial draft without a step yet is saveable; the check starts when the step arrives.
  const partial = await createDraft(organizer, { transactionCurrency: "IRR", quantityCap: "102" });
  assert.deepEqual(await refused(updateDraft(organizer, partial.opportunityId, partial.rowVersion!, { quantityStep: "5" })), ["QUANTITY_NOT_ON_STEP", 422, ["quantityCap"]]);
  const stepped = await updateDraft(organizer, partial.opportunityId, partial.rowVersion!, { quantityStep: "5", quantityCap: "100" });
  assert.deepEqual([stepped.quantityCap, stepped.quantityStep], ["100", "5"]);
  // Edit: an off-step value, or a step that leaves a stored value off it, is refused and the draft is unchanged.
  const draft = await createDraft(organizer, draftInput());
  assert.deepEqual(await refused(updateDraft(organizer, draft.opportunityId, draft.rowVersion!, { quantityCap: "103" })), ["QUANTITY_NOT_ON_STEP", 422, ["quantityCap"]]);
  assert.deepEqual(await refused(updateDraft(organizer, draft.opportunityId, draft.rowVersion!, { quantityStep: "7" })), ["QUANTITY_NOT_ON_STEP", 422, ["quantityCap", "minimumQuantity"]]);
  const unchanged = await getOpportunity(draft.opportunityId, organizer.partyId);
  assert.deepEqual([unchanged.quantityCap, unchanged.quantityStep, unchanged.rowVersion], ["100", "5", draft.rowVersion]);
  // A draft stored before the rule with an off-step value: other fields can still be edited, the value is
  // never corrected for the organizer, a quantity edit must make it valid, and it cannot be submitted.
  await query("UPDATE opportunity SET qcap = 102 WHERE opportunity_id = $1", [draft.opportunityId]);
  const titled = await updateDraft(organizer, draft.opportunityId, draft.rowVersion!, { title: "SN-650" });
  assert.deepEqual([titled.title, titled.quantityCap], ["SN-650", "102"]);
  assert.deepEqual(await refused(updateDraft(organizer, draft.opportunityId, titled.rowVersion!, { minimumQuantity: "15" })), ["QUANTITY_NOT_ON_STEP", 422, ["quantityCap"]]);
  const submission = (await submitDraft(organizer, draft.opportunityId, titled.rowVersion!).catch((e: DomainError) => e)) as DomainError;
  assert.equal(submission.code, "DRAFT_INCOMPLETE");
  assert.ok((submission.details!.problems as Array<{ field: string; code: string }>).some((x) => x.field === "quantityCap" && x.code === "NOT_A_MULTIPLE_OF_QUANTITY_STEP"));
  assert.equal(await state(draft.opportunityId), "Draft");
  const corrected = await updateDraft(organizer, draft.opportunityId, titled.rowVersion!, { quantityCap: "105" });
  assert.equal(corrected.quantityCap, "105");
});
