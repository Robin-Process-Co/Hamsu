import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { configureAutoBid, runAutoBidCheck, stopAutoBid } from "../../src/competition/autobid";
import { AUTOBID_JOB, submitOffer, withdrawOffer } from "../../src/competition/offers";
import { getMyOffer, getRanking, listAllocations } from "../../src/competition/queries";
import { getPool, query } from "../../src/infra/db";
import { DomainError } from "../../src/infra/errors";
import { claimDueJob, completeJob } from "../../src/infra/jobs";
import { enqueueEvent, publishPending, type Envelope } from "../../src/infra/outbox";
import { test } from "../harness";
import { activate, actor, at, count, END, events, lease, offerBody, publish, resetDb, setConfig, START } from "./helpers";

const MID = START + 60_000;
const body = (r: { body: unknown }) => r.body as Record<string, unknown>;

test("read model: opportunity.published builds the competition once and schedules its end", async () => {
  await resetDb();
  const { opportunityId } = await publish();
  assert.equal(await count("competition_opportunity WHERE opportunity_id = $1", [opportunityId]), 1);
  const jobs = await query<{ run_at: Date }>("SELECT run_at FROM scheduled_job WHERE job_type = 'competition_end'");
  assert.deepEqual(jobs.map((j) => j.run_at.getTime()), [END]);
});

test("read model: title and units are copied for labelling only and may be absent", async () => {
  await resetDb();
  const labelled = await publish({ title: "  Base oil SN-150 ", price_unit: "IRR/kg", quantity_unit: "kg" });
  const bare = await publish();
  const rows = await query<{ opportunity_id: string; title: string | null; price_unit: string | null; quantity_unit: string | null }>(
    "SELECT opportunity_id, title, price_unit, quantity_unit FROM competition_opportunity",
  );
  const by = (id: string) => rows.find((r) => r.opportunity_id === id);
  assert.deepEqual({ ...by(labelled.opportunityId), opportunity_id: undefined }, { opportunity_id: undefined, title: "Base oil SN-150", price_unit: "IRR/kg", quantity_unit: "kg" });
  assert.deepEqual({ ...by(bare.opportunityId), opportunity_id: undefined }, { opportunity_id: undefined, title: null, price_unit: null, quantity_unit: null });
});

test("window [start, end): inclusive start (D-015), exclusive end (D-014), server time only", async () => {
  await resetDb();
  const { opportunityId } = await publish();
  const submit = (ms: number, price: string) => submitOffer(actor(), offerBody(opportunityId, price, "10"), at(ms));
  assert.equal(body(await submit(START - 1, "1050")).reason, "WINDOW_NOT_OPEN");
  assert.equal(body(await submit(START, "1050")).status, "accepted");
  assert.equal(body(await submit(END - 1, "1100")).status, "accepted");
  assert.equal(body(await submit(END, "1150")).reason, "WINDOW_CLOSED");
  assert.equal(body(await submit(END + 5000, "1150")).reason, "WINDOW_CLOSED");
  assert.equal(await count("offer_version"), 2);
  assert.equal(await count("offer_submission_rejection"), 3);
  // D-025: late submissions never move the end.
  const end = await query<{ end_time: Date }>("SELECT end_time FROM competition_opportunity");
  assert.equal(end[0].end_time.getTime(), END);
});

