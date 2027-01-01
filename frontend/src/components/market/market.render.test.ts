import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Allocation, CompetitionState, CounterpartyFields, MyOfferRow, Opportunity, RankingEntry } from "@/lib/market/types";
import { AllocationPanel } from "./AllocationPanel";
import { CounterpartyTerms } from "./Counterparty";
import { ParticipationRefusal } from "./ParticipationRefusal";
import { PARTICIPATION_REASONS } from "@/lib/market/rules";
import { marketApi } from "@/lib/market/api";
import { RankingTable } from "./CompetitionWorkspace";
import { RejectionNotice, StateBadge } from "./MarketParts";
import { SessionMeProvider, type SessionMeState } from "@/lib/auth/useSessionMe";
import { MarketNotice } from "./MarketNotice";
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

test("a build with the command pages says that it is a test environment and that nothing is accepted yet (D-299)", () => {
  const html = renderToStaticMarkup(createElement(MarketNotice));
  assert.match(html, /market:testEnvironment/);
  assert.match(html, /market:testNotActive\.title/);
  assert.match(html, /market:testNotActive\.body/);
  assert.equal(html.includes("market:readOnly"), false);
});

test("only a current test account with a test verification is not told that nothing is accepted (D-362)", () => {
  const at = "2027-01-01T10:00:00.000Z";
  const notice = (syntheticTest: unknown) => renderToStaticMarkup(createElement(SessionMeProvider, { value: { me: { syntheticTest } } as SessionMeState, children: createElement(MarketNotice) }));
  const verified = notice({ current: true, endsAt: at, testVerifiedAt: at });
  assert.match(verified, /market:testAccount/);
  assert.match(verified, /market:testEnvironment/);
  assert.equal(verified.includes("testNotActive"), false);
  for (const other of [undefined, null, {}, { current: true, endsAt: at, testVerifiedAt: null }, { current: false, endsAt: at, testVerifiedAt: at }]) {
    const html = notice(other);
    assert.match(html, /market:testNotActive\.title/, JSON.stringify(other));
    assert.equal(html.includes("market:testAccount"), false);
  }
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
  assert.equal(/competitionStatus\.paused|pausedNote/.test(html), false);
  const paused = renderToStaticMarkup(createElement(OfferCard, { row: { ...row, paused: true }, group: "active" }));
  assert.match(paused, /competitionStatus\.paused/);
  assert.match(paused, /offerGroup\.pausedNote/);
  assert.match(paused, /actions\.watchCompetition/);
  assert.equal(/reviseOrWithdraw|offerGroup\.active\.note/.test(paused), false);
  const untitled = renderToStaticMarkup(createElement(OfferCard, { row: { ...row, title: null }, group: "pending" }));
  assert.match(untitled, /market:untitled/);
});

test("an offer card asks for a confirmation while a window runs, whatever the device clock says", () => {
  const deadline = "2027-01-02T11:00:00.000Z";
  const row: MyOfferRow = {
    offerId: "o1", opportunityId: "00000000-0000-4000-8000-000000000001", title: "Base oil SN-150", priceUnit: "IRR/kg", quantityUnit: "kg",
    withdrawalDeadline: null, status: "active", mode: "tender", transactionCurrency: "IRR", unitPrice: "900", quantity: "20", versionNo: 1,
    rank: 1, startTime: "2027-01-01T10:00:00.000Z", endTime: "2027-01-01T11:00:00.000Z", competitionPhase: "closed", competitionOutcome: "allocating",
    allocation: { allocationId: "a", status: "provisional", quantity: "20", reserveInvitation: false, reservationExpiresAt: deadline, confirmedAt: null },
    updatedAt: "2027-01-01T11:00:00.000Z",
  };
  const card = (confirmedAt: string | null = null) =>
    renderToStaticMarkup(createElement(OfferCard, { row: { ...row, allocation: { ...row.allocation!, confirmedAt } }, group: "provisional" }));
  // The device clock is far past this deadline or before it: the card says the same, and names the deadline.
  assert.match(card(), /offerGroup\.answerNote/);
  assert.match(card(), /fields\.confirmDeadline/);
  assert.equal(/timeLeft\.toConfirm/.test(card()), false);
  const held = renderToStaticMarkup(createElement(OfferCard, {
    row: { ...row, allocation: { ...row.allocation!, reservationExpiresAt: null } }, group: "provisional",
  }));
  assert.match(held, /offerGroup\.heldNote/);
  assert.equal(/answerNote/.test(held), false);
  assert.match(card("2027-01-01T12:00:00.000Z"), /offerGroup\.provisional\.note/);
});

