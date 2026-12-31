import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { configureAutoBid, runAutoBidCheck } from "../../src/competition/autobid";
import { END_JOB, runCompetitionEnd } from "../../src/competition/closure";
import { AUTOBID_JOB, submitOffer, withdrawOffer } from "../../src/competition/offers";
import { applyPartyRestrictionEvent, comparePartyRestrictions, type PartyRestriction } from "../../src/competition/party-restriction";
import { getCompetitionState, listMyOffers, monitorCompetition, monitorCompetitions } from "../../src/competition/queries";
import { lockOrganizers } from "../../src/competition/store";
import { getPool, query } from "../../src/infra/db";
import type { DomainError } from "../../src/infra/errors";
import { test } from "../harness";
import { activate, actor, at, count, DEFAULT_CONFIG, END, events, lease, offerBody, publish, resetDb, setConfig, START } from "./helpers";

/**
 * Freeze of a competition for its organizer's revoked identity verification (D-238, D-242, D-243,
 * D-256) and the wait at the end while the organizer's restriction is not known. PostgreSQL, the
 * transactions and the jobs are the real ones. Identity's events and snapshots are stated by the
 * tests: SIMULATED. The resumption (D-255) and the deadline pauses are not built and not tested here.
 */
const MID = START + 60_000;
const SINCE = "2026-11-30T09:00:00.000Z";
const revoked = (partyId: string, revision = 1, since = SINCE): PartyRestriction =>
  ({ party_id: partyId, restricted: true, causes: [{ cause: "verification_revoked", since }], revision, occurred_at: since });
const expired = (partyId: string, revision = 1): PartyRestriction =>
  ({ party_id: partyId, restricted: true, causes: [{ cause: "passport_expired", since: SINCE }], revision, occurred_at: SINCE });
const clear = (partyId: string, revision: number): PartyRestriction => ({ party_id: partyId, restricted: false, causes: [], revision, occurred_at: SINCE });
const known = (parties: PartyRestriction[]) => comparePartyRestrictions(async () => ({ snapshotAt: new Date().toISOString(), parties }), at(MID));
const code = (attempt: Promise<unknown>) => attempt.then(() => "ok", (e: DomainError) => e.code);
const row = (opportunityId: string) =>
  query<{ phase: string; frozen: boolean; freeze_cause: string | null; outcome: string | null; outcome_reason: string | null; deferred: boolean; end_deferral_reason: string | null; end_time: Date }>(
    `SELECT phase, frozen_at IS NOT NULL AS frozen, freeze_cause, outcome, outcome_reason, end_deferred_at IS NOT NULL AS deferred, end_deferral_reason, end_time
       FROM competition_opportunity WHERE opportunity_id = $1`, [opportunityId]).then((rows) => rows[0]);
const history = (opportunityId: string) =>
  query<{ kind: string; reason: string }>("SELECT kind, reason FROM competition_freeze_record WHERE opportunity_id = $1 ORDER BY record_id", [opportunityId])
    .then((rows) => rows.map((r) => `${r.kind}:${r.reason}`));
const ranking = (opportunityId: string) =>
  query("SELECT participant_party_id, offer_version_id, rank_position FROM ranking_entry WHERE opportunity_id = $1 ORDER BY rank_position", [opportunityId]);
async function fresh() {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  await query("TRUNCATE party_restriction");
  await query("UPDATE party_restriction_sync SET compared_at = NULL, last_attempt_at = NULL, last_error = NULL, unreadable_event_at = NULL");
}
/** As `withSync("true", ...)`, for work that overlaps other work: the switch is restored only when no such work is left. */
let held = 0;
let heldSaved: string | undefined;
async function withSyncHeld<T>(work: () => Promise<T>): Promise<T> {
  if (held === 0) heldSaved = process.env.PARTY_RESTRICTION_SYNC_ENABLED;
  held += 1;
  process.env.PARTY_RESTRICTION_SYNC_ENABLED = "true";
  try {
    return await work();
  } finally {
    held -= 1;
    if (held === 0) {
      if (heldSaved === undefined) delete process.env.PARTY_RESTRICTION_SYNC_ENABLED; else process.env.PARTY_RESTRICTION_SYNC_ENABLED = heldSaved;
    }
  }
}
async function withSync<T>(value: string | undefined, work: () => Promise<T>): Promise<T> {
  const saved = process.env.PARTY_RESTRICTION_SYNC_ENABLED;
  if (value === undefined) delete process.env.PARTY_RESTRICTION_SYNC_ENABLED; else process.env.PARTY_RESTRICTION_SYNC_ENABLED = value;
  try {
    return await work();
  } finally {
    if (saved === undefined) delete process.env.PARTY_RESTRICTION_SYNC_ENABLED; else process.env.PARTY_RESTRICTION_SYNC_ENABLED = saved;
  }
}
const endJob = async (opportunityId: string, ms: number) => runCompetitionEnd(await lease(END_JOB, opportunityId), "w1", at(ms));