test("a rejected revision leaves the effective offer, its time, number and the ranking untouched (§5.6)", async () => {
  await resetDb();
  const { opportunityId } = await publish();
  const a = actor();
  const b = actor();
  await submitOffer(a, offerBody(opportunityId, "1100", "20"), at(MID));
  await submitOffer(b, offerBody(opportunityId, "1200", "20"), at(MID + 1));
  const snapshot = async () => JSON.stringify({
    offers: await query("SELECT offer_id, current_offer_version_id, status FROM offer ORDER BY offer_id"),
    versions: await query("SELECT offer_version_id, version_no, unit_price, quantity, submission_time, registration_number FROM offer_version ORDER BY registration_number"),
    ranking: await query("SELECT offer_id, offer_version_id, rank_position, score_total, score_components_json FROM ranking_entry ORDER BY rank_position"),
    seq: await query("SELECT last_value FROM offer_registration_seq"),
    lock: await query("SELECT lock_version FROM competition_lock"),
  });
  const before = await snapshot();
  const attempts = [
    offerBody(opportunityId, "1050", "20"), // lower than own price
    offerBody(opportunityId, "1125", "20"), // off the price grid
    offerBody(opportunityId, "1150", "15"), // quantity decrease
    offerBody(opportunityId, "1150", "22"), // off the quantity grid
    offerBody(opportunityId, "1150", "500"), // above the cap
    offerBody(opportunityId, "1100", "20"), // no change
  ];
  for (const attempt of attempts) {
    const result = await submitOffer(a, attempt, at(MID + 10));
    assert.equal(result.status, 422);
  }
  assert.equal(await snapshot(), before);
  assert.equal(await count("offer_submission_rejection"), attempts.length);
  assert.equal((await events("offer.rejected")).length, attempts.length);
});

test("accepted revision: new immutable version, new time and registration number, history kept", async () => {
  await resetDb();
  const { opportunityId } = await publish();
  const a = actor();
  const first = body(await submitOffer(a, offerBody(opportunityId, "1100", "20"), at(MID)));
  const second = body(await submitOffer(a, offerBody(opportunityId, "1150", "25"), at(MID + 500)));
  assert.equal(second.versionNo, 2);
  assert.ok(BigInt(second.registrationNumber as string) > BigInt(first.registrationNumber as string));
  assert.equal(await count("offer"), 1);
  assert.equal(await count("offer_version"), 2);
  await assert.rejects(query("UPDATE offer_version SET unit_price = 1 WHERE version_no = 1"), /append-only/);
  await assert.rejects(query("DELETE FROM offer_version"), /append-only/);
  const mine = await getMyOffer(a.partyId, opportunityId);
  assert.deepEqual(mine.versions.map((v) => [v.versionNo, v.unitPrice, v.quantity, v.effective]), [[2, "1150", "25", true], [1, "1100", "20", false]]);
});

test("concurrency: parallel submissions for one opportunity are applied one by one (D-061)", async () => {
  await resetDb();
  const { opportunityId } = await publish();
  const parties = Array.from({ length: 24 }, () => actor());
  const results = await Promise.all(
    parties.map((p, i) => submitOffer(p, offerBody(opportunityId, String(1050 + 50 * (i % 6)), String(10 + 5 * (i % 4))), at(MID))),
  );
  assert.equal(results.filter((r) => body(r).status === "accepted").length, 24);
  const numbers = results.map((r) => body(r).registrationNumber);
  assert.equal(new Set(numbers).size, 24);
  const ranks = await query<{ rank_position: number }>("SELECT rank_position FROM ranking_entry ORDER BY rank_position");
  assert.deepEqual(ranks.map((r) => r.rank_position), Array.from({ length: 24 }, (_, i) => i + 1));
  const lock = await query<{ lock_version: string }>("SELECT lock_version::text FROM competition_lock");
  assert.equal(lock[0].lock_version, "24");
  const aliases = await query<{ anonymous_alias: string }>("SELECT anonymous_alias FROM opportunity_participant_alias");
  assert.equal(new Set(aliases.map((a) => a.anonymous_alias)).size, 24);
});

test("concurrency: the same participant submitting in parallel still has exactly one offer", async () => {
  await resetDb();
  const { opportunityId } = await publish();
  const a = actor();
  const results = await Promise.all(
    Array.from({ length: 8 }, () => submitOffer(a, offerBody(opportunityId, "1100", "20"), at(MID))),
  );
  assert.equal(results.filter((r) => r.status === 201).length, 1);
  assert.equal(results.filter((r) => body(r).reason === "REVISION_WITHOUT_CHANGE").length, 7);
  assert.equal(await count("offer"), 1);
  assert.equal(await count("offer_version"), 1);
});

