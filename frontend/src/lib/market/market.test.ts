import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  addDecimal, compareDecimal, formatDecimal, formatScore, isOnGrid, multiplyDecimal, normalizeDigits, parseDecimal, roundDecimal, subtractDecimal,
} from "./decimal.ts";
import { instantToParts, partsToInstant } from "./calendar.ts";
import {
  allowedUnits, attributeProblems, categoryTree, documentGaps, formatDay, requirementsFor, specificationText, uploadContentType,
} from "./catalog.ts";
import { blockingFields, canStore, draftProblems, initialValues, resumeStep, stepProblems, STEPS, toDraftInput } from "./draft.ts";
import {
  canConfirm, CONFIRMATION_REFUSALS, CONFIRMATION_STATES, endsRequest, nextCodeAt, noteVariant, outcomeUnknown, setKey, stateOfRow, windowOver,
} from "./confirmation.ts";
import { marketErrorCode } from "./error-code.ts";
import { offerGroup } from "./offers.ts";
import { isPaused, nextPrice, offerHints } from "./rules.ts";
import { OPERATING_HOURS_REASONS, scheduleRefusalDetail, WEEKDAYS } from "./schedule-refusal.ts";
import { latestRead } from "./useLoad.ts";
import type { AllocationConfirmation, Catalog, MarketDocument, MyOfferRow, SpecificationAttribute } from "./types.ts";
import { formatInstant, fromPlatformInput, remaining, serverOffsetMs, toPlatformInput } from "./time.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");

test("decimal: Persian and Arabic digits and separators are read as plain decimals", () => {
  assert.equal(normalizeDigits("۱۲٬۳۴۵٫۵۰"), "12345.50");
  assert.equal(parseDecimal("۱۲٬۳۴۵٫۵۰"), "12345.5");
  assert.equal(parseDecimal("٠٠١٢"), "12");
  assert.equal(parseDecimal("1,250,000"), "1250000");
  assert.equal(parseDecimal("0.000"), "0");
  for (const bad of ["", "1e3", "-5", "1.2.3", "abc", ".5", "5.", "1.1234567890123456789"]) {
    assert.equal(parseDecimal(bad), null, bad);
  }
});

test("decimal: arithmetic is exact where binary floating point is not", () => {
  assert.equal(addDecimal("0.1", "0.2"), "0.3");
  assert.equal(subtractDecimal("1", "0.9"), "0.1");
  assert.equal(subtractDecimal("0.9", "1"), "-0.1");
  assert.equal(multiplyDecimal("1234567890123456789.123", "1000.001"), "1234569124691346912579.789123");
  assert.equal(compareDecimal("10", "9.999999999999999999"), 1);
  assert.equal(compareDecimal("1.50", "1.5"), 0);
  assert.equal(isOnGrid("1000.3", "1000", "0.1"), true);
  assert.equal(isOnGrid("1000.35", "1000", "0.1"), false);
  assert.equal(isOnGrid("900", "1000", "50"), true);
});

test("decimal: presentation groups digits and never rounds", () => {
  assert.equal(formatDecimal("1234567.891", "en"), "1,234,567.891");
  assert.equal(formatDecimal("1234567.891", "fa"), "۱٬۲۳۴٬۵۶۷٫۸۹۱");
  assert.equal(formatDecimal("0.000000000000000001", "en"), "0.000000000000000001");
  assert.equal(formatDecimal(null, "fa"), "—");
});

const auction = {
  mode: "auction" as const, divisible: true, basePrice: "1000", priceStep: "50", maxPriceStep: "200",
  quantityCap: "100", minimumQuantity: "10", quantityStep: "5",
};
const tender = { ...auction, mode: "tender" as const, maxPriceStep: null };

test("offer hints use the server's own rejection codes", () => {
  assert.deepEqual(offerHints(auction, null, "1050", "20"), []);
  assert.deepEqual(offerHints(auction, null, "1000", "20"), ["PRICE_WRONG_DIRECTION"]);
  assert.deepEqual(offerHints(auction, null, "1075", "20"), ["PRICE_OFF_GRID"]);
  assert.deepEqual(offerHints(auction, null, "1050", "22"), ["QUANTITY_OFF_GRID"]);
  assert.deepEqual(offerHints(auction, null, "1050", "5"), ["QUANTITY_BELOW_MINIMUM"]);
  assert.deepEqual(offerHints(auction, null, "1050", "105"), ["QUANTITY_ABOVE_CAP"]);
  assert.deepEqual(offerHints({ ...auction, divisible: false }, null, "1050", "50"), ["QUANTITY_MUST_COVER_WHOLE"]);
  const current = { unitPrice: "1100", quantity: "20" };
  assert.deepEqual(offerHints(auction, current, "1100", "20"), ["REVISION_WITHOUT_CHANGE"]);
  assert.deepEqual(offerHints(auction, current, "1050", "20"), ["PRICE_WRONG_DIRECTION"]);
  assert.deepEqual(offerHints(auction, current, "1350", "20"), ["PRICE_STEP_ABOVE_MAXIMUM"]);
  assert.deepEqual(offerHints(auction, current, "1150", "15"), ["QUANTITY_DECREASE"]);
  assert.deepEqual(offerHints(auction, current, "1100", "25"), []);
  assert.deepEqual(offerHints(tender, null, "950", "20"), []);
  assert.deepEqual(offerHints(tender, null, "1050", "20"), ["PRICE_WRONG_DIRECTION"]);
  assert.deepEqual(offerHints(tender, { unitPrice: "900", quantity: "20" }, "950", "20"), ["PRICE_WRONG_DIRECTION"]);
});

