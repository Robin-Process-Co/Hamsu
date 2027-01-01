import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { closedKey, fileProblem, invoiceState, receiptState, receiptUnknown, RECEIPT_MAX_BYTES, rejectionKey } from "./invoices.ts";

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

test("every refusal of the receipt route has its own text", () => {
  for (const locale of ["fa", "en"]) {
    const { errors } = texts(locale);
    for (const code of [
      "INVOICE_NOT_OPEN", "RECEIPT_LIMIT_REACHED", "REQUEST_ID_REUSED", "RECEIPT_ROUTES_NOT_AVAILABLE", "RECEIPT_STORAGE_UNAVAILABLE",
      "RECEIPT_SCAN_UNAVAILABLE", "RECEIPT_CHECK_UNAVAILABLE", "INVOICE_SOURCE_UNAVAILABLE", "FINANCIAL_READ_DISABLED",
    ]) assert.ok(errors[code], `${locale} ${code}`);
  }
});
