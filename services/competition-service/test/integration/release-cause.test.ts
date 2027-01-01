import assert from "node:assert/strict";
import { END_JOB, runCompetitionEnd } from "../../src/competition/closure";
import { setInvoiceIssuance } from "../../src/competition/invoice-issuance";
import { submitOffer } from "../../src/competition/offers";
import { listReleasedAllocations, recordReleaseCause } from "../../src/competition/release-cause";
import { query } from "../../src/infra/db";
import type { DomainError } from "../../src/infra/errors";
import type { Actor } from "../../src/infra/identity";
import { test } from "../harness";
import { actor, at, count, DEFAULT_CONFIG, END, lapseUnconfirmed, lease, offerBody, publish, resetDb, setConfig, START } from "./helpers";

const MID = START + 60_000;
const HOUR = 3_600_000;
const ADMIN = { operatorId: "super-admin-1", sessionId: "session-1", clientId: "hamsu-admin-competition-finance-command", tokenId: "token-1" };
const EVIDENCE = "CASE-2027-0001";

/** One competition with one offer, ended: one provisional allocation. Released by the end of its window when `released` is set (D-322: nobody declines). */
async function allocation(released: boolean): Promise<{ opportunityId: string; allocationId: string; bidder: Actor }> {
  const published = await publish();
  const bidder = actor();
  const result = await submitOffer(bidder, offerBody(published.opportunityId, "1300", "100"), at(MID));
  assert.equal((result.body as { status?: string }).status, "accepted", JSON.stringify(result.body));
  await runCompetitionEnd(await lease(END_JOB, published.opportunityId), "w1", at(END));
  const allocationId = (await query<{ allocation_id: string }>("SELECT allocation_id FROM allocation WHERE opportunity_id = $1", [published.opportunityId]))[0].allocation_id;
  if (released) await lapseUnconfirmed(published.opportunityId, allocationId, END + HOUR);
  return { opportunityId: published.opportunityId, allocationId, bidder };
}
const code = (work: Promise<unknown>) => work.then(() => "accepted", (e: DomainError) => e.code);
const dispositions = async (allocationId: string) =>
  Object.fromEntries((await listReleasedAllocations({ includeSettled: true })).items.filter((a) => a.allocationId === allocationId)
    .flatMap((a) => a.obligations.map((o) => [o.liableSide, [a.cause, o.disposition]])));
const attachInvoice = (allocationId: string, side: string) => query(
  "UPDATE invoice_obligation SET invoice_id = gen_random_uuid(), reconciled_at = clock_timestamp() WHERE allocation_id = $1 AND liable_side = $2",
  [allocationId, side],
);

