import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  addDecimal, compareDecimal, formatDecimal, isOnGrid, multiplyDecimal, normalizeDigits, parseDecimal, subtractDecimal,
} from "./decimal.ts";
import { nextPrice, offerHints } from "./rules.ts";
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