test("tie-break in the database: equal score and equal millisecond → smaller registration number first", async () => {
  await resetDb();
  const { opportunityId } = await publish();
  const first = actor();
  const second = actor();
  await submitOffer(first, offerBody(opportunityId, "1100", "20"), at(MID));
  await submitOffer(second, offerBody(opportunityId, "1100", "20"), at(MID));
  const ranking = await getRanking(opportunityId, first.partyId);
  assert.deepEqual(ranking.entries.map((e) => [e.rank, e.mine]), [[1, true], [2, false]]);
  // A later improvement by the second participant is ranked on its new version's values.
  await submitOffer(second, offerBody(opportunityId, "1150", "20"), at(MID + 1));
  assert.deepEqual((await getRanking(opportunityId, first.partyId)).entries.map((e) => e.mine), [false, true]);
});

test("authorization: organizer cannot bid on its own opportunity; rules must be accepted", async () => {
  await resetDb();
  const { opportunityId, organizerPartyId } = await publish();
  const code = (p: Promise<unknown>) => p.then(() => "ok", (e: DomainError) => e.code);
  assert.equal(await code(submitOffer(actor(organizerPartyId), offerBody(opportunityId, "1100", "20"), at(MID))), "ORGANIZER_CANNOT_PARTICIPATE");
  assert.equal(
    await code(submitOffer(actor(), offerBody(opportunityId, "1100", "20", { acceptedRuleVersion: "old" }), at(MID))),
    "RULES_NOT_ACCEPTED",
  );
  assert.equal(await code(submitOffer(actor(), offerBody(randomUUID(), "1100", "20"), at(MID))), "NOT_FOUND");
  assert.equal(await count("offer"), 0);
});

test("confidentiality: ranking and allocation views carry aliases only (D-113)", async () => {
  await resetDb();
  const { opportunityId, organizerPartyId } = await publish();
  const a = actor();
  const b = actor();
  await submitOffer(a, offerBody(opportunityId, "1100", "20"), at(MID));
  await submitOffer(b, offerBody(opportunityId, "1200", "20"), at(MID + 1));
  for (const viewer of [a.partyId, organizerPartyId, randomUUID()]) {
    const text = JSON.stringify(await getRanking(opportunityId, viewer)) + JSON.stringify(await listAllocations(opportunityId, viewer));
    for (const secret of [a.partyId, b.partyId, a.accountId, b.accountId, organizerPartyId]) {
      assert.equal(text.includes(secret), false);
    }
    assert.match(text, /P-00[12]/);
  }
  const other = await getMyOffer(randomUUID(), opportunityId);
  assert.equal(other.offer, null);
  assert.equal(other.versions.length, 0);
});

test("withdrawal: only inside the announced window; ranking is recalculated; no re-entry", async () => {
  await resetDb();
  const { opportunityId } = await publish({ withdrawal_deadline: new Date(START + 600_000).toISOString() });
  const a = actor();
  const b = actor();
  await submitOffer(a, offerBody(opportunityId, "1200", "20"), at(MID));
  await submitOffer(b, offerBody(opportunityId, "1100", "20"), at(MID));
  const late = await withdrawOffer(a, opportunityId, at(START + 600_000)).then(() => "ok", (e: DomainError) => e.code);
  assert.equal(late, "WITHDRAWAL_WINDOW_CLOSED");
  await withdrawOffer(a, opportunityId, at(START + 599_999));
  const ranking = await getRanking(opportunityId, b.partyId);
  assert.deepEqual(ranking.entries.map((e) => [e.rank, e.mine]), [[1, true]]);
  assert.equal(await count("offer_version"), 2); // history kept
  assert.equal(body(await submitOffer(a, offerBody(opportunityId, "1300", "20"), at(MID + 5))).reason, "OFFER_NOT_ACTIVE");

  await resetDb();
  const none = await publish();
  const c = actor();
  await submitOffer(c, offerBody(none.opportunityId, "1200", "20"), at(MID));
  assert.equal(await withdrawOffer(c, none.opportunityId, at(MID + 1)).then(() => "ok", (e: DomainError) => e.code), "WITHDRAWAL_WINDOW_CLOSED");
});