test("freeze D-238: a revoked organizer freezes its active competition at once; an expired passport or another organizer's revocation freezes nothing", async () => {
  await fresh();
  const mine = await publish();
  const other = await publish();
  const bidder = actor();
  assert.equal(((await submitOffer(bidder, offerBody(mine.opportunityId, "1300", "40"), at(MID))).body as { status: string }).status, "accepted");
  const before = await ranking(mine.opportunityId);

  // Passport expiry alone: the competition goes on (D-229).
  await applyPartyRestrictionEvent(expired(mine.organizerPartyId, 1), at(MID + 1000));
  assert.deepEqual([(await row(mine.opportunityId)).frozen, (await events("competition.frozen")).length], [false, 0]);

  // Revocation: frozen in the transaction of the state, and announced without the organizer or the reason.
  await applyPartyRestrictionEvent({ ...revoked(mine.organizerPartyId, 2), causes: [{ cause: "passport_expired", since: SINCE }, { cause: "verification_revoked", since: SINCE }] }, at(MID + 2000));
  assert.deepEqual([await row(mine.opportunityId)].map((r) => [r.phase, r.frozen, r.freeze_cause]), [["open", true, "verification_revoked"]]);
  assert.deepEqual((await row(other.opportunityId)).frozen, false);
  const announced = await events("competition.frozen");
  assert.deepEqual(announced, [{ opportunity_id: mine.opportunityId, frozen_at: new Date(MID + 2000).toISOString(), end_time: new Date(END).toISOString() }]);
  assert.deepEqual(await history(mine.opportunityId), ["frozen:verification_revoked"]);

  // While frozen: no new offer, no revision, no withdrawal, no automatic bidding. Each refusal changes nothing.
  const newcomer = actor();
  const refusedNew = await submitOffer(newcomer, offerBody(mine.opportunityId, "1400", "40"), at(MID + 3000));
  const refusedRevision = await submitOffer(bidder, offerBody(mine.opportunityId, "1400", "40"), at(MID + 3001));
  assert.deepEqual([refusedNew, refusedRevision].map((r) => [r.status, (r.body as { reason?: string }).reason]), [[422, "COMPETITION_FROZEN"], [422, "COMPETITION_FROZEN"]]);
  assert.equal(await count("offer_submission_rejection WHERE reason_code = 'COMPETITION_FROZEN'"), 2);
  assert.equal(await code(withdrawOffer(bidder, mine.opportunityId, at(MID + 3002))), "COMPETITION_FROZEN");
  assert.equal(await code(configureAutoBid(bidder, { opportunityId: mine.opportunityId, limitPrice: "2000" }, at(MID + 3003))), "COMPETITION_FROZEN");
  assert.deepEqual(await ranking(mine.opportunityId), before);
  assert.equal(await count("offer WHERE opportunity_id = $1 AND status = 'active'", [mine.opportunityId]), 1);
  // The other competition is untouched and takes offers.
  assert.equal(((await submitOffer(newcomer, offerBody(other.opportunityId, "1300", "40"), at(MID + 3004))).body as { status: string }).status, "accepted");

  // A clearance never ends a freeze (D-255 item 5), and a repeated event freezes nothing twice.
  await applyPartyRestrictionEvent(clear(mine.organizerPartyId, 3), at(MID + 4000));
  await applyPartyRestrictionEvent(revoked(mine.organizerPartyId, 4), at(MID + 5000));
  assert.deepEqual([(await row(mine.opportunityId)).frozen, (await events("competition.frozen")).length, await history(mine.opportunityId)], [true, 1, ["frozen:verification_revoked"]]);
  // What an administrator's monitoring reads: paused, and no offers taken, whatever the clock says of the window.
  const monitored = await monitorCompetition(mine.opportunityId);
  assert.deepEqual([monitored.paused, monitored.acceptsOffers], [true, false]);
  assert.deepEqual((await monitorCompetitions({ limit: undefined, cursor: undefined })).items.map((i) => [i.opportunityId, i.paused]).sort(),
    [[mine.opportunityId, true], [other.opportunityId, false]].sort());
  assert.deepEqual((await listMyOffers(bidder.partyId, { limit: undefined, cursor: undefined })).items.map((i) => [i.opportunityId, i.paused]), [[mine.opportunityId, true]]);
  assert.deepEqual((await listMyOffers(newcomer.partyId, { limit: undefined, cursor: undefined })).items.map((i) => i.paused), [false]);
  // What a viewer reads: paused, and not why.
  assert.deepEqual([(await getCompetitionState(mine.opportunityId, bidder.partyId, true)).paused, (await getCompetitionState(other.opportunityId, bidder.partyId, true)).paused], [true, false]);
});

