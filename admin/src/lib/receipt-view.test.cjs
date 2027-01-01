/** Receipts of payers: what the page may show for certain, and what it sends. */
const assert = require("node:assert/strict");
const path = require("node:path");
require("ts-node").register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});
const view = require("./receipt-view.ts");
const { commandOutcome } = require("./command-outcome.ts");

const at = "2027-01-01T08:00:00.000Z";
const queued = { receiptId: "r1", invoiceId: "i1", transactionReference: null, reviewStatus: "uploaded", uploadedAt: at, sameReferenceCount: 0 };
const step = { from: "uploaded", to: "under_review", actorId: "operator", note: null, reviewedAt: at };
const receipt = { ...queued, rejectionReason: null, uploaderPartyId: "p1", contentType: "image/jpeg", sizeBytes: 2048, reviews: [step] };

// A receipt that cannot be read for certain is not shown at all.
assert.equal(view.parseReceiptQueue({ items: [queued], nextAfter: "r1" }).items.length, 1);
assert.equal(view.parseInvoiceReceipts({ invoiceId: "i1", receipts: [receipt, { ...receipt, contentType: null, sizeBytes: null }] }).receipts.length, 2);
for (const body of [null, {}, { items: [] }, { items: [null], nextAfter: null }, ...[{ reviewStatus: "accepted" }, { uploadedAt: "x" }, { sameReferenceCount: -1 }, { sameReferenceCount: null }, { transactionReference: undefined }]
  .map((change) => ({ items: [{ ...queued, ...change }], nextAfter: null }))]) assert.equal(view.parseReceiptQueue(body), null, JSON.stringify(body));
for (const change of [{ rejectionReason: "new" }, { uploaderPartyId: null }, { sizeBytes: "2" }, { reviews: null }, { reviews: [{ ...step, to: "paid" }] }, { reviews: [null] }]) {
  assert.equal(view.parseInvoiceReceipts({ invoiceId: "i1", receipts: [{ ...receipt, ...change }] }), null, JSON.stringify(change));
}

// The entered text of a reason stands in for the page's own, language by language.
const texts = { unreadable: { fa: "متن نمونه", en: null }, other: { fa: null, en: "Synthetic" } };
assert.ok(view.parseInvoiceReceipts({ invoiceId: "i1", receipts: [receipt], rejectionReasonTexts: texts }));
assert.equal(view.parseInvoiceReceipts({ invoiceId: "i1", receipts: [receipt], rejectionReasonTexts: { other: { fa: 1, en: null } } }), null);
assert.deepEqual(["unreadable", "other", "duplicate"].map((reason) => view.reasonText(reason, texts)), ["متن نمونه", view.REASON_LABELS.other, view.REASON_LABELS.duplicate]);
assert.equal(view.reasonText("other", undefined), view.REASON_LABELS.other);

// The payment state: whole or not at all, and a name the page does not know is never agreement.
const confirmed = { position: 1, paidAt: at, confirmedAt: at, amount: "780", currency: "IRR", eventPublished: null, withdrawnAt: null, withdrawalEventPublished: null };
const payment = { invoiceId: "i1", invoice: { number: null, status: "debt_posted", amount: "780", currency: "IRR", syntheticTest: true, dueAt: null }, confirmations: [confirmed], confirmationInForce: true, state: "confirmation_not_applied" };
assert.ok(view.parsePaymentState(payment));
for (const change of [{ state: "new_state" }, { state: undefined }, { confirmationInForce: null }, { confirmations: null }, { confirmations: [{ ...confirmed, amount: 780 }] }, { confirmations: [null] }, { invoice: null },
  ...[{ amount: "1e3" }, { amount: "-1" }, { syntheticTest: undefined }, { dueAt: "x" }, { status: "" }].map((part) => ({ invoice: { ...payment.invoice, ...part } }))]) assert.equal(view.parsePaymentState({ ...payment, ...change }), null, JSON.stringify(change));