test("the result panel offers no confirmation before the service stated who has to confirm", () => {
  const row: Allocation = {
    allocationId: "a", opportunityId: "p", alias: "P-1", quantity: "20", unitPrice: "900", rank: 1, status: "provisional", reserveInvitation: false,
    reservationExpiresAt: "2027-01-02T11:00:00.000Z", confirmedAt: null, finalizedAt: null, releasedAt: null, releaseReason: null, mine: true,
  };
  const panel = (viewerIsOrganizer: boolean, over: Partial<Allocation> = {}) => renderToStaticMarkup(createElement(AllocationPanel, {
    competition: { opportunityId: "p", viewerIsOrganizer, transactionCurrency: "IRR", priceUnit: "IRR/kg", quantityUnit: "kg" } as CompetitionState,
    list: { opportunityId: "p", outcome: "allocating", outcomeReason: null, onHold: false, items: [{ ...row, mine: !viewerIsOrganizer, ...over }] },
    onChanged: async () => undefined,
  }));
  for (const organizer of [true, false]) {
    const html = panel(organizer);
    assert.match(html, /market:loading/);
    assert.equal(/<button|confirmation\.(requestCode|submit)/.test(html), false);
  }
  // Every result of a test account says that it is a test, also after its listing ended (D-362); no other result does.
  const testPanel = (syntheticTest: unknown, state: Partial<SessionMeState> = {}) => renderToStaticMarkup(createElement(SessionMeProvider, {
    value: { me: { syntheticTest }, ...state } as SessionMeState,
    children: createElement(AllocationPanel, {
      competition: { opportunityId: "p", viewerIsOrganizer: false, transactionCurrency: "IRR", priceUnit: "IRR/kg", quantityUnit: "kg" } as CompetitionState,
      list: { opportunityId: "p", outcome: "allocating", outcomeReason: null, onHold: false, items: [{ ...row, mine: true, status: "finalized", finalizedAt: "2027-01-01T12:00:00.000Z" }] },
      onChanged: async () => undefined,
    }),
  }));
  for (const current of [true, false]) assert.match(testPanel({ current, endsAt: "2027-01-02T00:00:00.000Z", testVerifiedAt: null }), /confirmation\.testResult/);
  for (const none of [null, undefined]) assert.equal(/confirmation\.test/.test(testPanel(none)), false);
  // An account that could not be read leaves it open, and the panel says so; while it is being read nothing is said.
  for (const unread of [{ failed: true }, { offline: true }]) assert.match(testPanel(null, { me: null, ...unread }), /confirmation\.testUnread/);
  assert.equal(testPanel(null, { me: null, loading: true }).includes("confirmation.testUnread"), false);
  assert.match(panel(false, { status: "released", releaseReason: "response_deadline_expired" }), /confirmation\.note\.participant\.lapsed/);
  assert.match(panel(false, { status: "released", releaseReason: "declined_by_participant" }), /confirmation\.note\.participant\.released/);
  assert.match(panel(false, { status: "finalized", finalizedAt: "2027-01-01T12:00:00.000Z" }), /confirmation\.note\.participant\.established/);
  // The details of the other side: offered only in an own, established allocation, and never read by themselves.
  const established = { status: "finalized", finalizedAt: "2027-01-01T12:00:00.000Z" } as const;
  for (const organizer of [true, false]) assert.match(panel(organizer, established), /market:counterparty\.show/);
  for (const html of [panel(false), panel(true), panel(false, { status: "released" }), panel(false, { ...established, mine: false })]) assert.equal(html.includes("counterparty"), false);
});