test("automatic bidding: first check one interval after enabling, price-only revision, real first rank (D-004, §6)", async () => {
  await resetDb();
  await setConfig({ "autobid.default_interval_seconds": 30 });
  const { opportunityId } = await publish();
  const me = actor();
  const rival = actor();
  await submitOffer(me, offerBody(opportunityId, "1100", "40"), at(MID));
  await submitOffer(rival, offerBody(opportunityId, "1300", "40"), at(MID + 1));
  const configured = await configureAutoBid(me, { opportunityId, limitPrice: "2000" }, at(MID + 1000));
  assert.equal(configured.nextCheckAt, new Date(MID + 31_000).toISOString());
  assert.equal(await count("offer_version"), 2); // enabling submits nothing

  const job = await lease(AUTOBID_JOB, opportunityId);
  await runAutoBidCheck(job, "w1", at(MID + 31_000));
  const mine = await getMyOffer(me.partyId, opportunityId);
  // 1300 would tie and lose on time; 1350 is the smallest price that ranks first.
  assert.deepEqual([mine.versions[0].unitPrice, mine.versions[0].quantity, mine.versions[0].automatic], ["1350", "40", true]);
  assert.equal(mine.offer!.rank, 1);
  assert.equal(mine.automaticBidding!.nextCheckAt, new Date(MID + 61_000).toISOString());

  // Already first: the next check submits nothing and reschedules.
  await runAutoBidCheck(await lease(AUTOBID_JOB, opportunityId), "w1", at(MID + 61_000));
  assert.equal(await count("offer_version"), 3);
});

test("automatic bidding: stops with a notification when no price within the limit ranks first (§6.6)", async () => {
  await resetDb();
  const { opportunityId } = await publish();
  const me = actor();
  await submitOffer(me, offerBody(opportunityId, "1100", "40"), at(MID));
  await submitOffer(actor(), offerBody(opportunityId, "1500", "40"), at(MID + 1));
  await configureAutoBid(me, { opportunityId, limitPrice: "1500", intervalSeconds: 10 }, at(MID + 1000));
  await runAutoBidCheck(await lease(AUTOBID_JOB, opportunityId), "w1", at(MID + 11_000));
  const mine = await getMyOffer(me.partyId, opportunityId);
  assert.deepEqual([mine.automaticBidding!.status, mine.automaticBidding!.stopReason], ["exhausted", "no_first_rank_price"]);
  assert.equal(mine.versions[0].unitPrice, "1100"); // the current offer stays valid
  assert.equal(mine.offer!.status, "active");
  assert.equal((await events("offer.autobid_stopped")).length, 1);
  assert.equal(await count("scheduled_job WHERE job_type = $1 AND status = 'pending'", [AUTOBID_JOB]), 0);
});

test("automatic bidding: reconfiguring restarts the interval and makes the old check stale (§6.7)", async () => {
  await resetDb();
  const { opportunityId } = await publish();
  const me = actor();
  await submitOffer(me, offerBody(opportunityId, "1100", "40"), at(MID));
  await submitOffer(actor(), offerBody(opportunityId, "1300", "40"), at(MID + 1));
  await configureAutoBid(me, { opportunityId, limitPrice: "2000", intervalSeconds: 10 }, at(MID + 1000));
  const stale = await lease(AUTOBID_JOB, opportunityId);
  await configureAutoBid(me, { opportunityId, limitPrice: "2000", intervalSeconds: 60 }, at(MID + 5000));
  await runAutoBidCheck(stale, "w1", at(MID + 11_000));
  assert.equal(await count("offer_version"), 2);
  const pending = await query<{ run_at: Date }>("SELECT run_at FROM scheduled_job WHERE job_type = $1 AND status = 'pending'", [AUTOBID_JOB]);
  assert.deepEqual(pending.map((p) => p.run_at.getTime()), [MID + 65_000]);

  await stopAutoBid(me, opportunityId);
  assert.equal(await count("scheduled_job WHERE job_type = $1 AND status = 'pending'", [AUTOBID_JOB]), 0);
  assert.equal((await getMyOffer(me.partyId, opportunityId)).offer!.status, "active");
});