test("freeze D-243: a frozen competition that reaches its original end is cancelled without winners, with its offers kept, whatever is known of the organizer then", async () => {
  await fresh();
  const c = await publish();
  const bidder = actor();
  await submitOffer(bidder, offerBody(c.opportunityId, "1300", "100"), at(MID));
  const before = await ranking(c.opportunityId);
  await applyPartyRestrictionEvent(revoked(c.organizerPartyId), at(MID + 1000));
  // The organizer is cleared before the end, and the copy is not even known at the end: neither matters.
  await applyPartyRestrictionEvent(clear(c.organizerPartyId, 2), at(MID + 2000));
  await withSync("true", () => endJob(c.opportunityId, END));

  const after = await row(c.opportunityId);
  assert.deepEqual([after.phase, after.outcome, after.outcome_reason, after.end_time.toISOString()], ["cancelled", null, "frozen_at_original_end", new Date(END).toISOString()]);
  assert.deepEqual([await count("allocation"), await count("competition_closure_record"), await count("fee_debt"), await count("invoice")], [0, 0, 0, 0]);
  assert.deepEqual([await ranking(c.opportunityId), await count("offer WHERE status = 'active'")], [before, 1]);
  assert.deepEqual((await events("competition.cancelled_while_frozen")).map((e) => [e.opportunity_id, e.cancelled_at, e.reason]), [[c.opportunityId, new Date(END).toISOString(), "frozen_at_original_end"]]);
  assert.deepEqual([(await events("competition.allocation_started")).length, (await events("competition.closed_no_winner")).length], [0, 0]);
  assert.deepEqual(await history(c.opportunityId), ["frozen:verification_revoked", "cancelled_at_end:frozen_at_original_end"]);
  // A cancelled competition takes nothing.
  const late = await submitOffer(actor(), offerBody(c.opportunityId, "1400", "40"), at(END + 1));
  assert.notEqual((late.body as { status?: string }).status, "accepted");
});

test("end of a competition while the organizer's restriction is not known: winners are not selected, nothing stored changes, the wait is on record, and the end runs once it is known", async () => {
  await fresh();
  const c = await publish();
  const bidder = actor();
  await submitOffer(bidder, offerBody(c.opportunityId, "1300", "100"), at(MID));

  await withSync("true", async () => {
    // No comparison yet: unknown. The end waits, twice, and is recorded once.
    await endJob(c.opportunityId, END);
    await endJob(c.opportunityId, END + 60_000);
    let now = await row(c.opportunityId);
    assert.deepEqual([now.phase, now.outcome, now.deferred, now.end_deferral_reason, now.end_time.toISOString()], ["open", null, true, "party_restriction_unknown", new Date(END).toISOString()]);
    assert.deepEqual([await count("allocation"), await history(c.opportunityId)], [0, ["end_deferred:party_restriction_unknown"]]);
    // The window is over all the same: no offer is admitted while the end waits.
    assert.notEqual(((await submitOffer(actor(), offerBody(c.opportunityId, "1400", "40"), at(END + 61_000))).body as { status?: string }).status, "accepted");

    // Known, with a cause this service has no rule for: still no winners, and the reason is its own.
    assert.equal((await known([{ party_id: c.organizerPartyId, restricted: true, causes: [{ cause: "something_new", since: SINCE }], revision: 1, occurred_at: SINCE }])).ok, true);
    await endJob(c.opportunityId, END + 120_000);
    now = await row(c.opportunityId);
    assert.deepEqual([now.phase, now.end_deferral_reason, await count("allocation")], ["open", "party_restriction_cause_without_rule", 0]);

    // Known and clear: the end runs as it always does, and the wait is closed on record.
    assert.equal((await known([clear(c.organizerPartyId, 2)])).ok, true);
    await endJob(c.opportunityId, END + 180_000);
    now = await row(c.opportunityId);
    assert.deepEqual([now.phase, now.outcome, now.deferred, await count("allocation")], ["closed", "allocating", false, 1]);
    assert.deepEqual(await history(c.opportunityId), [
      "end_deferred:party_restriction_unknown", "end_deferred:party_restriction_cause_without_rule", "end_deferral_lifted:party_restriction_cause_without_rule",
    ]);
  });
});

