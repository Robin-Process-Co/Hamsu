import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { marketApi } from "@/lib/market/api";
import { MARKET_COMMANDS_ENABLED } from "@/lib/market/flag";
import { marketCommandIdProps, marketCommandStaticProps } from "@/lib/market/pageProps";
import type { DraftInput, MyOfferRow, OfferInput, Opportunity } from "@/lib/market/types";
import { MarketNotice } from "./MarketNotice";
import { OpportunityCard } from "./MarketplaceList";
import { OfferCard } from "./MyLists";

/** Decision D-195: an ordinary build, without NEXT_PUBLIC_MARKET_PREVIEW. */
const ID = "00000000-0000-4000-8000-000000000001";

function opportunity(overrides: Partial<Opportunity> = {}): Opportunity {
  return {
    opportunityId: "00000000-0000-4000-8000-000000000001", state: "Active", title: "Base oil SN-150", mode: "auction",
    divisible: true, transactionCurrency: "IRR", priceUnit: null, quantityUnit: "kg", quantityCap: "100",
    minimumQuantity: "10", quantityStep: "5", basePrice: "1000", priceStep: "50", maxPriceStep: null, priceWeight: "70",
    quantityWeight: "30", minAllocationQuantity: null, minTotalAllocation: null, maxWinnerCount: null,
    fullCompletionRequired: false, automaticExtensionEnabled: false, startTime: "2027-01-01T10:00:00.000Z",
    endTime: "2027-01-01T11:00:00.000Z", withdrawalDeadline: null, ruleVersion: "competition-v1", parametersLockedAt: null,
    publishedAt: null, isRemainder: false, parentOpportunityId: null, closureReason: null, viewerIsOrganizer: false,
    ...overrides,
  };
}

test("no command leaves the page, not even the session read that would precede it", async () => {
  assert.equal(MARKET_COMMANDS_ENABLED, false, "run this file without NEXT_PUBLIC_MARKET_PREVIEW");
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return new Response("{}"); };
  try {
    const commands: Record<string, () => Promise<unknown>> = {
      createDraft: () => marketApi.createDraft({} as DraftInput, "k"),
      updateDraft: () => marketApi.updateDraft(ID, "1", {} as DraftInput),
      submitDraft: () => marketApi.submitDraft(ID, "1"),
      cancelOpportunity: () => marketApi.cancelOpportunity(ID),
      uploadDocument: () => marketApi.uploadDocument(ID, "offer", new File(["x"], "x.pdf"), "application/pdf"),
      removeDocument: () => marketApi.removeDocument(ID),
      saveCompliance: () => marketApi.saveCompliance(ID, {}),
      requestAllocationCode: () => marketApi.requestAllocationCode(ID, ID),
      confirmAllocation: () => marketApi.confirmAllocation(ID, ID, { requestId: "r", code: "111111" }),
      requestResultCode: () => marketApi.requestResultCode(ID),
      confirmResult: () => marketApi.confirmResult(ID, { setId: ID, setVersion: 1, requestId: "r", code: "111111" }),
      submitOffer: () => marketApi.submitOffer({} as OfferInput, "k"),
      withdrawOffer: () => marketApi.withdrawOffer(ID, "k"),
      configureAutoBid: () => marketApi.configureAutoBid({ opportunityId: ID, limitPrice: "1" }),
      stopAutoBid: () => marketApi.stopAutoBid(ID),
    };
    const reads = ["listMarketplace", "listMyOpportunities", "getOpportunity", "getCatalog", "listDocuments", "requestDownload",
      "getCompliance", "getCompetition", "getRanking", "getMyOffer", "getAllocations",
      "getAllocationConfirmation", "getResultConfirmation", "getCounterparty", "listMyOffers"];
    // A new function must be added to one of the two lists.
    assert.deepEqual([...Object.keys(commands), ...reads].sort(), Object.keys(marketApi).sort());
    for (const [name, run] of Object.entries(commands)) await assert.rejects(run, { code: "MARKET_READ_ONLY" }, name);
    assert.equal(calls, 0);
    await marketApi.listMarketplace({});
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = original;
  }
});

test("the pages say that they are for viewing only, not that they are a test environment", () => {
  const html = renderToStaticMarkup(createElement(MarketNotice));
  assert.match(html, /market:readOnly\.title/);
  assert.match(html, /href="\/verification"/);
  assert.equal(/market:test/.test(html), false);
});

test("the new-opportunity page and the competition workspace answer 404", async () => {
  const context = { locale: "fa", params: { id: ID } } as never;
  assert.deepEqual(await marketCommandStaticProps(context), { notFound: true });
  assert.deepEqual(await marketCommandIdProps(context), { notFound: true });
});

test("cards lead to the terms and invite no action", () => {
  const cards = [
    ...(["Active", "Draft"] as const).flatMap((state) => [false, true].map((manage) =>
      createElement(OpportunityCard, { item: opportunity({ state }), href: "/market/x", manage }))),
  ].map((card) => renderToStaticMarkup(card));
  const row: MyOfferRow = {
    offerId: "o1", opportunityId: ID, title: "Base oil SN-150", priceUnit: "IRR/kg", quantityUnit: "kg",
    withdrawalDeadline: null, status: "active", mode: "tender", transactionCurrency: "IRR", unitPrice: "900", quantity: "20", versionNo: 1,
    rank: 2, startTime: "2027-01-01T10:00:00.000Z", endTime: "2027-01-01T11:00:00.000Z", competitionPhase: "open", competitionOutcome: null,
    allocation: null, updatedAt: "2027-01-01T10:05:00.000Z",
  };
  const allocation = { allocationId: "a", status: "provisional" as const, quantity: "20", reserveInvitation: false, reservationExpiresAt: "2027-01-02T10:00:00.000Z", confirmedAt: null };
  const offers = [
    renderToStaticMarkup(createElement(OfferCard, { row, group: "active" })),
    renderToStaticMarkup(createElement(OfferCard, { row: { ...row, allocation }, group: "provisional" })),
  ];
  for (const html of offers) assert.match(html, new RegExp(`href="/market/${ID}"`));
  for (const html of [...cards, ...offers]) {
    assert.match(html, /market:actions\.viewTerms/);
    assert.equal((html.match(/market:actions\./g) ?? []).length, 1);
    assert.equal(/compete|answerNote|timeLeft\.toConfirm|offerGroup\.active\.note/.test(html), false);
  }
});
