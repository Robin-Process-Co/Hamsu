import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { query, withTransaction } from "../../src/infra/db";
import type { DomainError } from "../../src/infra/errors";
import { payerReceipts, reviewerReceipts, reviewReceipt, submitReceipt, type SubmitReceiptInput } from "../../src/payment/payment-receipt";
import { test } from "../harness";

/**
 * The receipt record against PostgreSQL. No route, file storage or invoice owner is involved:
 * this proves the record and its guards, not an operational receipt submission.
 */
const NOW = Date.parse("2027-03-10T08:30:00.000Z");
const at = (ms: number) => () => new Date(ms);
const code = (promise: Promise<unknown>) => promise.then(() => "ok", (e: DomainError) => e.code ?? String(e));
const count = async (table: string) => Number((await query<{ n: string }>(`SELECT count(*)::text AS n FROM ${table}`))[0].n);
async function fresh(): Promise<void> {
  // The payment tables refuse TRUNCATE. Only the test database is emptied, by its superuser.
  await withTransaction(async (db) => {
    await db.query("SET LOCAL session_replication_role = replica");
    await db.query("TRUNCATE receipt_rejection_reason_text_version, payment_receipt_review, payment_receipt, payment_confirmation_withdrawal, payment_confirmation, outbox_message");
  });
}
const receipt = (extra: Partial<SubmitReceiptInput> = {}): SubmitReceiptInput => ({
  requestId: randomUUID(), invoiceId: randomUUID(), uploaderPartyId: randomUUID(), objectKey: `receipts/${randomUUID()}`, transactionReference: "TRX-1001", ...extra,
});

test("payment receipt: a submission is stored once, confirms nothing and writes no event", async () => {
  await fresh();
  const input = receipt({ transactionReference: "  TRX-1001 " });
  const stored = await submitReceipt(input, at(NOW));
  assert.deepEqual(
    [stored.invoiceId, stored.transactionReference, stored.reviewStatus, stored.uploadedAt],
    [input.invoiceId, "TRX-1001", "uploaded", new Date(NOW).toISOString()],
  );
  // The payer's view carries no storage key, reviewer or note.
  assert.deepEqual(Object.keys(stored).sort(), ["invoiceId", "receiptId", "rejectionReason", "reviewStatus", "transactionReference", "uploadedAt"]);

  // A retry of the same request answers the first record; another content under the same id is refused.
  assert.equal((await submitReceipt(input, at(NOW + 5000))).receiptId, stored.receiptId);
  assert.equal(await code(submitReceipt({ ...input, objectKey: "receipts/other" })), "REQUEST_ID_REUSED");
  assert.equal(await count("payment_receipt"), 1);
  // Evidence is not a confirmation and announces nothing.
  assert.deepEqual([await count("payment_confirmation"), await count("outbox_message")], [0, 0]);

  for (const bad of [{ objectKey: " " }, { invoiceId: "x" }, { uploaderPartyId: "" }, { transactionReference: "x".repeat(101) }]) {
    assert.equal(await code(submitReceipt(receipt(bad as Partial<SubmitReceiptInput>))), "VALIDATION_FAILED", JSON.stringify(bad));
  }
  // The transaction reference is optional.
  assert.equal((await submitReceipt(receipt({ transactionReference: null }))).transactionReference, null);
});

test("payment receipt: several receipts and a repeated transaction reference are kept and reported, never refused or accepted automatically", async () => {
  await fresh();
  const invoiceId = randomUUID();
  const first = await submitReceipt(receipt({ invoiceId }), at(NOW));
  const second = await submitReceipt(receipt({ invoiceId }), at(NOW + 1000));
  const elsewhere = await submitReceipt(receipt(), at(NOW + 2000));
  const lone = await submitReceipt(receipt({ invoiceId, transactionReference: "TRX-2002" }), at(NOW + 3000));

  assert.deepEqual((await payerReceipts(invoiceId)).map((r) => r.receiptId), [first.receiptId, second.receiptId, lone.receiptId]);
  const review = await reviewerReceipts(invoiceId);
  assert.deepEqual(review.map((r) => [r.receiptId, r.sameReferenceCount, r.reviewStatus]), [
    [first.receiptId, 2, "uploaded"], [second.receiptId, 2, "uploaded"], [lone.receiptId, 0, "uploaded"],
  ]);
  assert.equal((await reviewerReceipts(elsewhere.invoiceId))[0].sameReferenceCount, 2);
});