test("end of a competition: with the copy switched off nothing reads it; with it on, a revocation that began before the end and was learned too late cancels, one that began after the end does not", async () => {
  await fresh();
  // Switched off: the copy is unknown for ever, and the end runs as before.
  const off = await publish();
  await submitOffer(actor(), offerBody(off.opportunityId, "1300", "100"), at(MID));
  await withSync(undefined, () => endJob(off.opportunityId, END));
  assert.deepEqual([await row(off.opportunityId)].map((r) => [r.phase, r.outcome, r.deferred]), [["closed", "allocating", false]]);
  assert.deepEqual(await history(off.opportunityId), []);

  await fresh();
  const late = await publish();
  const after = await publish();
  for (const c of [late, after]) await submitOffer(actor(), offerBody(c.opportunityId, "1300", "100"), at(MID));
  // Both states are learned after the end, by a comparison (nothing is frozen at or after the end).
  const beforeEnd = new Date(END - 60_000).toISOString();
  const afterEnd = new Date(END + 1).toISOString();
  const learned = await comparePartyRestrictions(async () => ({
    snapshotAt: new Date().toISOString(),
    parties: [
      { party_id: late.organizerPartyId, restricted: true, causes: [{ cause: "verification_revoked", since: beforeEnd }], revision: 1, occurred_at: afterEnd },
      { party_id: after.organizerPartyId, restricted: true, causes: [{ cause: "verification_revoked", since: afterEnd }], revision: 1, occurred_at: afterEnd },
    ],
  }), at(END + 5000));
  assert.deepEqual(learned, { ok: true, changed: 2 });
  assert.deepEqual([(await row(late.opportunityId)).frozen, (await row(after.opportunityId)).frozen], [false, false]);
  await withSync("true", async () => {
    await endJob(late.opportunityId, END + 10_000);
    await endJob(after.opportunityId, END + 10_000);
  });
  assert.deepEqual([await row(late.opportunityId)].map((r) => [r.phase, r.outcome_reason]), [["cancelled", "frozen_at_original_end"]]);
  assert.deepEqual(await history(late.opportunityId), ["cancelled_at_end:frozen_at_original_end"]);
  assert.deepEqual([await row(after.opportunityId)].map((r) => [r.phase, r.outcome]), [["closed", "allocating"]]);
  assert.deepEqual([await count("allocation WHERE opportunity_id = $1", [late.opportunityId]), await count("allocation WHERE opportunity_id = $1", [after.opportunityId])], [0, 1]);
});

test("freeze D-242: an automatic check submits nothing while the competition is frozen and keeps its place", async () => {
  await fresh();
  const c = await publish();
  const [low, high] = [actor(), actor()];
  await submitOffer(low, offerBody(c.opportunityId, "1100", "100"), at(MID));
  await submitOffer(high, offerBody(c.opportunityId, "1300", "100"), at(MID + 1));
  await configureAutoBid(low, { opportunityId: c.opportunityId, limitPrice: "2000" }, at(MID + 1000));
  const before = await ranking(c.opportunityId);
  await applyPartyRestrictionEvent(revoked(c.organizerPartyId), at(MID + 2000));

  // Outranked and within its limit: without the freeze this check would raise the offer.
  await runAutoBidCheck(await lease(AUTOBID_JOB, c.opportunityId), "w1", at(MID + 121_000));
  assert.deepEqual(await ranking(c.opportunityId), before);
  assert.equal(await count("offer_version v JOIN offer o ON o.offer_id = v.offer_id WHERE o.participant_party_id = $1", [low.partyId]), 1);
  assert.equal(await count("offer_submission_rejection"), 0);
  // The instruction is kept and looks again later.
  assert.equal(await count("automatic_bid_instruction WHERE opportunity_id = $1 AND status = 'active'", [c.opportunityId]), 1);
  assert.equal(await count("scheduled_job WHERE job_type = $1 AND aggregate_id = $2 AND status = 'pending'", [AUTOBID_JOB, c.opportunityId]), 1);
});