test("next valid price moves one step in the competitive direction", () => {
  assert.equal(nextPrice(auction, null), "1050");
  assert.equal(nextPrice(auction, { unitPrice: "1200", quantity: "20" }), "1250");
  assert.equal(nextPrice(tender, null), "950");
  assert.equal(nextPrice({ ...tender, basePrice: "50" }, null), null);
});

test("time: countdown uses the server clock and platform time is Tehran", () => {
  const offset = serverOffsetMs("2027-01-01T10:00:05.000Z", Date.parse("2027-01-01T10:00:00.000Z"));
  assert.equal(offset, 5000);
  const left = remaining("2027-01-02T11:01:02.000Z", Date.parse("2027-01-01T10:00:00.000Z"));
  assert.deepEqual([left.days, left.hours, left.minutes, left.seconds], [1, 1, 1, 2]);
  assert.equal(remaining("2027-01-01T09:00:00.000Z", Date.parse("2027-01-01T10:00:00.000Z")).totalMs, 0);
  assert.equal(fromPlatformInput("2027-01-01T13:30"), "2027-01-01T10:00:00.000Z");
  assert.equal(toPlatformInput("2027-01-01T10:00:00.000Z"), "2027-01-01T13:30");
  assert.equal(fromPlatformInput("not a date"), null);
  assert.match(formatInstant("2027-01-01T10:00:00.000Z", "en"), /1 Jan 2027.*13:30/);
  assert.match(formatInstant("2027-01-01T10:00:00.000Z", "fa"), /۱۴۰۵/);
});

function keys(value: unknown, prefix = ""): string[] {
  if (value === null || typeof value !== "object") return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => keys(v, prefix ? `${prefix}.${k}` : k));
}

test("locales: Persian and English market texts have the same keys and no empty text", () => {
  const load = (locale: string) => JSON.parse(readFileSync(join(root, `public/locales/${locale}/market.json`), "utf8"));
  const fa = load("fa");
  const en = load("en");
  assert.deepEqual(keys(fa).sort(), keys(en).sort());
  for (const [locale, data] of [["fa", fa], ["en", en]] as const) {
    const flat = JSON.stringify(data);
    assert.equal(/":\s*""/.test(flat), false, `${locale} has empty text`);
  }
  // Persian texts are written in Persian.
  const latinOnly = keys(fa).filter((key) => {
    const text = key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], fa) as string;
    return !/[\u0600-\u06FF]/.test(text);
  });
  assert.deepEqual(latinOnly, []);
});