for (const body of [null, {}, "x"]) assert.equal(view.parsePaymentState(body), null);
assert.equal(view.COMPARISON_WORDS.consistent, null);
assert.ok(Object.entries(view.COMPARISON_WORDS).every(([name, words]) => name === "consistent" || words));
assert.equal(view.amountText("12345678901234567890.0500", "IRR").replace(/[٬,]/g, ""), "۱۲۳۴۵۶۷۸۹۰۱۲۳۴۵۶۷۸۹۰٫۰۵ ریال");
assert.equal(view.amountText("780.00", "IRR"), "۷۸۰ ریال");
for (const text of view.PAYMENT_WORDS.codes.values()) assert.ok(text);

// Every status and reason has words; an accepted receipt never reads as a payment.
for (const status of view.REVIEW_STATUSES) assert.ok(view.REVIEW_LABELS[status] && view.REVIEW_TONES[status]);
for (const reason of view.REJECTION_REASONS) assert.ok(view.REASON_LABELS[reason]);
assert.match(view.REVIEW_LABELS.accepted_for_confirmation, /برای تأیید پرداخت/);

// A rejection needs the reason for the payer and the internal note; an acceptance neither.
const form = (to, reasonCode = "", note = "") => ({ to, reasonCode, note });
assert.deepEqual(Object.keys(view.decisionProblems(form(""))), ["to"]);
assert.deepEqual(Object.keys(view.decisionProblems(form("rejected", "", " \n"))), ["reasonCode", "note"]);
assert.deepEqual(view.decisionProblems(form("rejected", "other", "n")), {});
assert.deepEqual(view.decisionProblems(form("accepted_for_confirmation")), {});
assert.deepEqual(view.decisionBody(form("rejected", "duplicate", " one\r\ntwo ")), { to: "rejected", expectedStatus: "under_review", note: "one two", reasonCode: "duplicate" });
// A reason chosen before the operator turned to accepting is not sent.
assert.deepEqual(view.decisionBody(form("accepted_for_confirmation", "duplicate")), { to: "accepted_for_confirmation", expectedStatus: "under_review" });

// The time is Tehran time, and only a whole one counts.
assert.equal(new Date(view.tehranInstant("2026-12-20", "۹:۱۵")).toISOString(), "2026-12-20T05:45:00.000Z");
for (const [day, time] of [["", ""], ["2026-12-20", ""], ["", "09:15"], ["1405/12/30", "09:15"], ["2026-12-20", "24:00"]]) assert.equal(view.tehranInstant(day, time), null, `${day} ${time}`);
assert.deepEqual(Object.keys(view.confirmationProblems({ day: "", time: "", evidence: " ", note: "" })), ["day", "time", "evidence"]);
assert.match(view.confirmationProblems({ day: "1405/12/30", time: "09:15", evidence: "DOC", note: "" }).day, /تقویم شمسی/);
assert.deepEqual(view.confirmationBody("id", { day: "2026-12-20", time: "09:15", evidence: " DOC\t1 ", note: "" }), { requestId: "id", paidAt: "2026-12-20T09:15:00+03:30", evidenceReference: "DOC 1" });

// Words for what the service can answer; never another code's text for an unknown one.
for (const code of ["SYNTHETIC_ACCOUNT_REQUIRED", "SYNTHETIC_STANDING_UNAVAILABLE", "INVOICE_ALREADY_CONFIRMED", "INVOICE_SOURCE_UNAVAILABLE", ...view.STALE_CODES]) assert.match(view.receiptError(code, 409), /ثبت نشد/, code);
assert.match(view.receiptError("constructor", 418), /۴۱۸|418/);
for (const text of view.READ_WORDS.codes.values()) assert.ok(text);
// Both are raised before anything is stored, so the page may say so.
for (const code of ["INVOICE_SOURCE_UNAVAILABLE", "SYNTHETIC_STANDING_UNAVAILABLE"]) assert.equal(commandOutcome(503, code), "refused", code);
assert.equal(view.fileName(receipt), "receipt-r1.jpg");
console.log("receipt-view.test.cjs: ok");