test("release cause D-281, D-337: a released allocation starts undetermined and owes no fee whatever the cause; a cause outside the participant also closes the participant's obligation for good", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  await setInvoiceIssuance("super-admin-1", false, at(START));
  const live = await allocation(false);
  const a = await allocation(true);

  // An expiry alone proves no fault: nothing is recorded. Neither obligation is payable (D-337).
  assert.equal(await count("allocation_release_cause"), 0);
  assert.deepEqual(await dispositions(a.allocationId), {
    organizer: ["undetermined", "no_fee_before_disclosure"], winning_participant: ["undetermined", "no_fee_before_disclosure"],
  });
  assert.deepEqual(await dispositions(live.allocationId), {});

  // Refusals change nothing.
  const good = { cause: "participant", reason: "withdrew without a stated ground", evidenceReference: EVIDENCE, expectedCauseId: null as string | null };
  assert.equal(await code(recordReleaseCause(ADMIN, live.allocationId, good)), "ALLOCATION_NOT_RELEASED");
  assert.equal(await code(recordReleaseCause(ADMIN, "6f1c0c6e-0000-4000-8000-0000000000aa", good)), "NOT_FOUND");
  assert.equal(await code(recordReleaseCause(ADMIN, a.allocationId, { ...good, cause: "fault" })), "RELEASE_CAUSE_INVALID");
  assert.equal(await code(recordReleaseCause(ADMIN, a.allocationId, { ...good, reason: "  " })), "REASON_REQUIRED");
  assert.equal(await code(recordReleaseCause(ADMIN, a.allocationId, { cause: "participant", reason: "no evidence named", expectedCauseId: null })), "EVIDENCE_REFERENCE_REQUIRED");
  assert.equal(await code(recordReleaseCause(ADMIN, a.allocationId, { cause: "platform", reason: "no evidence named", evidenceReference: " ", expectedCauseId: null })), "EVIDENCE_REFERENCE_INVALID");
  // The cause last seen must be stated, and must be the one in force.
  const unstated: Record<string, unknown> = { ...good };
  delete unstated.expectedCauseId;
  assert.equal(await code(recordReleaseCause(ADMIN, a.allocationId, unstated as never)), "EXPECTED_CAUSE_REQUIRED");
  assert.equal(await code(recordReleaseCause(ADMIN, a.allocationId, { ...good, expectedCauseId: "not-an-id" })), "EXPECTED_CAUSE_REQUIRED");
  assert.equal(await code(recordReleaseCause(ADMIN, a.allocationId, { ...good, expectedCauseId: "6f1c0c6e-0000-4000-8000-0000000000aa" })), "RELEASE_CAUSE_CHANGED");
  await assert.rejects(recordReleaseCause({ operatorId: "" }, a.allocationId, good), /actor/);
  assert.equal(await count("allocation_release_cause"), 0);

  // Looked at and still open; then the participant's; then, on new evidence, the platform's.
  const open = await recordReleaseCause(ADMIN, a.allocationId, { cause: "undetermined", reason: "waiting for the organizer's statement", expectedCauseId: null }, at(END + 2 * HOUR));
  assert.equal(open.participantObligation, "no_fee_before_disclosure");
  await assert.rejects(attachInvoice(a.allocationId, "winning_participant"), /no fee exists before the mutual disclosure/);
  // A screen that still shows "nothing recorded" decides on an old state: refused, with the cause in force named.
  await assert.rejects(recordReleaseCause(ADMIN, a.allocationId, good), (e: DomainError) => e.code === "RELEASE_CAUSE_CHANGED" && e.getStatus() === 409);
  const own = await recordReleaseCause(ADMIN, a.allocationId, { ...good, expectedCauseId: open.causeId }, at(END + 3 * HOUR));
  assert.equal(own.participantObligation, "no_fee_before_disclosure");
  assert.deepEqual((await dispositions(a.allocationId)).winning_participant, ["participant", "no_fee_before_disclosure"]);
  assert.equal(await count("invoice_obligation_closure"), 0);
  const platform = await recordReleaseCause(ADMIN, a.allocationId, { cause: "platform", reason: "confirmation page was unavailable", evidenceReference: "INC-77", expectedCauseId: open.causeId }, at(END + 4 * HOUR))
    .then(() => { throw new Error("an old screen closed an obligation"); }, (e: DomainError) => { assert.equal(e.code, "RELEASE_CAUSE_CHANGED"); })
    .then(() => recordReleaseCause(ADMIN, a.allocationId, { cause: "platform", reason: "confirmation page was unavailable", evidenceReference: "INC-77", expectedCauseId: own.causeId }, at(END + 4 * HOUR)));
  assert.equal(platform.participantObligation, "closed_without_invoice");
  assert.deepEqual(await dispositions(a.allocationId), {
    organizer: ["platform", "no_fee_before_disclosure"], winning_participant: ["platform", "closed_without_invoice"],
  });

  // Final: no further cause, no invoice for the closed obligation, none for the organizer's.
  assert.equal(await code(recordReleaseCause(ADMIN, a.allocationId, { ...good, expectedCauseId: platform.causeId })), "RELEASE_CAUSE_FINAL");
  await assert.rejects(attachInvoice(a.allocationId, "winning_participant"), /closed obligation takes no invoice/);
  await assert.rejects(attachInvoice(a.allocationId, "organizer"), /no fee exists before the mutual disclosure/);

  // The list shows what the Super Admin decides on: the cause in force, every earlier record with reason and evidence,
  // and both sides of the allocation together.
  const listed = (await listReleasedAllocations()).items;
  assert.deepEqual(listed.map((x) => [x.allocationId, x.cause, x.causeInForce?.causeId, x.causeInForce?.reason, x.causeInForce?.evidenceReference]),
    [[a.allocationId, "platform", platform.causeId, "confirmation page was unavailable", "INC-77"]]);
  assert.deepEqual(listed[0].history.map((h) => [h.cause, h.reason, h.evidenceReference, h.recordedBy]), [
    ["undetermined", "waiting for the organizer's statement", null, "super-admin-1"],
    ["participant", "withdrew without a stated ground", EVIDENCE, "super-admin-1"],
    ["platform", "confirmation page was unavailable", "INC-77", "super-admin-1"],
  ]);
  assert.deepEqual(listed[0].obligations.map((o) => [o.liableSide, o.disposition]), [["organizer", "no_fee_before_disclosure"], ["winning_participant", "closed_without_invoice"]]);

  // Pages are of allocations, without a gap or a repeat; an allocation with nothing left waiting leaves the default list.
  const b = await allocation(true);
  const all = (await listReleasedAllocations({ includeSettled: true })).items.map((x) => x.allocationId);
  const first = await listReleasedAllocations({ includeSettled: true, limit: 1 });
  const second = await listReleasedAllocations({ includeSettled: true, limit: 1, after: first.nextAfter });
  assert.deepEqual([all.length, [...first.items, ...second.items].map((x) => x.allocationId), second.nextAfter, first.items[0].obligations.length], [2, all, null, 2]);
  assert.deepEqual((await listReleasedAllocations()).items.map((x) => x.allocationId).sort(), [a.allocationId, b.allocationId].sort());
  assert.equal((await listReleasedAllocations()).items.find((x) => x.allocationId === b.allocationId)?.causeInForce, null);

  // The history is whole, in order, with who recorded it; no invoice and no amount changed.
  const history = await query<{ cause: string; source: string; actor_id: string; session_id: string; client_id: string; token_id: string; evidence_reference: string | null; recorded_at: Date }>(
    "SELECT cause, source, actor_id, session_id, client_id, token_id, evidence_reference, recorded_at FROM allocation_release_cause ORDER BY cause_seq",
  );
  assert.deepEqual(history.map((h) => [h.cause, h.evidence_reference, h.recorded_at.getTime() - END]), [["undetermined", null, 2 * HOUR], ["participant", EVIDENCE, 3 * HOUR], ["platform", "INC-77", 4 * HOUR]]);
  assert.deepEqual([...new Set(history.map((h) => [h.source, h.actor_id, h.session_id, h.client_id, h.token_id].join("|")))], ["administrator|super-admin-1|session-1|hamsu-admin-competition-finance-command|token-1"]);
  assert.deepEqual(
    await query("SELECT c.actor_id, r.cause FROM invoice_obligation_closure c JOIN allocation_release_cause r ON r.cause_id = c.cause_id"),
    [{ actor_id: "super-admin-1", cause: "platform" }],
  );
  assert.deepEqual([await count("invoice"), await count("invoice_obligation"), await count("invoice_obligation WHERE invoice_id IS NOT NULL")], [0, 6, 0]);
});