test("payment receipt: the review moves forward only, names its reviewer, and an outcome is final", async () => {
  await fresh();
  const a = await submitReceipt(receipt(), at(NOW));
  const step = (receiptId: string, to: "under_review" | "accepted_for_confirmation" | "rejected", expectedStatus: "uploaded" | "under_review" | "accepted_for_confirmation" | "rejected", note?: string) =>
    reviewReceipt({ receiptId, to, expectedStatus, actorId: "operator-3", note }, at(NOW + 60_000));

  // Another reviewer takes the receipt into review; the outcome is written by operator-3 later.
  assert.equal(await reviewReceipt({ receiptId: a.receiptId, to: "under_review", expectedStatus: "uploaded", actorId: "operator-2", note: "checking the statement" }, at(NOW + 30_000)), "under_review");
  // The reviewer acted on what they saw: a receipt that moved meanwhile is refused.
  assert.equal(await code(step(a.receiptId, "rejected", "uploaded", "unreadable")), "RECEIPT_REVIEW_CHANGED");
  // A rejection states its reason.
  assert.equal(await code(step(a.receiptId, "rejected", "under_review")), "VALIDATION_FAILED");
  // Taking it into review a second time is not "already decided".
  assert.equal(await code(step(a.receiptId, "under_review", "under_review")), "RECEIPT_REVIEW_STEP_NOT_ALLOWED");
  assert.equal(await step(a.receiptId, "accepted_for_confirmation", "under_review"), "accepted_for_confirmation");
  assert.equal(await code(step(a.receiptId, "rejected", "accepted_for_confirmation", "changed my mind")), "RECEIPT_REVIEW_FINAL");

  const seen = (await reviewerReceipts(a.invoiceId))[0];
  assert.deepEqual([seen.reviewStatus, seen.reviewedByActorId, seen.reviewedAt, seen.reviewNote], ["accepted_for_confirmation", "operator-3", new Date(NOW + 60_000).toISOString(), null]);
  // Both steps stay readable after the outcome overwrote the last-step columns.
  assert.deepEqual(seen.reviews, [
    { from: "uploaded", to: "under_review", actorId: "operator-2", note: "checking the statement", reviewedAt: new Date(NOW + 30_000).toISOString() },
    { from: "under_review", to: "accepted_for_confirmation", actorId: "operator-3", note: null, reviewedAt: new Date(NOW + 60_000).toISOString() },
  ]);
  // A refused step leaves no history row.
  assert.equal(await count("payment_receipt_review"), 2);
  // A review finding is not a confirmation.
  assert.deepEqual([await count("payment_confirmation"), await count("outbox_message")], [0, 0]);

  const b = await submitReceipt(receipt(), at(NOW));
  assert.equal(await step(b.receiptId, "rejected", "uploaded", " amount does not match "), "rejected");
  assert.equal((await reviewerReceipts(b.invoiceId))[0].reviewNote, "amount does not match");
  // The payer sees the outcome, not the reason or the reviewer.
  assert.deepEqual(Object.keys((await payerReceipts(b.invoiceId))[0]).sort(), ["invoiceId", "receiptId", "rejectionReason", "reviewStatus", "transactionReference", "uploadedAt"]);
  assert.equal(await code(step(randomUUID(), "under_review", "uploaded")), "NOT_FOUND");
});