test("automatic bidding: a worker that lost its lease cannot apply the check twice (D-082)", async () => {
  await resetDb();
  const { opportunityId } = await publish();
  const me = actor();
  await submitOffer(me, offerBody(opportunityId, "1100", "40"), at(MID));
  await submitOffer(actor(), offerBody(opportunityId, "1300", "40"), at(MID + 1));
  await configureAutoBid(me, { opportunityId, limitPrice: "2000", intervalSeconds: 10 }, at(MID + 1000));
  const job = await lease(AUTOBID_JOB, opportunityId, "w1");
  // The lease expires and a second worker takes the same job.
  await query("UPDATE scheduled_job SET lease_owner = 'w2' WHERE job_id = $1", [job.jobId]);
  await assert.rejects(runAutoBidCheck(job, "w1", at(MID + 11_000)), /Lease lost/);
  assert.equal(await count("offer_version"), 2);
  await runAutoBidCheck(job, "w2", at(MID + 11_000));
  assert.equal(await count("offer_version"), 3);
  await assert.rejects(runAutoBidCheck(job, "w2", at(MID + 11_000)), /Lease lost/);
  assert.equal(await count("offer_version"), 3);
});

test("automatic bidding TD-014: a check on a competition that is not activated submits nothing and comes back; after the activation the next check bids", async () => {
  await resetDb();
  await setConfig({ "autobid.default_interval_seconds": 30 });
  const { opportunityId } = await publish();
  const me = actor();
  await submitOffer(me, offerBody(opportunityId, "1100", "40"), at(MID));
  await submitOffer(actor(), offerBody(opportunityId, "1300", "40"), at(MID + 1));
  await configureAutoBid(me, { opportunityId, limitPrice: "2000" }, at(MID + 1000));
  // No offer can exist before the activation, so the state is set directly: an instruction and offers
  // in a competition whose activation is missing. Only the guard of the check is under test here.
  await query("UPDATE competition_opportunity SET activated_at = NULL WHERE opportunity_id = $1", [opportunityId]);

  await runAutoBidCheck(await lease(AUTOBID_JOB, opportunityId), "w1", at(MID + 31_000));
  assert.equal(await count("offer_version"), 2);
  const waiting = (await getMyOffer(me.partyId, opportunityId)).automaticBidding!;
  assert.deepEqual([waiting.status, waiting.nextCheckAt], ["active", new Date(MID + 61_000).toISOString()]);
  assert.equal(await count("scheduled_job WHERE job_type = $1 AND status = 'pending'", [AUTOBID_JOB]), 1);

  // Activated: the check that was scheduled meanwhile bids as usual.
  await activate(opportunityId, START);
  await runAutoBidCheck(await lease(AUTOBID_JOB, opportunityId), "w1", at(MID + 61_000));
  const mine = await getMyOffer(me.partyId, opportunityId);
  assert.deepEqual([mine.versions[0].unitPrice, mine.versions[0].automatic, mine.offer!.rank], ["1350", true, 1]);
});

test("automatic bidding: checks submit nothing outside the window", async () => {
  await resetDb();
  const { opportunityId } = await publish();
  const me = actor();
  await submitOffer(me, offerBody(opportunityId, "1100", "40"), at(END - 5000));
  await submitOffer(actor(), offerBody(opportunityId, "1300", "40"), at(END - 4000));
  await configureAutoBid(me, { opportunityId, limitPrice: "2000", intervalSeconds: 10 }, at(END - 3000));
  await runAutoBidCheck(await lease(AUTOBID_JOB, opportunityId), "w1", at(END));
  assert.equal(await count("offer_version"), 2);
  assert.equal((await getMyOffer(me.partyId, opportunityId)).automaticBidding!.status, "stopped");
});