test("release cause D-281: the database refuses what the code would not do", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  await setInvoiceIssuance("super-admin-1", false, at(START));
  const live = await allocation(false);
  const a = await allocation(true);
  const insertCause = (allocationId: string, cause: string, source = "administrator") => query<{ cause_id: string }>(
    `INSERT INTO allocation_release_cause (cause_id, allocation_id, cause, source, reason, evidence_reference, actor_id, recorded_at)
     VALUES (gen_random_uuid(), $1, $2, $3, 'direct insert', 'X-1', 'someone', clock_timestamp()) RETURNING cause_id`,
    [allocationId, cause, source],
  );
  const close = (allocationId: string, side: string, causeId: string) => query(
    `INSERT INTO invoice_obligation_closure (obligation_id, cause_id, actor_id, closed_at)
     SELECT obligation_id, $3, 'someone', clock_timestamp() FROM invoice_obligation WHERE allocation_id = $1 AND liable_side = $2`,
    [allocationId, side, causeId],
  );
  await assert.rejects(insertCause(live.allocationId, "platform"), /released allocation only/);
  await assert.rejects(insertCause(a.allocationId, "platform", "system"), /check constraint/);
  await assert.rejects(insertCause(a.allocationId, "guilty"), /check constraint/);
  // A decided cause without evidence is refused by the table itself.
  await assert.rejects(
    query(
      `INSERT INTO allocation_release_cause (cause_id, allocation_id, cause, source, reason, actor_id, recorded_at)
       VALUES (gen_random_uuid(), $1, 'platform', 'administrator', 'direct insert', 'someone', clock_timestamp())`,
      [a.allocationId],
    ),
    /check constraint/,
  );

  // A closure needs the cause in force, outside the participant, and the participant's obligation.
  const own = (await insertCause(a.allocationId, "participant"))[0].cause_id;
  await assert.rejects(close(a.allocationId, "winning_participant", own), /cause in force/);
  const outside = (await insertCause(a.allocationId, "outside"))[0].cause_id;
  await assert.rejects(close(a.allocationId, "winning_participant", own), /cause in force/);
  await assert.rejects(close(a.allocationId, "organizer", outside), /only the participant's obligation/);
  await close(a.allocationId, "winning_participant", outside);
  await assert.rejects(insertCause(a.allocationId, "participant"), /release cause of this allocation is final/);

  for (const table of ["allocation_release_cause", "invoice_obligation_closure"]) {
    await assert.rejects(query(`UPDATE ${table} SET actor_id = 'x'`), /cannot be changed or removed/, table);
    await assert.rejects(query(`DELETE FROM ${table}`), /cannot be changed or removed/, table);
    await assert.rejects(query(`TRUNCATE ${table} CASCADE`), /cannot be truncated/, table);
  }
  assert.deepEqual([await count("allocation_release_cause"), await count("invoice_obligation_closure")], [2, 1]);
});