test("every text key used by the market components exists in both locales", () => {
  const fa = JSON.parse(readFileSync(join(root, "public/locales/fa/market.json"), "utf8"));
  const has = (key: string) => key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], fa) !== undefined;
  const dir = join(root, "src/components/market");
  const files = ["MarketParts.tsx", "MarketplaceList.tsx", "OpportunityTerms.tsx", "OpportunityDetail.tsx", "OpportunityForm.tsx", "MyLists.tsx", "MarketPage.tsx", "MarketNotice.tsx", "CompetitionWorkspace.tsx", "AllocationPanel.tsx", "Counterparty.tsx", "../finance/Invoices.tsx", "../finance/Receipts.tsx"];
  const missing: string[] = [];
  for (const file of files) {
    const source = readFileSync(join(dir, file), "utf8");
    for (const match of source.matchAll(/"market:([A-Za-z0-9_.]+)"/g)) {
      if (!has(match[1])) missing.push(`${file}: ${match[1]}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("refusals that need their own text have their own text in both languages", () => {
  for (const locale of ["fa", "en"]) {
    const { errors } = JSON.parse(readFileSync(join(root, `public/locales/${locale}/market.json`), "utf8"));
    for (const code of ["TRADING_PARTY_NOT_ESTABLISHED", "PARTICIPATION_CONTEXT_UNAVAILABLE", "MARKET_READ_ONLY", "FEE_CONDITIONS_NOT_BOUND", "OUTSIDE_OPERATING_HOURS", "COMPETITION_ENDS_AFTER_DELIVERY_START"]) assert.ok(errors[code], `${locale} ${code}`);
  }
});

test("a paused competition is closed only when the server says so, and its texts name nobody (D-242)", () => {
  assert.equal(isPaused({ status: "open", paused: true }), true);
  for (const state of [{ status: "open" }, { status: "open", paused: false }, { status: "cancelled", paused: true }, { status: "ended", paused: true }] as const) {
    assert.equal(isPaused(state), false, JSON.stringify(state));
  }
  for (const locale of ["fa", "en"]) {
    const texts = JSON.parse(readFileSync(join(root, `public/locales/${locale}/market.json`), "utf8"));
    const said = [
      texts.rejections.COMPETITION_FROZEN, texts.errors.COMPETITION_FROZEN, texts.closure.frozen_at_original_end,
      texts.competitionStatus.paused, texts.workspace.pausedTitle, texts.workspace.pausedBody, texts.autobid.pausedStop, texts.autobid.pausedOff,
    ];
    for (const text of said) {
      assert.ok(text, locale);
      assert.equal(/برگزارکننده|هویت|احراز|گذرنامه|organi[sz]er|identity|verification|passport/i.test(text), false, text);
    }
  }
});

test("every refusal of the shared file check has its own text", () => {
  for (const locale of ["fa", "en"]) {
    const { errors } = JSON.parse(readFileSync(join(root, `public/locales/${locale}/market.json`), "utf8"));
    const codes = ["TYPE_NOT_ALLOWED", "TOO_LARGE", "UNREADABLE", "IMAGE_TOO_LARGE", "TOO_MANY_PAGES", "PROTECTED", "ACTIVE_CONTENT"];
    const texts = codes.map((code) => errors[`DOCUMENT_${code}`]);
    assert.ok(texts.every(Boolean), locale);
    assert.equal(new Set(texts).size, codes.length, locale);
  }
});

test("result confirmation: every state, refusal and side has its own text in both languages (D-291)", () => {
  for (const locale of ["fa", "en"]) {
    const { confirmation } = JSON.parse(readFileSync(join(root, `public/locales/${locale}/market.json`), "utf8"));
    for (const state of CONFIRMATION_STATES) {
      for (const text of [confirmation.state[state], confirmation.note.organizer[state], confirmation.note.participant[state]]) assert.ok(text, `${locale} ${state}`);
    }
    for (const code of [...CONFIRMATION_REFUSALS, "codeUnknown", "confirmUnknown"]) assert.ok(confirmation.error[code], `${locale} ${code}`);
    for (const variant of ["held", "late", "referred"]) assert.ok(confirmation[variant], `${locale} ${variant}`);
  }
});

test("result confirmation: only the server's clock and state open the step", () => {
  const view: AllocationConfirmation = {
    allocationId: "a", state: "announced", ownConfirmedAt: null, otherSidePending: true, confirmDeadline: "2027-01-02T10:00:00.000Z", windowHeld: false, referredAt: null,
    serverTime: "2027-01-02T09:59:59.999Z", establishedAt: null, endReason: null,
  };
  assert.deepEqual(CONFIRMATION_STATES.filter((state) => canConfirm({ ...view, state })), ["announced", "awaiting_you"]);
  // The window ends at its last instant, as in the service.
  assert.equal(windowOver(view), false);
  assert.equal(canConfirm({ ...view, serverTime: view.confirmDeadline! }), false);
  // While the service holds the window nothing runs out and nothing can be confirmed.
  const held = { ...view, confirmDeadline: null, windowHeld: true };
  assert.equal(canConfirm(held), false);
  assert.equal(noteVariant(held), "held");
  assert.equal(noteVariant(view), null);
  assert.equal(noteVariant({ ...view, serverTime: view.confirmDeadline! }), "late");
  assert.equal(noteVariant({ ...view, state: "establishment_pending", referredAt: view.serverTime }), "referred");
  assert.equal(noteVariant({ ...view, state: "suspended", serverTime: view.confirmDeadline! }), null);
  assert.equal(stateOfRow({ status: "provisional", releaseReason: null }), null);
  assert.equal(stateOfRow({ status: "finalized", releaseReason: null }), "established");
  assert.equal(stateOfRow({ status: "released", releaseReason: "response_deadline_expired" }), "lapsed");
  assert.equal(stateOfRow({ status: "released", releaseReason: "declined_by_participant" }), "released");
  assert.equal(setKey(["b", "a"]), setKey(["a", "b"]));
  assert.notEqual(setKey(["a"]), setKey(["a", "b"]));
});

test("result confirmation: a lost answer is never told as a refusal, and a refusal never as lost", () => {
  assert.equal(outcomeUnknown("code", "NETWORK", 0), true);
  assert.equal(outcomeUnknown("code", "CONFIRMATION_SMS_OUTCOME_UNKNOWN", 503), true);
  assert.equal(outcomeUnknown("code", "CONFIRMATION_SMS_NOT_SENT", 503), false);
  assert.equal(outcomeUnknown("code", "CONFIRMATION_NOT_AVAILABLE", 503), false);
  // The service answers a check that timed out with the same code.
  assert.equal(outcomeUnknown("confirm", "CONFIRMATION_NOT_AVAILABLE", 503), true);
  assert.equal(outcomeUnknown("confirm", "IDENTITY_UNAVAILABLE", 503), false);
  assert.equal(outcomeUnknown("confirm", "CONFIRMATION_CODE_INVALID", 400), false);
  for (const code of ["CONFIRMATION_CODE_INVALID", "CONFIRMATION_RESEND_TOO_EARLY", "NETWORK"]) assert.equal(endsRequest(code), false, code);
  for (const code of ["CONFIRMATION_SET_CHANGED", "CONFIRMATION_DEADLINE_PASSED", "CONFIRMATION_ATTEMPTS_EXCEEDED"]) assert.equal(endsRequest(code), true, code);
  assert.equal(nextCodeAt({ resend_available_at: "2027-01-01T10:00:00.000Z" }), Date.parse("2027-01-01T10:00:00.000Z"));
  assert.equal(nextCodeAt({ retry_at: "2027-01-01T10:00:00.000Z" }), Date.parse("2027-01-01T10:00:00.000Z"));
  assert.equal(nextCodeAt(undefined), null);
});

test("a refused schedule names the rule and the hours the server stated, and guesses nothing", () => {
  for (const locale of ["fa", "en"]) {
    const texts = JSON.parse(readFileSync(join(root, `public/locales/${locale}/market.json`), "utf8"));
    const t = (key: string, values: Record<string, string> = {}) => {
      const text = key.replace("market:", "").split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], texts);
      assert.equal(typeof text, "string", `${locale} ${key}`);
      return (text as string).replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
        assert.ok(values[name], `${locale} ${key} ${name}`);
        return values[name];
      });
    };
    const said = (details?: Record<string, unknown>) => scheduleRefusalDetail("OUTSIDE_OPERATING_HOURS", details, t, locale);
    const hours = { open: "08:00", close: "20:00", timeZone: "Asia/Tehran" };
    const seen = new Set<string>();
    for (const reason of OPERATING_HOURS_REASONS) for (const weekday of WEEKDAYS) seen.add(said({ reason, weekday, ...hours })!);
    assert.equal(seen.size, 1 + 3 * WEEKDAYS.length);
    const late = said({ reason: "ENDS_AFTER_CLOSING", weekday: "saturday", ...hours })!;
    for (const part of locale === "fa" ? ["شنبه", "۰۸:۰۰", "۲۰:۰۰", "تهران"] : ["Saturday", "08:00", "20:00", "Tehran"]) assert.ok(late.includes(part), part);
    assert.ok(said({ reason: "ENDS_AFTER_CLOSING", weekday: "saturday", ...hours, timeZone: "Etc/GMT+8" })!.includes("Etc/GMT+8"));
    for (const unusable of [undefined, {}, { reason: "OTHER" }, { reason: "DAY_CLOSED" }, { reason: "ENDS_AFTER_CLOSING", weekday: "saturday" }]) assert.equal(said(unusable), null);
    const end = "2026-12-23T20:30:00.000Z";
    assert.ok(scheduleRefusalDetail("COMPETITION_ENDS_AFTER_DELIVERY_START", { latestEnd: end }, t, locale)!.endsWith(formatInstant(end, locale)));
    assert.equal(scheduleRefusalDetail("COMPETITION_ENDS_AFTER_DELIVERY_START", {}, t, locale), null);
    assert.equal(scheduleRefusalDetail("DURATION_OUT_OF_RANGE", { reason: "DAY_CLOSED", weekday: "friday" }, t, locale), null);
  }
});

test("the pages made for a command are closed without the preview flag, and the shell names no market route", () => {
  const shell = readFileSync(join(root, "src/components/shell/AuthenticatedAppShell.tsx"), "utf8");
  assert.equal(/\/market|\/opportunities|\/offers/.test(shell), false);
  for (const page of ["market/[id]/compete.tsx", "opportunities/new.tsx"]) {
    const source = readFileSync(join(root, "src/pages", page), "utf8");
    assert.match(source, / = marketCommand(Static|Id)Props;/, page);
  }
});

test("score: shown to two places, rounded half up from the exact string, never by floating point", () => {
  assert.equal(roundDecimal("94.166666666666", 2), "94.17");
  assert.equal(roundDecimal("94.164999", 2), "94.16");
  assert.equal(roundDecimal("0.005", 2), "0.01");
  assert.equal(roundDecimal("99.995", 2), "100");
  assert.equal(roundDecimal("1.005", 2), "1.01");
  assert.equal(roundDecimal("100", 2), "100");
  assert.equal(roundDecimal("70.5", 2), "70.5");
  assert.equal(roundDecimal("12345678901234567890.125", 2), "12345678901234567890.13");
  assert.equal(formatScore("94.166666666666", "en"), "94.17");
  assert.equal(formatScore(null, "en"), "—");
});

test("calendar: a platform-time day and time are stored as one UTC instant", () => {
  const iso = "2026-12-23T10:00:00.000Z";
  assert.deepEqual(instantToParts(iso), { day: "2026-12-23", hour: 13, minute: 30 });
  assert.equal(partsToInstant({ day: "2026-12-23", hour: 13, minute: 30 }), iso);
  // Just after midnight in Tehran is still the previous day in UTC.
  assert.equal(partsToInstant({ day: "2026-03-21", hour: 0, minute: 15 }), "2026-03-20T20:45:00.000Z");
  assert.deepEqual(instantToParts("2026-03-20T20:45:00.000Z"), { day: "2026-03-21", hour: 0, minute: 15 });
  assert.equal(partsToInstant({ day: "2027-02-30", hour: 10, minute: 0 }), null);
  assert.equal(partsToInstant({ day: "۱۴۰۵/۱۰/۰۲", hour: 10, minute: 0 }), null);
  assert.equal(partsToInstant({ day: "2026-12-23", hour: 24, minute: 0 }), null);
  assert.equal(instantToParts("not a date"), null);
});

test("draft stages: problems use the server's codes, belong to one stage, and decide where a draft reopens", () => {
  const empty = initialValues(null);
  assert.equal(canStore(empty), false);
  assert.equal(canStore({ ...empty, quantityCap: "۱۰۰" }), true);
  assert.equal(resumeStep(empty), 0);
  const complete = {
    ...empty, title: "SN-150", mode: "auction" as const, categoryId: "c-base", quantityCap: "100", quantityUnit: "kg", minimumQuantity: "10", quantityStep: "5",
    priceUnit: "IRR/kg", basePrice: "1000", priceStep: "50", priceWeight: "70", quantityWeight: "30",
    startTime: "2027-01-01T10:00:00.000Z", endTime: "2027-01-01T11:00:00.000Z",
  };
  assert.deepEqual(draftProblems(complete), {});
  assert.equal(resumeStep(complete), STEPS.length - 1);
  // A product category is required at submission (Decision D-146) and belongs to the first stage.
  assert.deepEqual(draftProblems({ ...complete, categoryId: "" }), { categoryId: "REQUIRED" });
  assert.equal(resumeStep({ ...complete, categoryId: "" }), 0);
  const flawed = draftProblems({ ...complete, quantityWeight: "40", endTime: "2027-01-01T09:00:00.000Z", basePrice: "abc", maxPriceStep: "75" });
  assert.deepEqual(flawed, {
    basePrice: "INVALID", maxPriceStep: "NOT_A_MULTIPLE_OF_PRICE_STEP", priceWeight: "WEIGHTS_MUST_TOTAL_100", endTime: "END_NOT_AFTER_START",
  });
  assert.deepEqual(Object.keys(stepProblems(flawed, 2)).sort(), ["basePrice", "maxPriceStep"]);
  assert.equal(resumeStep({ ...complete, quantityWeight: "40" }), 3);
  // A field that does not apply to the chosen type is neither required nor sent.
  assert.deepEqual(draftProblems({ ...complete, mode: "tender", maxPriceStep: "75" }), {});
  assert.deepEqual(draftProblems({ ...complete, divisible: false, minimumQuantity: "30", quantityStep: "40" }), {
    quantityCap: "NOT_A_MULTIPLE_OF_QUANTITY_STEP", minimumQuantity: "NOT_A_MULTIPLE_OF_QUANTITY_STEP",
  });
  // Decisions D-235, D-244: every quantity is an exact multiple of the step; the form says so before sending.
  assert.deepEqual(draftProblems({ ...complete, quantityCap: "102" }), { quantityCap: "NOT_A_MULTIPLE_OF_QUANTITY_STEP" });
  assert.deepEqual(draftProblems({ ...complete, minimumQuantity: "12" }), { minimumQuantity: "NOT_A_MULTIPLE_OF_QUANTITY_STEP" });
  assert.deepEqual(draftProblems({ ...complete, minAllocationQuantity: "12.5", minTotalAllocation: "52" }), {
    minAllocationQuantity: "NOT_A_MULTIPLE_OF_QUANTITY_STEP", minTotalAllocation: "NOT_A_MULTIPLE_OF_QUANTITY_STEP",
  });
  assert.deepEqual(draftProblems({ ...complete, quantityCap: "10", minimumQuantity: "0.3", quantityStep: "0.1", minTotalAllocation: "0.7" }), {});
  // Such a problem is shown at once and keeps the draft from being stored; other problems do not.
  assert.deepEqual(blockingFields(draftProblems({ ...complete, quantityCap: "102", minTotalAllocation: "52" })), ["quantityCap", "minTotalAllocation"]);
  // Changing the step alone makes the quantities that no longer fit blocking.
  assert.deepEqual(blockingFields(draftProblems({ ...complete, quantityStep: "7" })), ["quantityCap", "minimumQuantity"]);
  assert.deepEqual(blockingFields(draftProblems({ ...complete, quantityWeight: "40", categoryId: "" })), []);
  assert.deepEqual(blockingFields(draftProblems(complete)), []);
  // A draft with no step yet has nothing to compare with and stays storable.
  assert.deepEqual(blockingFields(draftProblems({ ...empty, quantityCap: "102" })), []);
  assert.deepEqual(draftProblems({ ...complete, mode: "tender", basePrice: "50" }), { priceStep: "NO_VALID_PRICE_BELOW_BASE" });
});

test("my offers: each offer falls in exactly one documented group", () => {
  const base: MyOfferRow = {
    offerId: "o", opportunityId: "p", title: "T", priceUnit: null, quantityUnit: null, withdrawalDeadline: null, status: "active", mode: "auction",
    transactionCurrency: "IRR", unitPrice: "1", quantity: "1", versionNo: 1, rank: 1, startTime: "2027-01-01T10:00:00.000Z",
    endTime: "2027-01-01T11:00:00.000Z", competitionPhase: "open", competitionOutcome: null, allocation: null, updatedAt: "2027-01-01T10:00:00.000Z",
  };
  const during = Date.parse("2027-01-01T10:30:00.000Z");
  const after = Date.parse("2027-01-01T11:30:00.000Z");
  const allocation = { allocationId: "a", quantity: "1", reserveInvitation: false, reservationExpiresAt: null, confirmedAt: null };
  assert.equal(offerGroup(base, during), "active");
  assert.equal(offerGroup(base, after), "pending");
  assert.equal(offerGroup({ ...base, competitionPhase: "closed", competitionOutcome: "allocating" }, after), "pending");
  assert.equal(offerGroup({ ...base, competitionPhase: "closed", competitionOutcome: "closed_no_winner" }, after), "unsuccessful");
  assert.equal(offerGroup({ ...base, competitionPhase: "cancelled" }, during), "unsuccessful");
  assert.equal(offerGroup({ ...base, allocation: { ...allocation, status: "provisional" } }, after), "provisional");
  assert.equal(offerGroup({ ...base, allocation: { ...allocation, status: "provisional", reserveInvitation: true } }, after), "reserve");
  assert.equal(offerGroup({ ...base, allocation: { ...allocation, status: "finalized" } }, after), "confirmed");
  assert.equal(offerGroup({ ...base, allocation: { ...allocation, status: "released" } }, after), "unsuccessful");
  assert.equal(offerGroup({ ...base, status: "withdrawn" }, during), "withdrawn");
  assert.equal(offerGroup({ ...base, status: "invalidated", allocation: { ...allocation, status: "finalized" } }, after), "invalidated");
});

const attribute = (over: Partial<SpecificationAttribute>): SpecificationAttribute => ({
  key: "k", labelFa: "ک", labelEn: "K", dataType: "decimal", required: false, unitCode: null, unitLabel: null, minValue: null, maxValue: null,
  maxLength: null, options: null, helpFa: null, helpEn: null, displayOrder: 0, applicability: "organizer_specification", visibility: "public",
  ...over,
} as SpecificationAttribute);

const catalog: Catalog = {
  categories: [
    { categoryId: "c-oil", parentCategoryId: null, code: "oil", labelFa: "روغن", labelEn: "Oil", descriptionFa: null, descriptionEn: null, template: null },
    {
      categoryId: "c-base", parentCategoryId: "c-oil", code: "base", labelFa: "روغن پایه", labelEn: "Base oil", descriptionFa: null, descriptionEn: null,
      template: {
        templateVersionId: "t1", versionNo: 2, quantityUnits: ["kg"], priceUnits: [], packagingCodes: ["bulk"],
        attributes: [
          attribute({ key: "viscosity", required: true, minValue: "1", maxValue: "500" }),
          attribute({ key: "grade", dataType: "single_select", options: [{ value: "g1", labelFa: "گروه ۱", labelEn: "Group I" }] }),
          attribute({ key: "licence", dataType: "boolean", required: true, applicability: "participant_requirement" }),
        ],
        documentRequirements: [
          { key: "coa", labelFa: "برگهٔ آنالیز", labelEn: "Certificate of analysis", party: "organizer", required: true },
          { key: "permit", labelFa: "مجوز", labelEn: "Permit", party: "participant", required: true },
        ],
      },
    },
  ],
  products: [{ productId: "p1", categoryId: "c-base", nameFa: "اس‌ان ۱۵۰", nameEn: "SN-150", grade: null, descriptionFa: null, descriptionEn: null, standardReference: null }],
  units: [
    { code: "kg", kind: "quantity", labelFa: "کیلوگرم", labelEn: "Kilogram" }, { code: "bbl", kind: "quantity", labelFa: "بشکه", labelEn: "Barrel" },
    { code: "IRR/kg", kind: "price", labelFa: "ریال بر کیلوگرم", labelEn: "IRR per kg" },
  ],
  packaging: [{ code: "bulk", labelFa: "فله", labelEn: "Bulk" }, { code: "drum", labelFa: "بشکه", labelEn: "Drum" }],
  deliveryBases: [{ code: "exw", scope: "domestic", labelFa: "تحویل درب کارخانه", labelEn: "Ex works" }],
} as unknown as Catalog;

test("catalog: the template of the chosen category decides units, attributes and documents", () => {
  assert.deepEqual(categoryTree(catalog).map((row) => [row.category.code, row.depth]), [["oil", 0], ["base", 1]]);
  const template = catalog.categories[1].template;
  assert.deepEqual(allowedUnits(catalog, template, "quantity").map((u) => u.code), ["kg"]);
  // An empty approved list means every active unit of that kind.
  assert.deepEqual(allowedUnits(catalog, template, "price").map((u) => u.code), ["IRR/kg"]);
  assert.deepEqual(requirementsFor(template, [{ key: "coa", labelFa: "", labelEn: "", party: "organizer", required: false }], "organizer").length, 1);
  assert.deepEqual(requirementsFor(template, [{ key: "x", labelFa: "", labelEn: "", party: "participant", required: false }], "participant").map((d) => d.key), ["permit", "x"]);
});

test("catalog: typed values use exact decimals and the server's problem codes", () => {
  const attributes = catalog.categories[1].template!.attributes;
  assert.deepEqual(attributeProblems(attributes.slice(0, 2), { viscosity: "۳۲٫۵", grade: "g1" }, true), { problems: {}, values: { viscosity: "32.5", grade: "g1" } });
  assert.deepEqual(attributeProblems(attributes.slice(0, 2), { viscosity: "500.0001", grade: "g9" }, true).problems, { viscosity: "ABOVE_MAXIMUM", grade: "NOT_AN_OPTION" });
  // A draft may be saved with gaps; only a complete check reports a missing required value.
  assert.deepEqual(attributeProblems(attributes.slice(0, 2), {}, false).problems, {});
  assert.deepEqual(attributeProblems(attributes.slice(0, 2), {}, true).problems, { viscosity: "REQUIRED" });
  // A required participant confirmation is not satisfied by "no".
  assert.deepEqual(attributeProblems(attributes.slice(2), { licence: false }, true).problems, { licence: "REQUIRED" });
  assert.equal(specificationText({ ...attributes[1], value: "g1" }, "en", "Yes", "No", "to"), "Group I");
  assert.equal(specificationText(attribute({ dataType: "numeric_range", value: { min: "1", max: "2.5" } }), "en", "Yes", "No", "to"), "1 to 2.5");
  assert.equal(formatDay("2027-03-21", "fa"), "۱۴۰۶/۰۱/۰۱");
  assert.equal(formatDay("2027-03-21", "en"), "2027/03/21");
});

test("catalog: a draft is checked against the catalog as it stands now, not as it stood when saved", () => {
  const base = {
    ...initialValues(null), title: "SN-150", mode: "auction" as const, categoryId: "c-base", productId: "p1", quantityCap: "100", quantityUnit: "kg",
    minimumQuantity: "10", quantityStep: "5", priceUnit: "IRR/kg", basePrice: "1000", priceStep: "50", priceWeight: "70", quantityWeight: "30",
    startTime: "2027-01-01T10:00:00.000Z", endTime: "2027-01-01T11:00:00.000Z", specifications: { viscosity: "32" },
  };
  assert.deepEqual(draftProblems(base, catalog), {});
  assert.deepEqual(toDraftInput(base, catalog).input.specifications, { viscosity: "32" });
  assert.deepEqual(draftProblems({ ...base, specifications: {} }, catalog), { specifications: "SPECIFICATION_INCOMPLETE" });
  // Continuing a draft after the catalog changed: the stale choices are named, in their own stage.
  const changed = draftProblems({ ...base, quantityUnit: "bbl", packagingCode: "drum", productId: "gone" }, catalog);
  assert.deepEqual(changed, { productId: "PRODUCT_NOT_AVAILABLE", quantityUnit: "UNIT_NOT_APPROVED", packagingCode: "PACKAGING_NOT_APPROVED" });
  assert.equal(resumeStep({ ...base, quantityUnit: "bbl" }, catalog), 1);
  assert.deepEqual(draftProblems({ ...base, categoryId: "c-removed" }, catalog).categoryId, "CATEGORY_NOT_AVAILABLE");
  assert.deepEqual(draftProblems({ ...base, categoryId: "c-oil", productId: "" }, catalog).categoryId, "TEMPLATE_NOT_PUBLISHED");
  assert.deepEqual(
    draftProblems({ ...base, deliveryScope: "domestic", deliveryBasisCode: "fob", deliveryStart: "2027-02-10", deliveryEnd: "2027-02-01" }, catalog),
    { deliveryEnd: "DELIVERY_END_BEFORE_START", deliveryBasisCode: "DELIVERY_BASIS_NOT_AVAILABLE" },
  );
});

test("documents: only an accepted type is sent, and submission waits for required clean documents", () => {
  assert.equal(uploadContentType("Analysis.PDF"), "application/pdf");
  assert.equal(uploadContentType("photo.jpeg"), "image/jpeg");
  assert.equal(uploadContentType("macro.docm"), null);
  assert.equal(uploadContentType("noextension"), null);
  const required = requirementsFor(catalog.categories[1].template, [], "organizer");
  const doc = (over: Partial<MarketDocument>) => ({ documentId: "d", kind: "opportunity", requirementKey: "coa", scanStatus: "clean", ...over } as MarketDocument);
  assert.deepEqual(documentGaps(required, []), { missing: ["coa"], unclean: 0 });
  assert.deepEqual(documentGaps(required, [doc({ scanStatus: "pending" })]), { missing: ["coa"], unclean: 1 });
  assert.deepEqual(documentGaps(required, [doc({}), doc({ documentId: "e", requirementKey: null, scanStatus: "infected" })]), { missing: [], unclean: 1 });
  // A participant's own evidence never counts towards the organizer's documents.
  assert.deepEqual(documentGaps(required, [doc({ kind: "offer" })]), { missing: ["coa"], unclean: 0 });
});

test("reads: an overtaken read reports what the latest one reports, in any order of the answers", async () => {
  const settle: Array<(received: boolean) => void> = [];
  const waiting = () => new Promise<boolean>((resolve) => settle.push(resolve));
  for (const [order, received] of [[[0, 1], false], [[1, 0], false], [[0, 1], true], [[1, 0], true]] as const) {
    settle.length = 0;
    const run = latestRead();
    const both = [run(waiting), run(waiting)];
    // The overtaken read itself succeeds; only the later one decides.
    for (const read of order) settle[read](read === 0 ? true : received);
    assert.deepEqual(await Promise.all(both), [received, received]);
  }
  const run = latestRead();
  let latest = true;
  const older = run(async (isLatest) => { await Promise.resolve(); latest = isLatest(); return true; });
  assert.equal(await run(async () => false), false);
  assert.equal(await older, false);
  assert.equal(latest, false, "an overtaken read is told so, and stores nothing");
});

test("errors: a gateway 413 on an upload shows the localized size message (D-156)", () => {
  assert.equal(marketErrorCode(413, null, "DOCUMENT_TOO_LARGE"), "DOCUMENT_TOO_LARGE");
  assert.equal(marketErrorCode(413, null), "UNEXPECTED");
  assert.equal(marketErrorCode(422, { code: "DOCUMENT_TOO_LARGE" }, "DOCUMENT_TOO_LARGE"), "DOCUMENT_TOO_LARGE");
  assert.equal(marketErrorCode(413, { code: "PAYLOAD_TOO_LARGE" }, "DOCUMENT_TOO_LARGE"), "PAYLOAD_TOO_LARGE");
  assert.equal(marketErrorCode(401, null, "DOCUMENT_TOO_LARGE"), "UNAUTHORIZED");
  assert.equal(marketErrorCode(503, { code: "DOCUMENT_STORAGE_UNAVAILABLE" }), "DOCUMENT_STORAGE_UNAVAILABLE");
});
