import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { closedKey, deadlineState, fileProblem, invoiceState, isTestInvoice, receiptState, receiptTry, receiptUnknown, RECEIPT_MAX_BYTES, rejectionKey } from "./invoices.ts";

const texts = (locale: string) =>
  JSON.parse(readFileSync(new URL(`../../../public/locales/${locale}/market.json`, import.meta.url), "utf8"));

test("every state has its own text in both languages, and an unknown one a neutral text", () => {
  const statuses = ["issued", "debt_posted", "partially_paid", "settled", "voided", "new_state"];
  const receipts = ["uploaded", "under_review", "accepted_for_confirmation", "rejected", "new_state"];
  for (const locale of ["fa", "en"]) {
    const { finance } = texts(locale);
    for (const status of statuses) assert.ok(finance.status[invoiceState({ status }).key], `${locale} ${status}`);
    assert.ok(finance.status[invoiceState({ status: "issued", statusNotice: "payment_confirmation_withdrawn" }).key]);
    for (const status of receipts) assert.ok(finance.receiptStatus[receiptState(status).key], `${locale} ${status}`);
    for (const reason of ["unreadable", "wrong_invoice", "amount_mismatch", "payment_not_found", "duplicate", "other", "new_reason", null]) {
      assert.ok(finance.rejection[rejectionKey(reason)], `${locale} ${reason}`);
    }
    for (const reason of ["invoice_closed", "limit_reached", "not_available", "new_reason", null]) assert.ok(finance.closed[closedKey(reason)], `${locale} ${reason}`);
    for (const problem of ["type", "size", "empty"]) assert.ok(finance.file[problem], `${locale} ${problem}`);
  }
  assert.equal(invoiceState({ status: "new_state" }).key, "unknown");
  assert.equal(rejectionKey("new_reason"), "other");
});

test("overdue is said only against the server's time, and a paused deadline without a date (D-289)", () => {
  const dueAt = "2027-01-04T10:00:00.000Z";
  const due = Date.parse(dueAt);
  assert.equal(deadlineState({ dueAt, restrictionPaused: false }, due - 1), "running");
  assert.equal(deadlineState({ dueAt, restrictionPaused: false }, due), "overdue");
  assert.equal(deadlineState({ dueAt }, null), "set");
  for (const time of [null, due + 1]) assert.equal(deadlineState({ dueAt: null, restrictionPaused: true }, time), "paused");
  for (const read of [null, {}, { dueAt: null, restrictionPaused: null }, { dueAt: "x" }]) assert.equal(deadlineState(read, due + 1), "unknown");
  for (const locale of ["fa", "en"]) for (const key of ["label", "paused", "unknown", "overdue", "left"]) assert.ok(texts(locale).finance.due[key], `${locale} ${key}`);
});

test("an accepted receipt is never shown as a success, because it confirms no payment", () => {
  assert.notEqual(receiptState("accepted_for_confirmation").tone, "success");
});

test("the file is checked for its type and size before it is sent", () => {
  assert.equal(fileProblem({ size: 1 }, null), "type");
  assert.equal(fileProblem({ size: 0 }, "image/png"), "empty");
  assert.equal(fileProblem({ size: RECEIPT_MAX_BYTES }, "image/png"), null);
  assert.equal(fileProblem({ size: RECEIPT_MAX_BYTES + 1 }, "image/png"), "size");
});

test("only a failure that proves nothing leaves the outcome open", () => {
  for (const error of [{ code: "NETWORK", status: 0 }, { code: "UNEXPECTED", status: 502 }, { code: "UNAVAILABLE", status: 503 }]) assert.equal(receiptUnknown(error), true, error.code);
  for (const error of [{ code: "RECEIPT_SCAN_UNAVAILABLE", status: 503 }, { code: "INVOICE_NOT_OPEN", status: 409 }, { code: "DOCUMENT_INFECTED", status: 422 }]) assert.equal(receiptUnknown(error), false, error.code);
});

test("after a lost answer a failure of the service on the same receipt proves nothing, a refusal does", () => {
  assert.equal(receiptUnknown({ code: "RECEIPT_SCAN_UNAVAILABLE", status: 503 }, true), true);
  assert.equal(receiptUnknown({ code: "INVOICE_NOT_OPEN", status: 409 }, true), false);
  // Its text says that nothing was recorded, which only holds for a first try.
  for (const before of [true, false]) assert.equal(receiptUnknown({ code: "SYNTHETIC_ACCOUNT_REQUIRED", status: 403 }, before), before);
});

test("an invoice is a test by its own word, and by its account only where it says nothing (D-362)", () => {
  const account = { syntheticTest: { current: false } };
  for (const said of [true, false]) for (const who of [account, { syntheticTest: null }, null]) assert.equal(isTestInvoice({ syntheticTest: said }, who), said);
  assert.equal(isTestInvoice({}, account), true);
  for (const who of [{ syntheticTest: null }, {}, null]) assert.equal(isTestInvoice({}, who), false);
});

test("the same file chosen again is the same try; another file or reference is not", () => {
  const file = (over = {}) => ({ name: "receipt.png", size: 9, lastModified: 1, ...over });
  assert.equal(receiptTry(file(), "A"), receiptTry(file(), "A"));
  for (const other of [receiptTry(file(), "B"), receiptTry(file({ size: 8 }), "A"), receiptTry(file({ name: "other.png" }), "A"), receiptTry(file({ lastModified: 2 }), "A")]) {
    assert.notEqual(other, receiptTry(file(), "A"));
  }
});

test("a withdrawn confirmation has the approved explanation, word for word (D-179)", () => {
  assert.equal(texts("fa").finance.withdrawnNotice, "تأیید قبلی پرداخت شما لغو شده و وضعیت صورتحساب براساس پرداخت‌های معتبر به‌روزرسانی شده است. برای پیگیری بیشتر با پشتیبانی سامانه تماس بگیرید.");
  assert.equal(texts("en").finance.withdrawnNotice, "Your previous payment confirmation has been withdrawn. The invoice status has been updated based on valid payments. Please contact support for further assistance.");
});

test("every refusal of the receipt route has its own text", () => {
  for (const locale of ["fa", "en"]) {
    const { errors } = texts(locale);
    for (const code of [
      "INVOICE_NOT_OPEN", "RECEIPT_LIMIT_REACHED", "REQUEST_ID_REUSED", "RECEIPT_ROUTES_NOT_AVAILABLE", "RECEIPT_STORAGE_UNAVAILABLE",
      "RECEIPT_SCAN_UNAVAILABLE", "RECEIPT_CHECK_UNAVAILABLE", "INVOICE_SOURCE_UNAVAILABLE", "FINANCIAL_READ_DISABLED", "SYNTHETIC_ACCOUNT_REQUIRED",
    ]) assert.ok(errors[code], `${locale} ${code}`);
  }
});