test("the other side is shown with its disclosed fields only, and a missing one is said to be missing (D-324)", () => {
  const show = (fields: CounterpartyFields | null) => renderToStaticMarkup(createElement(CounterpartyTerms, { fields }));
  const none = { name: null, companyName: null, representativeName: null, contactMobile: null, syntheticTest: false };
  const person = show({ ...none, partyKind: "person", name: "Synthetic Person", contactMobile: "+4915100000000" });
  assert.match(person, /Synthetic Person/);
  assert.match(person, /ltr-isolate">\+4915100000000/);
  assert.equal(/companyName|representative|counterparty\.missing/.test(person), false);
  const company = show({ ...none, partyKind: "company", companyName: "Synthetic Co", representativeName: "Synthetic Agent", contactMobile: "+989121234567" });
  assert.match(company, /Synthetic Co.*Synthetic Agent.*representativeMobile.*\+989121234567/);
  const alone = show({ ...none, partyKind: "company", companyName: "Synthetic Co" });
  assert.equal((alone.match(/counterparty\.missing/g) ?? []).length, 2);
  assert.match(show(null), /counterparty\.unavailable/);
  // The mark stands beside the name of either kind, and its absence claims nothing (D-362).
  for (const html of [person, company, alone]) assert.equal(html.includes("testAccount"), false);
  for (const fields of [{ ...none, partyKind: "person", name: "Synthetic Person" }, { ...none, partyKind: "company", companyName: "Synthetic Co" }] as const) {
    assert.match(show({ ...fields, syntheticTest: true }), /Synthetic (Person|Co).*counterparty\.testAccount/);
  }
});

test("a party whose test mark is not stated is not shown", async () => {
  const original = globalThis.fetch;
  const answer = (counterparty: unknown) => { globalThis.fetch = async () => new Response(JSON.stringify({ counterparty })); };
  try {
    answer({ partyKind: "person", name: "Synthetic Person" });
    await assert.rejects(marketApi.getCounterparty("a"));
    answer({ partyKind: "person", name: "Synthetic Person", syntheticTest: true });
    assert.equal((await marketApi.getCounterparty("a")).counterparty?.syntheticTest, true);
    answer(null);
    assert.equal((await marketApi.getCounterparty("a")).counterparty, null);
  } finally {
    globalThis.fetch = original;
  }
});

test("a refusal names the reasons it was given, and no cause for any other code", () => {
  const show = (codes?: string[]) => renderToStaticMarkup(createElement(ParticipationRefusal, { codes }));
  const items = (html: string) => html.match(/<li/g)?.length;
  const two = show(["LEGAL_TEXT_NOT_ACCEPTED", "FEE_DEBT_OVERDUE"]);
  assert.match(two, /LEGAL_TEXT_NOT_ACCEPTED.*href="\/account\/legal".*FEE_DEBT_OVERDUE/);
  assert.equal(items(two), 2);
  for (const codes of [undefined, [], ["SYNTHETIC_NEW_CODE"], ["RESTRICTED", "SYNTHETIC_NEW_CODE"], ["constructor"]]) {
    const html = show(codes);
    assert.equal(items(html), 1);
    assert.match(html, /reason\.RESTRICTED/);
  }
  for (const lang of ["fa", "en"]) {
    const words = JSON.parse(readFileSync(new URL(`../../../public/locales/${lang}/market.json`, import.meta.url), "utf8")).eligibility;
    assert.deepEqual(Object.keys(words.reason).sort(), Object.keys(PARTICIPATION_REASONS).sort());
    for (const to of Object.values(PARTICIPATION_REASONS)) if (to) assert.ok(words.goTo[to.split("/").pop() ?? ""]);
  }
});