test("freeze D-238: a competition activated while its organizer is known to be revoked is frozen from its first moment; with the copy switched off or unknown it is not", async () => {
  await fresh();
  // The activation reads the real clock, so these competitions lie far ahead of any run.
  const window = { start_time: "2031-03-01T10:00:00.000Z", end_time: "2031-03-01T11:00:00.000Z" };
  const startMs = Date.parse(window.start_time);
  const [on, off, unknown] = [await publish(window, false), await publish(window, false), await publish(window, false)];

  // Copy unknown: nothing is frozen on an old record.
  await applyPartyRestrictionEvent(revoked(unknown.organizerPartyId));
  await withSync("true", () => activate(unknown.opportunityId, startMs));
  assert.equal((await row(unknown.opportunityId)).frozen, false);

  // Known (the two not yet activated are not active, so the comparison freezes neither; the third is frozen by it).
  assert.equal((await comparePartyRestrictions(async () => ({
    snapshotAt: new Date().toISOString(),
    parties: [revoked(on.organizerPartyId), revoked(off.organizerPartyId), revoked(unknown.organizerPartyId)],
  }))).ok, true);
  assert.deepEqual([(await row(on.opportunityId)).frozen, (await row(off.opportunityId)).frozen, (await row(unknown.opportunityId)).frozen], [false, false, true]);

  await withSync(undefined, () => activate(off.opportunityId, startMs));
  await withSync("true", () => activate(on.opportunityId, startMs));
  assert.deepEqual([(await row(off.opportunityId)).frozen, (await row(on.opportunityId)).frozen], [false, true]);
  assert.deepEqual(await history(on.opportunityId), ["frozen:verification_revoked"]);
  assert.deepEqual((await events("competition.frozen", on.opportunityId)).map((e) => e.end_time), [window.end_time]);
});

const lockVersion = async (opportunityId: string) =>
  Number((await query<{ v: string }>("SELECT lock_version::text AS v FROM competition_lock WHERE opportunity_id = $1", [opportunityId]))[0].v);

test("freeze: the version of the competition moves with the freeze and with the cancellation at its end, and not when nothing is frozen", async () => {
  await fresh();
  const c = await publish();
  await submitOffer(actor(), offerBody(c.opportunityId, "1300", "100"), at(MID));
  const start = await lockVersion(c.opportunityId);
  // An expiry freezes nothing and moves nothing.
  await applyPartyRestrictionEvent(expired(c.organizerPartyId, 1), at(MID + 1000));
  assert.equal(await lockVersion(c.opportunityId), start);
  await applyPartyRestrictionEvent(revoked(c.organizerPartyId, 2), at(MID + 2000));
  assert.deepEqual([(await row(c.opportunityId)).frozen, await lockVersion(c.opportunityId)], [true, start + 1]);
  // The same state again freezes nothing again.
  await applyPartyRestrictionEvent(revoked(c.organizerPartyId, 2), at(MID + 3000));
  assert.equal(await lockVersion(c.opportunityId), start + 1);
  await withSync("true", () => endJob(c.opportunityId, END));
  assert.deepEqual([(await row(c.opportunityId)).phase, await lockVersion(c.opportunityId)], ["cancelled", start + 2]);
});

test("end of a competition: a wait recorded while the copy was kept is closed on record when the end runs with the copy switched off", async () => {
  await fresh();
  const c = await publish();
  await submitOffer(actor(), offerBody(c.opportunityId, "1300", "100"), at(MID));
  await withSync("true", () => endJob(c.opportunityId, END));
  assert.deepEqual([await row(c.opportunityId)].map((r) => [r.phase, r.deferred, r.end_deferral_reason]), [["open", true, "party_restriction_unknown"]]);
  await withSync(undefined, () => endJob(c.opportunityId, END + 60_000));
  assert.deepEqual([await row(c.opportunityId)].map((r) => [r.phase, r.outcome, r.deferred, r.end_deferral_reason]), [["closed", "allocating", false, null]]);
  assert.deepEqual(await history(c.opportunityId), ["end_deferred:party_restriction_unknown", "end_deferral_lifted:party_restriction_unknown"]);
  assert.equal(await count("allocation"), 1);
});

