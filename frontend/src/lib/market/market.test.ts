import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  addDecimal, compareDecimal, formatDecimal, formatScore, isOnGrid, multiplyDecimal, normalizeDigits, parseDecimal, roundDecimal, subtractDecimal,
} from "./decimal.ts";
import { daysInMonth, instantToParts, partsToInstant, toGregorian, toJalali } from "./calendar.ts";
import { canStore, draftProblems, initialValues, resumeStep, stepProblems, STEPS } from "./draft.ts";
import { offerGroup } from "./offers.ts";
import { nextPrice, offerHints } from "./rules.ts";
import type { MyOfferRow } from "./types.ts";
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
  const files = ["MarketParts.tsx", "MarketplaceList.tsx", "OpportunityTerms.tsx", "OpportunityDetail.tsx", "OpportunityForm.tsx", "MyLists.tsx", "CompetitionWorkspace.tsx"];
  const missing: string[] = [];
  for (const file of files) {
    const source = readFileSync(join(dir, file), "utf8");
    for (const match of source.matchAll(/"market:([A-Za-z0-9_.]+)"/g)) {
      if (!has(match[1])) missing.push(`${file}: ${match[1]}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("market pages are gated by the preview flag and never added to the shell navigation", () => {
  const shell = readFileSync(join(root, "src/components/shell/AuthenticatedAppShell.tsx"), "utf8");
  assert.equal(/\/market|\/opportunities|\/offers/.test(shell), false);
  for (const page of ["market/index.tsx", "market/[id]/index.tsx", "market/[id]/compete.tsx", "opportunities/index.tsx", "opportunities/new.tsx", "opportunities/[id].tsx", "offers/index.tsx"]) {
    const source = readFileSync(join(root, "src/pages", page), "utf8");
    assert.match(source, /market(Static|Id)Props/, page);
  }
  const props = readFileSync(join(root, "src/lib/market/pageProps.ts"), "utf8");
  assert.equal((props.match(/MARKET_PREVIEW_ENABLED/g) ?? []).length >= 3, true);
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

test("calendar: Jalali and Gregorian dates convert both ways, including leap years", () => {
  assert.deepEqual(toJalali(2026, 3, 21), [1405, 1, 1]);
  assert.deepEqual(toJalali(2025, 3, 20), [1403, 12, 30]);
  assert.deepEqual(toJalali(2026, 12, 23), [1405, 10, 2]);
  assert.deepEqual(toGregorian(1405, 1, 1), [2026, 3, 21]);
  assert.deepEqual(toGregorian(1403, 12, 30), [2025, 3, 20]);
  assert.equal(daysInMonth("jalali", 1403, 12), 30);
  assert.equal(daysInMonth("jalali", 1404, 12), 29);
  assert.equal(daysInMonth("jalali", 1405, 6), 31);
  assert.equal(daysInMonth("jalali", 1405, 7), 30);
  assert.equal(daysInMonth("gregorian", 2028, 2), 29);
  for (let day = 0; day < 1500; day += 1) {
    const date = new Date(Date.UTC(2024, 0, 1 + day));
    const g: [number, number, number] = [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()];
    assert.deepEqual(toGregorian(...toJalali(...g)), g);
  }
});

test("calendar: the same instant is stored whichever calendar it was chosen in", () => {
  const iso = "2026-12-23T10:00:00.000Z";
  assert.deepEqual(instantToParts(iso, "jalali"), { year: 1405, month: 10, day: 2, hour: 13, minute: 30 });
  assert.deepEqual(instantToParts(iso, "gregorian"), { year: 2026, month: 12, day: 23, hour: 13, minute: 30 });
  assert.equal(partsToInstant({ year: 1405, month: 10, day: 2, hour: 13, minute: 30 }, "jalali"), iso);
  assert.equal(partsToInstant({ year: 2026, month: 12, day: 23, hour: 13, minute: 30 }, "gregorian"), iso);
  // Just after midnight in Tehran is still the previous day in UTC.
  assert.equal(partsToInstant({ year: 1405, month: 1, day: 1, hour: 0, minute: 15 }, "jalali"), "2026-03-20T20:45:00.000Z");
  assert.equal(partsToInstant({ year: 1404, month: 12, day: 30, hour: 10, minute: 0 }, "jalali"), null);
  assert.equal(partsToInstant({ year: 2027, month: 2, day: 30, hour: 10, minute: 0 }, "gregorian"), null);
  assert.equal(instantToParts("not a date", "jalali"), null);
});

test("draft stages: problems use the server's codes, belong to one stage, and decide where a draft reopens", () => {
  const empty = initialValues(null);
  assert.equal(canStore(empty), false);
  assert.equal(canStore({ ...empty, quantityCap: "۱۰۰" }), true);
  assert.equal(resumeStep(empty), 0);
  const complete = {
    ...empty, title: "SN-150", mode: "auction" as const, quantityCap: "100", quantityUnit: "kg", minimumQuantity: "10", quantityStep: "5",
    priceUnit: "IRR/kg", basePrice: "1000", priceStep: "50", priceWeight: "70", quantityWeight: "30",
    startTime: "2027-01-01T10:00:00.000Z", endTime: "2027-01-01T11:00:00.000Z",
  };
  assert.deepEqual(draftProblems(complete), {});
  assert.equal(resumeStep(complete), STEPS.length - 1);
  const flawed = draftProblems({ ...complete, quantityWeight: "40", endTime: "2027-01-01T09:00:00.000Z", basePrice: "abc", maxPriceStep: "75" });
  assert.deepEqual(flawed, {
    basePrice: "INVALID", maxPriceStep: "NOT_A_MULTIPLE_OF_PRICE_STEP", priceWeight: "WEIGHTS_MUST_TOTAL_100", endTime: "END_NOT_AFTER_START",
  });
  assert.deepEqual(Object.keys(stepProblems(flawed, 2)).sort(), ["basePrice", "maxPriceStep"]);
  assert.equal(resumeStep({ ...complete, quantityWeight: "40" }), 3);
  // A field that does not apply to the chosen type is neither required nor sent.
  assert.deepEqual(draftProblems({ ...complete, mode: "tender", maxPriceStep: "75" }), {});
  assert.deepEqual(draftProblems({ ...complete, divisible: false, minimumQuantity: "30", quantityStep: "40" }), { quantityCap: "CAP_OFF_QUANTITY_GRID" });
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