test("no fee before disclosure D-337: with issuance enabled a released allocation has no invoice either; the items held under the earlier rule are marked for review and nothing stored changes", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  await setInvoiceIssuance("super-admin-1", true, at(START));
  const inForce = (await query<{ in_force_from: Date }>("SELECT in_force_from FROM fee_rule_start WHERE rule = 'no_fee_before_disclosure'"))[0].in_force_from;
  try {
    // The rule is in force before these releases: nothing is marked.
    await query("UPDATE fee_rule_start SET in_force_from = $1", [new Date(START).toISOString()]);
    const a = await allocation(true);
    const b = await allocation(true);
    assert.deepEqual([await count("invoice"), await count("invoice_obligation"), await count("fee_debt")], [0, 4, 0]);
    assert.deepEqual(await dispositions(a.allocationId), {
      organizer: ["undetermined", "no_fee_before_disclosure"], winning_participant: ["undetermined", "no_fee_before_disclosure"],
    });
    assert.deepEqual((await listReleasedAllocations()).items.map((x) => x.underEarlierRule), [null, null]);
    assert.deepEqual((await listReleasedAllocations({ earlierRuleOnly: true })).items, []);
    // A cause is still recorded, with its history; it decides no fee.
    const own = await recordReleaseCause(ADMIN, a.allocationId, { cause: "participant", reason: "stayed silent after a reminder", evidenceReference: EVIDENCE, expectedCauseId: null });
    assert.equal(own.participantObligation, "no_fee_before_disclosure");

    // The same rows as they are on a database where the releases came before the rule: held under the earlier rule.
    const stored = () => query("SELECT * FROM invoice_obligation ORDER BY obligation_id");
    const before = await stored();
    await query("UPDATE fee_rule_start SET in_force_from = $1", [new Date(END + 1000 * HOUR).toISOString()]);
    const marked = (await listReleasedAllocations()).items;
    assert.deepEqual(marked.map((x) => [x.allocationId, x.cause, x.underEarlierRule]).sort(), [[a.allocationId, "participant", "kept_payable"], [b.allocationId, "undetermined", "held"]].sort());
    // Still not payable and never invoiced: the mark is for review only.
    assert.deepEqual(marked.flatMap((x) => x.obligations.map((o) => o.disposition)), Array(4).fill("no_fee_before_disclosure"));
    assert.deepEqual((await listReleasedAllocations({ earlierRuleOnly: true })).items.map((x) => x.allocationId).sort(), [a.allocationId, b.allocationId].sort());
    // An item whose obligation was closed by a cause outside the participant has one side open: still marked, by that side.
    const closing = await recordReleaseCause(ADMIN, b.allocationId, { cause: "platform", reason: "confirmation page was unavailable", evidenceReference: "INC-78", expectedCauseId: null });
    assert.equal(closing.participantObligation, "closed_without_invoice");
    assert.deepEqual((await listReleasedAllocations({ earlierRuleOnly: true })).items.map((x) => [x.allocationId, x.underEarlierRule]).sort(), [[a.allocationId, "kept_payable"], [b.allocationId, "held"]].sort());
    // Reading changed nothing that is stored, and nothing was invoiced.
    assert.deepEqual(await stored(), before);
    assert.deepEqual([await count("invoice"), await count("invoice_obligation WHERE invoice_id IS NOT NULL"), await count("invoice_obligation_closure")], [0, 0, 1]);
    await assert.rejects(attachInvoice(a.allocationId, "winning_participant"), /no fee exists before the mutual disclosure/);
  } finally {
    await query("UPDATE fee_rule_start SET in_force_from = $1", [inForce.toISOString()]);
  }
});