test("freeze D-238: an active competition of a revoked organizer that its activation did not freeze is frozen by the next comparison, and cancelled at its end if the end comes first", async () => {
  await fresh();
  // The activation reads the real clock, so these competitions lie far ahead of any run.
  const window = { start_time: "2031-03-01T10:00:00.000Z", end_time: "2031-03-01T11:00:00.000Z" };
  const startMs = Date.parse(window.start_time);
  const [byComparison, byEnd] = [await publish(window, false), await publish(window, false)];
  const snapshot = async () => ({ snapshotAt: new Date().toISOString(), parties: [revoked(byComparison.organizerPartyId), revoked(byEnd.organizerPartyId)] });
  assert.equal((await comparePartyRestrictions(snapshot)).ok, true);
  // The state an activation leaves behind when it does not see the revocation (here: it does not
  // read the copy): active, organizer known to be revoked, not frozen.
  await withSync(undefined, async () => {
    await activate(byComparison.opportunityId, startMs);
    await activate(byEnd.opportunityId, startMs);
  });
  assert.deepEqual([(await row(byComparison.opportunityId)).frozen, (await row(byEnd.opportunityId)).frozen], [false, false]);

  // Bound one: the end. The revocation began before it, so no winner is selected.
  await withSync("true", () => endJob(byEnd.opportunityId, Date.parse(window.end_time)));
  assert.deepEqual([await row(byEnd.opportunityId)].map((r) => [r.phase, r.outcome, r.outcome_reason]), [["cancelled", null, "frozen_at_original_end"]]);
  // Bound two: the next comparison freezes, though no state changed since the last one.
  assert.equal((await comparePartyRestrictions(snapshot)).ok, true);
  assert.deepEqual([(await row(byComparison.opportunityId)).frozen, await history(byComparison.opportunityId)], [true, ["frozen:verification_revoked"]]);
  assert.equal(await count("allocation"), 0);
});

test("freeze D-238: an activation and a revocation of the same organizer run one after the other, in either order, and the competition ends up frozen", async () => {
  await fresh();
  const window = { start_time: "2031-03-01T10:00:00.000Z", end_time: "2031-03-01T11:00:00.000Z" };
  const startMs = Date.parse(window.start_time);
  // The copy is known and empty: nobody is restricted.
  assert.equal((await comparePartyRestrictions(async () => ({ snapshotAt: new Date().toISOString(), parties: [] }))).ok, true);
  /** Transactions of this database that wait for an advisory lock right now. */
  const waiting = async () => count("pg_locks WHERE locktype = 'advisory' AND NOT granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database())");
  const until = async (n: number) => {
    for (let i = 0; i < 400 && (await waiting()) !== n; i += 1) await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(await waiting(), n, "both paths wait for the organizer's lock");
  };

  for (const first of ["revocation", "activation"] as const) {
    const c = await publish(window, false);
    // A third transaction holds the organizer's lock, so both paths queue behind it in a chosen order.
    const gate = await getPool().connect();
    let done: Promise<unknown>[] = [];
    try {
      await gate.query("BEGIN");
      await lockOrganizers(gate, [c.organizerPartyId]);
      const revocation = () => applyPartyRestrictionEvent(revoked(c.organizerPartyId));
      const activation = () => withSyncHeld(() => activate(c.opportunityId, startMs));
      const [one, two] = first === "revocation" ? [revocation, activation] : [activation, revocation];
      done = [one()];
      await until(1);
      done.push(two());
      await until(2);
      // Neither has changed anything while the lock is held.
      assert.deepEqual([(await row(c.opportunityId)).frozen, await count("party_restriction WHERE party_id = $1", [c.organizerPartyId])], [false, 0]);
      assert.equal((await query<{ a: Date | null }>("SELECT activated_at AS a FROM competition_opportunity WHERE opportunity_id = $1", [c.opportunityId]))[0].a, null);
      await gate.query("COMMIT");
    } catch (err) {
      await gate.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      gate.release();
      await Promise.allSettled(done);
    }
    await Promise.all(done);
    assert.deepEqual([(await row(c.opportunityId)).frozen, await history(c.opportunityId)], [true, ["frozen:verification_revoked"]], first);
    assert.equal((await events("competition.frozen", c.opportunityId)).length, 1, first);
  }
});
