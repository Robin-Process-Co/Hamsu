import assert from "node:assert/strict";
import { declineAllocation, END_JOB, runCompetitionEnd } from "../../src/competition/closure";
import { setInvoiceIssuance } from "../../src/competition/invoice-issuance";
import { submitOffer } from "../../src/competition/offers";
import { listReleasedObligations, recordReleaseCause } from "../../src/competition/release-cause";
import { query } from "../../src/infra/db";
import type { DomainError } from "../../src/infra/errors";
import type { Actor } from "../../src/infra/identity";
import { test } from "../harness";
import { actor, at, count, DEFAULT_CONFIG, END, lease, offerBody, publish, resetDb, setConfig, START } from "./helpers";

const MID = START + 60_000;
const HOUR = 3_600_000;
const ADMIN = { operatorId: "super-admin-1", sessionId: "session-1", clientId: "hamsu-admin-competition-finance-command", tokenId: "token-1" };
const EVIDENCE = "CASE-2027-0001";

/** One competition with one offer, ended: one provisional allocation. Declined when `decline` is set. */
async function allocation(decline: boolean): Promise<{ opportunityId: string; allocationId: string; bidder: Actor }> {
  const published = await publish();
  const bidder = actor();
  const result = await submitOffer(bidder, offerBody(published.opportunityId, "1300", "100"), at(MID));
  assert.equal((result.body as { status?: string }).status, "accepted", JSON.stringify(result.body));
  await runCompetitionEnd(await lease(END_JOB, published.opportunityId), "w1", at(END));
  const allocationId = (await query<{ allocation_id: string }>("SELECT allocation_id FROM allocation WHERE opportunity_id = $1", [published.opportunityId]))[0].allocation_id;
  if (decline) await declineAllocation(bidder, published.opportunityId, allocationId, at(END + HOUR));
  return { opportunityId: published.opportunityId, allocationId, bidder };
}
const code = (work: Promise<unknown>) => work.then(() => "accepted", (e: DomainError) => e.code);
const dispositions = async (allocationId: string) =>
  Object.fromEntries((await listReleasedObligations({ includeSettled: true })).items.filter((o) => o.allocationId === allocationId).map((o) => [o.liableSide, [o.cause, o.disposition]]));
const attachInvoice = (allocationId: string, side: string) => query(
  "UPDATE invoice_obligation SET invoice_id = gen_random_uuid(), reconciled_at = clock_timestamp() WHERE allocation_id = $1 AND liable_side = $2",
  [allocationId, side],
);