test("release cause D-362: where only test accounts may act, a cause is recorded only when both parties of the allocation are listed test accounts now", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  await setInvoiceIssuance("super-admin-1", false, at(START));
  const a = await allocation(true);
  const [row] = await query<{ participant_party_id: string; organizer_party_id: string }>(
    `SELECT a.participant_party_id, c.organizer_party_id FROM allocation a JOIN competition_opportunity c ON c.opportunity_id = a.opportunity_id WHERE a.allocation_id = $1`,
    [a.allocationId]);
  const good = { cause: "participant", reason: "withdrew without a stated ground", evidenceReference: EVIDENCE, expectedCauseId: null as string | null };
  const { setPartyTestStandingPort } = await import("../../src/infra/party-test-standing-port");
  const environment = process.env.HAMSU_APP_ENV;
  const asked: string[] = [];
  let listed: Set<string> | "down" = new Set();
  setPartyTestStandingPort({
    async isTestParty(partyId) {
      asked.push(partyId);
      if (listed === "down") throw new Error("identity is down");
      return listed.has(partyId);
    },
  });
  try {
    for (const name of ["stage", undefined, "other"]) {
      if (name === undefined) delete process.env.HAMSU_APP_ENV; else process.env.HAMSU_APP_ENV = name;
      for (const known of [[], [row.participant_party_id], [row.organizer_party_id]]) {
        listed = new Set(known);
        assert.equal(await code(recordReleaseCause(ADMIN, a.allocationId, good)), "SYNTHETIC_ACCOUNT_REQUIRED", `${name} ${known.length}`);
      }
      listed = "down";
      assert.equal(await code(recordReleaseCause(ADMIN, a.allocationId, good)), "SYNTHETIC_STANDING_UNAVAILABLE", String(name));
    }
    assert.deepEqual([await count("allocation_release_cause"), await count("invoice_obligation_closure")], [0, 0]);
    assert.deepEqual([...new Set(asked)].sort(), [row.participant_party_id, row.organizer_party_id].sort());
    // An unknown allocation names no party: nothing is asked.
    asked.length = 0;
    assert.equal(await code(recordReleaseCause(ADMIN, "6f1c0c6e-0000-4000-8000-0000000000aa", good)), "NOT_FOUND");
    assert.equal(asked.length, 0);

    process.env.HAMSU_APP_ENV = "stage";
    listed = new Set([row.participant_party_id, row.organizer_party_id]);
    assert.equal(await code(recordReleaseCause(ADMIN, a.allocationId, good)), "accepted");
    assert.equal(await count("allocation_release_cause"), 1);
  } finally {
    setPartyTestStandingPort(null);
    if (environment === undefined) delete process.env.HAMSU_APP_ENV; else process.env.HAMSU_APP_ENV = environment;
  }
});