test("jobs D-082: one worker per job; an expired lease is recovered", async () => {
  await resetDb();
  await query(
    `INSERT INTO scheduled_job (job_id, job_type, run_at, status, created_at, updated_at)
     SELECT gen_random_uuid(), 'lease_test', clock_timestamp() - interval '1 second', 'pending', clock_timestamp(), clock_timestamp()
       FROM generate_series(1, 5)`,
  );
  const claims = await Promise.all(Array.from({ length: 12 }, (_, i) => claimDueJob(`w${i}`, ["lease_test"], 60)));
  const got = claims.filter(Boolean);
  assert.equal(got.length, 5);
  assert.equal(new Set(got.map((j) => j!.jobId)).size, 5);
  assert.equal(await claimDueJob("late", ["lease_test"], 60), null);
  await query("UPDATE scheduled_job SET lease_expires_at = clock_timestamp() - interval '1 second' WHERE job_id = $1", [got[0]!.jobId]);
  const recovered = await claimDueJob("rescuer", ["lease_test"], 60);
  assert.equal(recovered?.jobId, got[0]!.jobId);
  assert.equal(await completeJob(getPool(), got[0]!.jobId, "w0"), false);
});

test("outbox: events publish in order, a broker failure keeps the rest pending, nothing is lost", async () => {
  await resetDb();
  const aggregate = randomUUID();
  for (let i = 1; i <= 4; i++) {
    await enqueueEvent(getPool(), { eventType: "t.event", aggregateId: aggregate, payload: { i } });
  }
  const sent: number[] = [];
  let failAt = 3;
  const publisher = async (envelope: Envelope) => {
    if ((envelope.payload.i as number) === failAt) throw new Error("broker down");
    sent.push(envelope.payload.i as number);
  };
  // The two events before the failure are sent and stay sent; the failure itself is thrown.
  await assert.rejects(publishPending(publisher), /broker down/);
  assert.deepEqual(sent, [1, 2]);
  assert.equal(await count("outbox_message WHERE status = 'pending'"), 2);
  failAt = -1;
  assert.equal(await publishPending(publisher), 2);
  assert.deepEqual(sent, [1, 2, 3, 4]);
  assert.equal(await publishPending(publisher), 0);
});

test("automatic bidding D-158: default 120 s, minimum 60 s at the exact boundary, no upper cap, refused without a published minimum", async () => {
  await resetDb();
  await setConfig({ "autobid.default_interval_seconds": 120, "autobid.min_interval_seconds": 60 });
  const { opportunityId } = await publish();
  const me = actor();
  await submitOffer(me, offerBody(opportunityId, "1100", "40"), at(MID));
  const code = (interval: unknown) =>
    configureAutoBid(me, { opportunityId, limitPrice: "2000", intervalSeconds: interval as number }, at(MID + 1000)).then(() => "ok", (e: DomainError) => e.code);
  assert.equal(await code(59), "INTERVAL_BELOW_MINIMUM");
  assert.equal(await code(60), "ok");
  assert.equal(await code(86_401), "ok"); // the undocumented 86,400 s cap is gone
  // The storage range is the only upper bound: its last value is taken and gives a valid next check, the next one is refused cleanly.
  assert.equal(await code(2_147_483_647), "ok");
  assert.equal(await count("automatic_bid_instruction WHERE opportunity_id = $1 AND interval_seconds = 2147483647 AND next_check_at > updated_at + interval '60 years'", [opportunityId]), 1);
  assert.equal(await code(2_147_483_648), "VALIDATION_FAILED");
  assert.equal(await code(0), "VALIDATION_FAILED");
  assert.equal(await code(60.5), "VALIDATION_FAILED");
  assert.equal(await code(undefined), "ok");
  const stored = await query<{ interval_seconds: number }>("SELECT interval_seconds FROM automatic_bid_instruction WHERE opportunity_id = $1", [opportunityId]);
  assert.equal(stored[0].interval_seconds, 120);

  await query("DELETE FROM config_local_read_model WHERE setting_key = 'autobid.min_interval_seconds'");
  assert.equal(await code(600), "CONFIGURATION_UNAVAILABLE");
});