test("release cause D-281: a released allocation starts undetermined; the cause decides the participant's obligation; a cause outside the participant closes it for good", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  await setInvoiceIssuance("super-admin-1", false, at(START));
  const live = await allocation(false);
  const a = await allocation(true);

  // A decline alone proves no fault: nothing is recorded, both obligations are held.
  assert.equal(await count("allocation_release_cause"), 0);
  assert.deepEqual(await dispositions(a.allocationId), {
    organizer: ["undetermined", "held_organizer_rule_open"], winning_participant: ["undetermined", "held_undetermined"],
  });
  assert.deepEqual(await dispositions(live.allocationId), {});

  // Refusals change nothing.
  const good = { cause: "participant", reason: "withdrew without a stated ground", evidenceReference: EVIDENCE };
  assert.equal(await code(recordReleaseCause(ADMIN, live.allocationId, good)), "ALLOCATION_NOT_RELEASED");
  assert.equal(await code(recordReleaseCause(ADMIN, "6f1c0c6e-0000-4000-8000-0000000000aa", good)), "NOT_FOUND");
  assert.equal(await code(recordReleaseCause(ADMIN, a.allocationId, { ...good, cause: "fault" })), "RELEASE_CAUSE_INVALID");
  assert.equal(await code(recordReleaseCause(ADMIN, a.allocationId, { ...good, reason: "  " })), "REASON_REQUIRED");
  assert.equal(await code(recordReleaseCause(ADMIN, a.allocationId, { cause: "participant", reason: "no evidence named" })), "EVIDENCE_REFERENCE_REQUIRED");
  assert.equal(await code(recordReleaseCause(ADMIN, a.allocationId, { cause: "platform", reason: "no evidence named", evidenceReference: " " })), "EVIDENCE_REFERENCE_INVALID");
  await assert.rejects(recordReleaseCause({ operatorId: "" }, a.allocationId, good), /actor/);
  assert.equal(await count("allocation_release_cause"), 0);

  // Looked at and still open; then the participant's; then, on new evidence, the platform's.
  const open = await recordReleaseCause(ADMIN, a.allocationId, { cause: "undetermined", reason: "waiting for the organizer's statement" }, at(END + 2 * HOUR));
  assert.equal(open.participantObligation, "held_undetermined");
  await assert.rejects(attachInvoice(a.allocationId, "winning_participant"), /only when the recorded cause is the participant/);
  const own = await recordReleaseCause(ADMIN, a.allocationId, good, at(END + 3 * HOUR));
  assert.equal(own.participantObligation, "payable_pending_invoice");
  assert.deepEqual((await dispositions(a.allocationId)).winning_participant, ["participant", "payable_pending_invoice"]);
  assert.equal(await count("invoice_obligation_closure"), 0);
  const platform = await recordReleaseCause(ADMIN, a.allocationId, { cause: "platform", reason: "confirmation page was unavailable", evidenceReference: "INC-77" }, at(END + 4 * HOUR));
  assert.equal(platform.participantObligation, "closed_without_invoice");
  assert.deepEqual(await dispositions(a.allocationId), {
    organizer: ["platform", "held_organizer_rule_open"], winning_participant: ["platform", "closed_without_invoice"],
  });

  // Final: no further cause, no invoice for the closed obligation, none for the organizer's.
  assert.equal(await code(recordReleaseCause(ADMIN, a.allocationId, good)), "RELEASE_CAUSE_FINAL");
  await assert.rejects(attachInvoice(a.allocationId, "winning_participant"), /closed obligation takes no invoice/);
  await assert.rejects(attachInvoice(a.allocationId, "organizer"), /organizer's obligation of a released allocation takes no invoice/);

  // The default list holds only what still waits: the closed obligation is gone from it, the organizer's stays.
  // Pages follow each other without a gap or a repeat.
  assert.deepEqual((await listReleasedObligations()).items.map((o) => [o.liableSide, o.disposition]), [["organizer", "held_organizer_rule_open"]]);
  const all = (await listReleasedObligations({ includeSettled: true })).items.map((o) => o.obligationId);
  const first = await listReleasedObligations({ includeSettled: true, limit: 1 });
  const second = await listReleasedObligations({ includeSettled: true, limit: 1, after: first.nextAfter });
  assert.deepEqual([all.length, [...first.items, ...second.items].map((o) => o.obligationId), second.nextAfter], [2, all, null]);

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
  assert.deepEqual([await count("invoice"), await count("invoice_obligation"), await count("invoice_obligation WHERE invoice_id IS NOT NULL")], [0, 4, 0]);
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

test("release cause D-281: an allocation invoiced when it was created is outside the rule; its invoices are not touched", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  await setInvoiceIssuance("super-admin-1", true, at(START));
  const a = await allocation(true);
  const invoices = () => query<{ status: string; fee: string }>("SELECT status, fee_amount_irr::text AS fee FROM invoice WHERE allocation_id = $1 ORDER BY liable_side", [a.allocationId]);
  const before = await invoices();
  assert.equal(before.length, 2);
  assert.equal(await code(recordReleaseCause(ADMIN, a.allocationId, { cause: "platform", reason: "confirmation page was unavailable", evidenceReference: "INC-78" })), "RELEASE_CAUSE_NOT_APPLICABLE");
  assert.deepEqual(await invoices(), before);
  assert.deepEqual([await count("allocation_release_cause"), await count("invoice_obligation"), (await listReleasedObligations({ includeSettled: true })).items.length], [0, 0, 0]);
});
