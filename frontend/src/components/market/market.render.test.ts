import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { MyOfferRow, Opportunity, RankingEntry } from "@/lib/market/types";
import { RankingTable } from "./CompetitionWorkspace";
import { RejectionNotice, StateBadge } from "./MarketParts";
import { OpportunityCard } from "./MarketplaceList";
import { OfferCard } from "./MyLists";
import { initialValues } from "@/lib/market/draft";
import { toDraftInput } from "./OpportunityForm";
import { OpportunityTerms } from "./OpportunityTerms";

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

const entries: RankingEntry[] = [
  { rank: 1, alias: "P-002", unitPrice: "1200", quantity: "20", score: "100", priceScore: "70", quantityScore: "30", submissionTime: "2027-01-01T10:01:00.000Z", mine: false },
  { rank: 2, alias: "P-001", unitPrice: "1100", quantity: "20", score: "94.166666666666", priceScore: "64.166666666666", quantityScore: "30", submissionTime: "2027-01-01T10:00:30.000Z", mine: true },
];

test("ranking table shows aliases in rank order and marks only the viewer's row", () => {
  const html = renderToStaticMarkup(createElement(RankingTable, { entries, currency: "IRR" }));
  assert.ok(html.indexOf("P-002") < html.indexOf("P-001"));
  assert.equal((html.match(/market:ranking\.you/g) ?? []).length, 1);
  assert.equal((html.match(/rowMine/g) ?? []).length, 1);
  assert.equal((html.match(/<th scope="col"/g) ?? []).length, 5);
  // Scores read to two decimal places (owner decision, TASK 14J); the exact value stays inspectable.
  assert.match(html, />۹۴٫۱۷</);
  assert.match(html, /title="۹۴٫۱۶۶۶۶۶۶۶۶۶۶۶"/);
  assert.match(html, /aria-pressed="false"/);
  assert.equal(html.includes("…"), false);
});

test("ranking table has an explicit empty state", () => {
  const html = renderToStaticMarkup(createElement(RankingTable, { entries: [], currency: "IRR" }));
  assert.match(html, /market:ranking\.empty/);
  assert.equal(html.includes("<table"), false);
});

test("terms leave out conditions that were not set instead of showing empty rows", () => {
  const plain = renderToStaticMarkup(createElement(OpportunityTerms, { item: opportunity() }));
  for (const key of ["maxPriceStep", "minAllocationQuantity", "minTotalAllocation", "maxWinnerCount", "withdrawalDeadline"]) {
    assert.equal(plain.includes(`market:fields.${key}`), false, key);
  }
  const full = renderToStaticMarkup(createElement(OpportunityTerms, {
    item: opportunity({ maxPriceStep: "200", minAllocationQuantity: "10", minTotalAllocation: "50", maxWinnerCount: 3, withdrawalDeadline: "2027-01-01T10:30:00.000Z" }),
  }));
  for (const key of ["maxPriceStep", "minAllocationQuantity", "minTotalAllocation", "maxWinnerCount", "withdrawalDeadline"]) {
    assert.equal(full.includes(`market:fields.${key}`), true, key);
  }
});

test("card links to the given destination and shows state and mode", () => {
  const html = renderToStaticMarkup(createElement(OpportunityCard, { item: opportunity(), href: "/market/abc" }));
  assert.match(html, /href="\/market\/abc"/);
  assert.match(html, /market:state\.Active/);
  assert.match(html, /market:mode\.auction/);
  const untitled = renderToStaticMarkup(createElement(OpportunityCard, { item: opportunity({ title: null }), href: "/x" }));
  assert.match(untitled, /market:untitled/);
});

test("the reviewer's reason is shown on a returned draft, to its organizer only (D-019)", () => {
  const lastRejection = { reason: "First line\nSecond <line>", decidedAt: "2027-01-01T10:00:00.000Z" };
  const render = (over: Partial<Opportunity>) => renderToStaticMarkup(createElement(RejectionNotice, { item: opportunity({ state: "Draft", viewerIsOrganizer: true, lastRejection, ...over }) }));
  const shown = render({});
  assert.match(shown, /market:manage\.rejectedTitle/);
  assert.match(shown, /First line\nSecond &lt;line&gt;/);
  assert.equal(render({ viewerIsOrganizer: false }), "");
  assert.equal(render({ state: "Pending approval" }), "");
  assert.equal(render({ lastRejection: null }), "");
});

test("state badges render every documented state", () => {
  for (const state of ["Draft", "Pending approval", "Published", "Active", "Ended", "Allocating", "Closed, allocated", "Closed, no winner", "Cancelled"] as const) {
    assert.match(renderToStaticMarkup(createElement(StateBadge, { state })), new RegExp(`market:state\\.${state}`));
  }
});

test("draft form values become exact decimal strings and UTC instants, or are reported as invalid", () => {
  const base = {
    ...initialValues(null),
    title: "  SN-150 ", mode: "auction" as const, divisible: true, transactionCurrency: "irr", priceUnit: "", quantityUnit: "kg",
    quantityCap: "۱٬۰۰۰", minimumQuantity: "10.50", quantityStep: "", basePrice: "1250000", priceStep: "500", maxPriceStep: "",
    priceWeight: "70", quantityWeight: "30", minAllocationQuantity: "", minTotalAllocation: "", maxWinnerCount: "۳",
    fullCompletionRequired: false, automaticExtensionEnabled: true, startTime: "2027-01-01T10:00:00.000Z", endTime: "2027-01-01T11:00:00.000Z",
    withdrawalDeadline: "",
  };
  const ok = toDraftInput(base);
  assert.deepEqual(ok.invalid, []);
  assert.deepEqual(
    [ok.input.title, ok.input.transactionCurrency, ok.input.quantityCap, ok.input.minimumQuantity, ok.input.quantityStep, ok.input.maxWinnerCount, ok.input.startTime, ok.input.withdrawalDeadline],
    ["SN-150", "IRR", "1000", "10.5", null, 3, "2027-01-01T10:00:00.000Z", null],
  );
  const bad = toDraftInput({ ...base, quantityCap: "", basePrice: "1e6", transactionCurrency: "RIAL", maxWinnerCount: "0" });
  assert.deepEqual(bad.invalid.sort(), ["basePrice", "maxWinnerCount", "quantityCap", "transactionCurrency"]);
});

test("an offer card names the opportunity and never repeats a generic title", () => {
  const row: MyOfferRow = {
    offerId: "o1", opportunityId: "00000000-0000-4000-8000-000000000001", title: "Base oil SN-150", priceUnit: "IRR/kg", quantityUnit: "kg",
    withdrawalDeadline: null, status: "active", mode: "tender", transactionCurrency: "IRR", unitPrice: "900", quantity: "20", versionNo: 1,
    rank: 2, startTime: "2027-01-01T10:00:00.000Z", endTime: "2027-01-01T11:00:00.000Z", competitionPhase: "open", competitionOutcome: null,
    allocation: null, updatedAt: "2027-01-01T10:05:00.000Z",
  };
  const html = renderToStaticMarkup(createElement(OfferCard, { row, group: "active" }));
  assert.match(html, /Base oil SN-150/);
  assert.match(html, /market:offerGroup\.active\.badge/);
  assert.match(html, /compete#my-offer/);
  assert.match(html, /IRR\/kg/);
  const untitled = renderToStaticMarkup(createElement(OfferCard, { row: { ...row, title: null }, group: "pending" }));
  assert.match(untitled, /market:untitled/);
});