test("payment receipt: the database itself refuses a changed evidence, a backward review, a deletion and a truncation", async () => {
  await fresh();
  const a = await submitReceipt(receipt(), at(NOW));
  const id = [a.receiptId];
  await assert.rejects(query("UPDATE payment_receipt SET object_key = 'receipts/replaced' WHERE receipt_id = $1", id), /evidence of a payment receipt cannot change/);
  await assert.rejects(query("UPDATE payment_receipt SET transaction_reference = 'TRX-9' WHERE receipt_id = $1", id), /evidence of a payment receipt cannot change/);
  await assert.rejects(query("UPDATE payment_receipt SET invoice_id = gen_random_uuid() WHERE receipt_id = $1", id), /evidence of a payment receipt cannot change/);
  // A review without its reviewer, and a rejection without a reason.
  await assert.rejects(query("UPDATE payment_receipt SET review_status = 'under_review' WHERE receipt_id = $1", id), /payment_receipt_review_actor_chk/);
  await assert.rejects(
    query("UPDATE payment_receipt SET review_status = 'rejected', reviewed_by_actor_id = 'x', reviewed_at = clock_timestamp() WHERE receipt_id = $1", id),
    /payment_receipt_rejection_note_chk/,
  );
  await query("UPDATE payment_receipt SET review_status = 'rejected', reviewed_by_actor_id = 'x', reviewed_at = clock_timestamp(), review_note = 'n' WHERE receipt_id = $1", id);
  await assert.rejects(query("UPDATE payment_receipt SET review_status = 'under_review' WHERE receipt_id = $1", id), /cannot move from rejected to under_review/);
  await assert.rejects(
    query("UPDATE payment_receipt SET review_status = 'uploaded', reviewed_by_actor_id = NULL, reviewed_at = NULL, review_note = NULL WHERE receipt_id = $1", id),
    /cannot move from rejected to uploaded/,
  );
  await assert.rejects(
    query(`INSERT INTO payment_receipt (receipt_id, invoice_id, uploader_party_id, object_key, review_status, uploaded_at, request_id, reviewed_by_actor_id, reviewed_at)
           VALUES (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'k', 'accepted_for_confirmation', clock_timestamp(), gen_random_uuid(), 'x', clock_timestamp())`),
    /submitted as uploaded/,
  );
  // A note on a receipt nobody reviewed, a receipt without its payer, and a changed or removed history row.
  await assert.rejects(
    query(`INSERT INTO payment_receipt (receipt_id, invoice_id, uploader_party_id, object_key, uploaded_at, request_id, review_note)
           VALUES (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'k', clock_timestamp(), gen_random_uuid(), 'n')`),
    /payment_receipt_review_actor_chk/,
  );
  await assert.rejects(
    query(`INSERT INTO payment_receipt (receipt_id, invoice_id, object_key, uploaded_at, request_id) VALUES (gen_random_uuid(), gen_random_uuid(), 'k', clock_timestamp(), gen_random_uuid())`),
    /uploader_party_id/,
  );
  await query(`INSERT INTO payment_receipt_review (review_id, receipt_id, from_status, to_status, actor_id, note, reviewed_at)
               VALUES (gen_random_uuid(), $1, 'uploaded', 'rejected', 'x', 'n', clock_timestamp())`, id);
  await assert.rejects(query("UPDATE payment_receipt_review SET note = 'other'"), /append-only/);
  await assert.rejects(query("DELETE FROM payment_receipt_review"), /append-only/);
  await assert.rejects(query("TRUNCATE payment_receipt_review"), /cannot be truncated/);
  await assert.rejects(
    query(`INSERT INTO payment_receipt_review (review_id, receipt_id, from_status, to_status, actor_id, note, reviewed_at)
           VALUES (gen_random_uuid(), $1, 'under_review', 'rejected', 'x', 'n', clock_timestamp())`, id),
    /payment_receipt_review_once_uq/,
  );
  await assert.rejects(query("DELETE FROM payment_receipt"), /never deleted|violates foreign key/);
  // The plain form is stopped by the foreign key of the review history before any trigger runs;
  // CASCADE gets past the foreign key and is the form the trigger itself must refuse.
  await assert.rejects(query("TRUNCATE payment_receipt"), /referenced in a foreign key constraint/);
  await assert.rejects(query("TRUNCATE payment_receipt CASCADE"), /cannot be truncated/);
  assert.equal(await count("payment_receipt_review"), 1);
  assert.equal(await count("payment_receipt"), 1);
});

test("D-362: where only test accounts may act, a receipt is reviewed only for a party identity reports as a listed test account now", async () => {
  await fresh();
  const { setPartyTestStandingPort } = await import("../../src/infra/party-test-standing-port");
  const environment = process.env.HAMSU_APP_ENV;
  const asked: string[] = [];
  let answer: boolean | "down" = false;
  setPartyTestStandingPort({
    async isTestParty(partyId) {
      asked.push(partyId);
      if (answer === "down") throw new Error("identity is down");
      return answer;
    },
  });
  try {
    const input = receipt();
    const stored = await submitReceipt(input, at(NOW));
    const step = () => code(reviewReceipt({ receiptId: stored.receiptId, to: "under_review", expectedStatus: "uploaded", actorId: "operator-1" }, at(NOW + 1000)));
    for (const name of ["stage", undefined, "other"]) {
      if (name === undefined) delete process.env.HAMSU_APP_ENV; else process.env.HAMSU_APP_ENV = name;
      answer = false;
      assert.equal(await step(), "SYNTHETIC_ACCOUNT_REQUIRED", String(name));
      answer = "down";
      assert.equal(await step(), "SYNTHETIC_STANDING_UNAVAILABLE", String(name));
    }
    assert.equal(await count("payment_receipt_review"), 0);
    assert.deepEqual([...new Set(asked)], [input.uploaderPartyId]);
    // An unknown receipt is not found before anything is asked.
    asked.length = 0;
    assert.equal(await code(reviewReceipt({ receiptId: randomUUID(), to: "under_review", expectedStatus: "uploaded", actorId: "operator-1" })), "NOT_FOUND");
    assert.equal(asked.length, 0);
    process.env.HAMSU_APP_ENV = "stage";
    answer = true;
    assert.equal(await step(), "ok");
    assert.equal(await count("payment_receipt_review"), 1);
  } finally {
    setPartyTestStandingPort(null);
    if (environment === undefined) delete process.env.HAMSU_APP_ENV; else process.env.HAMSU_APP_ENV = environment;
  }
});
