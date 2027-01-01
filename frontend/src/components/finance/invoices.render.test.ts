import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { financeApi } from "@/lib/finance/api";
import type { PayerInvoiceDetail, PayerReceipt } from "@/lib/finance/types";
import { SessionMeProvider, type SessionMeState } from "@/lib/auth/useSessionMe";
import { invoiceIdProps, marketCommandStaticProps } from "@/lib/market/pageProps";
import { InvoiceCard, InvoiceHistory, InvoiceNotice } from "./Invoices";
import { ReceiptList } from "./Receipts";

const ID = "00000000-0000-4000-8000-000000000a01";
const invoice: PayerInvoiceDetail = {
  invoiceId: ID, invoiceNumber: "INV-1405-000001", opportunityId: ID, opportunityTitle: "Synthetic base oil", liableSide: "organizer",
  feeBasisAmount: "60000", feeAmount: "600", feeRatePercent: "1", status: "debt_posted", outstanding: true, outstandingAmount: "600",
  issuedAt: "2027-01-01T10:00:00.000Z", settledAt: null, statusNotice: null, confirmations: [], history: [],
};
const receipt = (over: Partial<PayerReceipt>): PayerReceipt => ({
  receiptId: ID, transactionReference: "SYN-REF-1", reviewStatus: "uploaded", uploadedAt: "2027-01-01T11:00:00.000Z", rejectionReason: null, ...over,
});
const list = (receipts: PayerReceipt[], outstanding = true) => renderToStaticMarkup(createElement(ReceiptList, { receipts, outstanding }));

test("a card shows the number, the state and what is owed, and links to the invoice", () => {
  const html = renderToStaticMarkup(createElement(InvoiceCard, { invoice }));
  assert.match(html, new RegExp(`href="/finance/invoices/${ID}"`));
  assert.match(html, /INV-1405-000001/);
  assert.match(html, /market:finance\.status\.debt_posted/);
  assert.equal(/market:finance\.test/.test(html), false);
});

test("an invoice without a title shows the opportunity's identifier, labelled as one (D-179)", () => {
  const html = renderToStaticMarkup(createElement(InvoiceCard, { invoice: { ...invoice, opportunityTitle: null, opportunityId: ID.replace("a01", "a09") } }));
  assert.match(html, /market:finance\.opportunityId/);
  assert.match(html, new RegExp(`>${ID.replace("a01", "a09")}<`));
  assert.equal(/market:untitled/.test(html), false);
});

test("the mark follows the invoice, and a test invoice never asks for a transfer (D-362)", () => {
  const show = (part: typeof InvoiceCard | typeof InvoiceNotice, over: Partial<PayerInvoiceDetail>, syntheticTest: unknown = null) => renderToStaticMarkup(
    createElement(SessionMeProvider, { value: { me: { syntheticTest } } as SessionMeState, children: createElement(part, { invoice: { ...invoice, ...over } }) }));
  const account = { current: true, endsAt: "2027-01-02T00:00:00.000Z", testVerifiedAt: null };
  assert.match(show(InvoiceCard, { syntheticTest: true }), /market:finance\.test</);
  assert.equal(/market:finance\.test</.test(show(InvoiceCard, { syntheticTest: false }, account)), false);
  assert.match(show(InvoiceCard, {}, account), /market:finance\.test</);
  const notice = show(InvoiceNotice, { syntheticTest: true });
  assert.match(notice, /market:finance\.testNotice/);
  assert.equal(/howToPay/.test(notice), false);
  assert.match(show(InvoiceNotice, { syntheticTest: true, statusNotice: "payment_confirmation_withdrawn" }), /withdrawnNotice.*testNotice/);
  assert.equal(show(InvoiceNotice, { syntheticTest: true, outstanding: false }), "");
  assert.match(show(InvoiceNotice, { syntheticTest: false }, account), /market:finance\.howToPay/);
});

test("while the account is unread and the invoice has no mark of its own, no transfer is asked for", () => {
  const show = (over: Partial<PayerInvoiceDetail>, state: Partial<SessionMeState>) => renderToStaticMarkup(
    createElement(SessionMeProvider, { value: { me: null, ...state } as SessionMeState, children: createElement(InvoiceNotice, { invoice: { ...invoice, ...over } }) }));
  for (const state of [{ failed: true }, { offline: true }]) {
    assert.match(show({}, state), /market:finance\.testUnread/);
    assert.equal(/howToPay/.test(show({}, state)), false);
    assert.equal(show({ outstanding: false }, state), "");
    assert.match(show({ syntheticTest: false }, state), /market:finance\.howToPay/);
    assert.equal(/testUnread/.test(show({ syntheticTest: true }, state)), false);
  }
});

test("a withdrawn confirmation is explained, with the way to support, in place of the request to pay (D-179)", () => {
  const notice = (over: Partial<PayerInvoiceDetail>) => renderToStaticMarkup(createElement(InvoiceNotice, { invoice: { ...invoice, ...over } }));
  const withdrawn = notice({ statusNotice: "payment_confirmation_withdrawn" });
  assert.match(withdrawn, /market:finance\.withdrawnNotice/);
  assert.match(withdrawn, /href="\/auth\/support"/);
  assert.equal(/howToPay/.test(withdrawn), false);
  assert.match(notice({}), /market:finance\.howToPay/);
  assert.equal(notice({ outstanding: false }), "");
});

test("an accepted receipt says that the payment is not confirmed yet, only while the invoice is unpaid", () => {
  const accepted = [receipt({ reviewStatus: "accepted_for_confirmation" })];
  assert.match(list(accepted), /market:finance\.acceptedNotPaid/);
  assert.equal(/acceptedNotPaid/.test(list(accepted, false)), false);
});

test("only a rejected receipt shows a reason, and an unknown reason is never printed", () => {
  assert.match(list([receipt({ reviewStatus: "rejected", rejectionReason: "unreadable" })]), /market:finance\.rejection\.unreadable/);
  const html = list([receipt({ reviewStatus: "rejected", rejectionReason: "internal words" })]);
  assert.match(html, /market:finance\.rejection\.other/);
  assert.equal(/internal words/.test(html), false);
  assert.equal(/rejection/.test(list([receipt({ rejectionReason: "unreadable" })])), false);
});

test("the newest receipt comes first", () => {
  const html = list([receipt({ transactionReference: "SYN-OLD" }), receipt({ receiptId: ID.replace("a01", "a02"), transactionReference: "SYN-NEW" })]);
  assert.ok(html.indexOf("SYN-NEW") < html.indexOf("SYN-OLD"));
});

test("the history says that a confirmation was withdrawn and nothing about why or by whom (D-179)", () => {
  const html = renderToStaticMarkup(createElement(InvoiceHistory, {
    invoice: { ...invoice, confirmations: [{ sequence: 1, paidAt: null, confirmedAt: "2027-01-01T12:00:00.000Z", state: "withdrawn", withdrawnAt: "2027-01-01T13:00:00.000Z" }] },
  }));
  assert.match(html, /market:finance\.withdrawnAt/);
  assert.equal(/reason|operator/i.test(html), false);
});

test("in an ordinary build the pages answer 404 and no receipt leaves the page", async () => {
  const context = { locale: "fa", params: { id: ID } } as never;
  assert.deepEqual(await invoiceIdProps(context), { notFound: true });
  assert.deepEqual(await marketCommandStaticProps(context), { notFound: true });
  await assert.rejects(() => financeApi.sendReceipt(ID, { file: new File(["x"], "x.pdf"), contentType: "application/pdf", reference: "" }, "k"), { code: "MARKET_READ_ONLY" });
});
