import assert from "node:assert/strict";
import { allocateByRank, nextReserve, type AllocationConditions, type RankedOffer } from "../../src/domain/allocation";
import { decideAutoBid } from "../../src/domain/autobid";
import { Frac, fromNumeric, parseDecimal } from "../../src/domain/decimal";
import { evaluate, type ScoringOffer, type ScoringParams } from "../../src/domain/scoring";
import { validateOffer, type CompetitionParams, type OfferTerms } from "../../src/domain/validation";
import { feeAmountIrr } from "../../src/competition/closure";
import { test } from "../harness";

const d = (text: string) => parseDecimal(text)!;
const offer = (id: string, price: string, quantity: string, ms = 1000n, reg = 1n): ScoringOffer => ({
  offerId: id, price: d(price), quantity: d(quantity), submissionMs: ms, registrationNumber: reg,
});
const scoring = (mode: "auction" | "tender", wp = "70", wq = "30", qcap = "100"): ScoringParams => ({
  mode, qcap: d(qcap), priceWeight: d(wp), quantityWeight: d(wq),
});

test("decimal: exact arithmetic, no binary floating point", () => {
  assert.equal(d("0.1").add(d("0.2")).eq(d("0.3")), true);
  assert.equal(d("0.1").add(d("0.2")).toDecimal(), "0.3");
  assert.equal(d("1.10").toDecimal(), "1.1");
  assert.equal(d("123456789012345678901234.000000000000000001").toDecimal(), "123456789012345678901234.000000000000000001");
  assert.equal(Frac.of(1n, 3n).toRatio(), "1/3");
  assert.throws(() => Frac.of(1n, 3n).toDecimal());
  assert.equal(Frac.of(2n, 3n).toFixedTruncated(4), "0.6666");
  assert.equal(fromNumeric("15.2500")!.toDecimal(), "15.25");
});

test("decimal: malformed input is refused, never coerced", () => {
  for (const bad of ["", " ", "1e5", "-1", "+1", "1,5", "۱۲", ".5", "5.", "0x10", "NaN", "1.0000000000000000001"]) {
    assert.equal(parseDecimal(bad), null, bad);
  }
  assert.equal(parseDecimal(12 as unknown), null);
  assert.equal(parseDecimal(null), null);
});

test("scoring §10.3 auction golden vector", () => {
  const { ranked, pmin, pmax } = evaluate(scoring("auction"), [
    offer("A", "110", "100", 1n, 1n), offer("B", "120", "50", 2n, 2n), offer("C", "100", "100", 3n, 3n),
  ]);
  assert.equal(pmin!.toDecimal(), "100");
  assert.equal(pmax!.toDecimal(), "120");
  const by = Object.fromEntries(ranked.map((r) => [r.offerId, r]));
  assert.equal(by.A.priceScore.toDecimal(), "50");
  assert.equal(by.A.quantityScore.toDecimal(), "100");
  assert.equal(by.A.finalScore.toDecimal(), "65");
  assert.equal(by.B.finalScore.toDecimal(), "85");
  assert.equal(by.C.finalScore.toDecimal(), "30");
  assert.deepEqual(ranked.map((r) => r.offerId), ["B", "A", "C"]);
});

test("scoring §10.3 tender golden vector (lower price scores higher)", () => {
  const { ranked } = evaluate(scoring("tender"), [
    offer("A", "110", "100", 1n, 1n), offer("B", "120", "50", 2n, 2n), offer("C", "100", "100", 3n, 3n),
  ]);
  const by = Object.fromEntries(ranked.map((r) => [r.offerId, r.finalScore.toDecimal()]));
  assert.deepEqual(by, { A: "65", B: "15", C: "100" });
  assert.deepEqual(ranked.map((r) => r.offerId), ["C", "A", "B"]);
});

test("scoring §10.4 equal price and single offer give PriceScore 100", () => {
  const single = evaluate(scoring("auction"), [offer("A", "110", "40")]);
  assert.equal(single.ranked[0].priceScore.toDecimal(), "100");
  assert.equal(single.ranked[0].finalScore.toDecimal(), "82");
  const equal = evaluate(scoring("tender"), [offer("A", "110", "40", 1n, 1n), offer("B", "110", "80", 2n, 2n)]);
  assert.deepEqual(equal.ranked.map((r) => r.priceScore.toDecimal()), ["100", "100"]);
  assert.deepEqual(equal.ranked.map((r) => r.offerId), ["B", "A"]);
});

test("scoring: non-terminating scores stay exact and are compared exactly (§10.5)", () => {
  const { ranked } = evaluate(scoring("auction", "50", "50"), [
    offer("low", "100", "10", 1n, 1n), offer("mid", "110", "100", 2n, 2n), offer("top", "130", "100", 3n, 3n),
  ]);
  const mid = ranked.find((r) => r.offerId === "mid")!;
  assert.equal(mid.priceScore.toRatio(), "100/3");
  assert.equal(mid.finalScore.toRatio(), "200/3");
});

test("ranking §11: exact tie → earlier submission, then smaller registration number", () => {
  const params = scoring("auction", "50", "50");
  const floor = offer("floor", "100", "10", 1n, 1n);
  // A: PS 100, QS 50 → 75.  B: PS 50, QS 100 → 75.
  const tie = (aMs: bigint, aReg: bigint, bMs: bigint, bReg: bigint) =>
    evaluate(params, [floor, offer("A", "120", "50", aMs, aReg), offer("B", "110", "100", bMs, bReg)])
      .ranked.map((r) => r.offerId);
  assert.deepEqual(tie(500n, 1024n, 400n, 1025n), ["B", "A", "floor"]);
  assert.deepEqual(tie(400n, 1024n, 500n, 1023n), ["A", "B", "floor"]);
  assert.deepEqual(tie(400n, 1024n, 400n, 1023n), ["B", "A", "floor"]);
  assert.deepEqual(tie(400n, 1023n, 400n, 1024n), ["A", "B", "floor"]);
});

const auction: CompetitionParams = {
  mode: "auction", divisible: true, basePrice: d("1000"), priceStep: d("50"), maxPriceStep: d("200"),
  qcap: d("100"), qmin: d("10"), quantityStep: d("5"),
};
const tender: CompetitionParams = { ...auction, mode: "tender", maxPriceStep: null };
const terms = (price: string, quantity: string, extra: Partial<OfferTerms> = {}): OfferTerms => ({
  price: d(price), quantity: d(quantity), allOrNothing: false, minAcceptableQuantity: null, ...extra,
});
const code = (p: CompetitionParams, prev: OfferTerms | null, next: OfferTerms) => {
  const result = validateOffer(p, prev, next);
  return result.ok ? "OK" : result.code;
};

test("validation: price grid and direction (D-011, D-013, §5.1–§5.5)", () => {
  assert.equal(code(auction, null, terms("1050", "10")), "OK");
  assert.equal(code(auction, null, terms("1000", "10")), "PRICE_WRONG_DIRECTION");
  assert.equal(code(auction, null, terms("950", "10")), "PRICE_WRONG_DIRECTION");
  assert.equal(code(auction, null, terms("1075", "10")), "PRICE_OFF_GRID");
  assert.equal(code(tender, null, terms("950", "10")), "OK");
  assert.equal(code(tender, null, terms("1050", "10")), "PRICE_WRONG_DIRECTION");
  assert.equal(code(tender, null, terms("975", "10")), "PRICE_OFF_GRID");
});

test("validation: quantity cap, minimum and grid (D-012, §5.5A)", () => {
  assert.equal(code(auction, null, terms("1050", "100")), "OK");
  assert.equal(code(auction, null, terms("1050", "105")), "QUANTITY_ABOVE_CAP");
  assert.equal(code(auction, null, terms("1050", "5")), "QUANTITY_BELOW_MINIMUM");
  assert.equal(code(auction, null, terms("1050", "12")), "QUANTITY_OFF_GRID");
});

test("validation: revisions — direction, maximum upward step, quantity never decreases", () => {
  const prev = terms("1100", "20");
  assert.equal(code(auction, prev, terms("1150", "20")), "OK");
  assert.equal(code(auction, prev, terms("1300", "20")), "OK");
  assert.equal(code(auction, prev, terms("1350", "20")), "PRICE_STEP_ABOVE_MAXIMUM");
  assert.equal(code(auction, prev, terms("1050", "20")), "PRICE_WRONG_DIRECTION");
  assert.equal(code(auction, prev, terms("1100", "25")), "OK");
  assert.equal(code(auction, prev, terms("1100", "15")), "QUANTITY_DECREASE");
  assert.equal(code(auction, prev, terms("1100", "20")), "REVISION_WITHOUT_CHANGE");
  const tprev = terms("900", "20");
  assert.equal(code(tender, tprev, terms("850", "20")), "OK");
  assert.equal(code(tender, tprev, terms("100", "20")), "OK"); // no tender maximum decrement
  assert.equal(code(tender, tprev, terms("950", "20")), "PRICE_WRONG_DIRECTION");
});

test("validation: indivisible offers cover the whole quantity and never change it", () => {
  const whole = { ...auction, divisible: false, qmin: d("100") };
  assert.equal(code(whole, null, terms("1050", "100")), "OK");
  assert.equal(code({ ...whole, qmin: d("10") }, null, terms("1050", "50")), "QUANTITY_MUST_COVER_WHOLE");
  assert.equal(code(whole, null, terms("1050", "100", { allOrNothing: true })), "ACCEPTANCE_CONDITION_INVALID");
});

test("validation: participant acceptance conditions (§12.2)", () => {
  assert.equal(code(auction, null, terms("1050", "50", { allOrNothing: true })), "OK");
  assert.equal(code(auction, null, terms("1050", "50", { minAcceptableQuantity: d("20") })), "OK");
  assert.equal(code(auction, null, terms("1050", "50", { minAcceptableQuantity: d("60") })), "ACCEPTANCE_CONDITION_INVALID");
  assert.equal(
    code(auction, null, terms("1050", "50", { allOrNothing: true, minAcceptableQuantity: d("20") })),
    "ACCEPTANCE_CONDITION_INVALID",
  );
});

test("validation D-245: under full-offer rules every offer stands for its whole quantity", () => {
  const full: CompetitionParams = { ...auction, fullOfferOnly: true };
  assert.equal(code(full, null, terms("1050", "50", { allOrNothing: true })), "OK");
  assert.equal(code(full, null, terms("1050", "50")), "PARTIAL_ACCEPTANCE_NOT_ALLOWED");
  assert.equal(code(full, null, terms("1050", "50", { minAcceptableQuantity: d("20") })), "PARTIAL_ACCEPTANCE_NOT_ALLOWED");
  assert.equal(code(full, null, terms("1050", "50", { allOrNothing: true, minAcceptableQuantity: d("20") })), "PARTIAL_ACCEPTANCE_NOT_ALLOWED");
  // An indivisible opportunity under the same rules: the whole quantity, which is the whole offer.
  assert.equal(code({ ...full, divisible: false }, null, terms("1050", "100", { allOrNothing: true })), "OK");
  // The earlier rules are untouched.
  assert.equal(code(auction, null, terms("1050", "50", { minAcceptableQuantity: d("20") })), "OK");
});

test("automatic bidding: smallest grid price that actually ranks first; ties are lost (§6.3–§6.5)", () => {
  const params = { ...auction, maxPriceStep: null };
  const s = scoring("auction");
  const offers = [offer("me", "1100", "100", 1n, 1n), offer("rival", "1500", "100", 2n, 2n)];
  const decision = decideAutoBid(params, s, offers, "me", d("2000"));
  // 1500 would tie on score and lose on time, so the first winning price is 1550.
  assert.deepEqual(decision.action === "submit" && decision.price.toDecimal(), "1550");
  assert.equal(decideAutoBid(params, s, offers, "me", d("1500")).action, "stop");
  assert.equal(decideAutoBid(params, s, offers, "rival", d("9000")).action, "none");
});

test("automatic bidding: tender moves down, never to zero or below the floor", () => {
  const s = scoring("tender");
  const offers = [offer("me", "900", "100", 1n, 1n), offer("rival", "500", "100", 2n, 2n)];
  const decision = decideAutoBid(tender, s, offers, "me", d("300"));
  assert.deepEqual(decision.action === "submit" && decision.price.toDecimal(), "450");
  assert.equal(decideAutoBid(tender, s, offers, "me", d("500")).action, "stop");
  const cheap = [offer("me", "100", "100", 1n, 1n), offer("rival", "50", "100", 2n, 2n)];
  assert.equal(decideAutoBid(tender, s, cheap, "me", d("1")).action, "stop");
});

test("automatic bidding: bisection equals an exhaustive scan of the price progression", () => {
  let seed = 20261222;
  const rand = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  for (let round = 0; round < 300; round++) {
    const mode = rand(2) === 0 ? "auction" : "tender";
    const params: CompetitionParams = { ...auction, mode, maxPriceStep: null, basePrice: d(mode === "auction" ? "1000" : "5000") };
    const s = scoring(mode, String(10 + rand(81)), "0");
    s.quantityWeight = Frac.HUNDRED.sub(s.priceWeight);
    const price = () => (mode === "auction" ? 1050 + 50 * rand(40) : 4950 - 50 * rand(40));
    const offers: ScoringOffer[] = [];
    for (let i = 0; i < 2 + rand(5); i++) {
      offers.push(offer(i === 0 ? "me" : `o${i}`, String(price()), String(10 + 5 * rand(19)), BigInt(i + 1), BigInt(i + 1)));
    }
    const mine = offers[0];
    const limit = mode === "auction" ? mine.price.add(d(String(50 * rand(30)))) : d(String(Math.max(50, Number(mine.price.toDecimal()) - 50 * rand(30))));
    const decision = decideAutoBid(params, s, offers, "me", limit);

    let expected: string | null = null;
    if (evaluate(s, offers).ranked[0].offerId === "me") expected = "none";
    else {
      for (let n = 1; n < 200; n++) {
        const delta = d(String(50 * n));
        const candidate = mode === "auction" ? mine.price.add(delta) : mine.price.sub(delta);
        if (!candidate.isPositive() || (mode === "auction" ? candidate.gt(limit) : candidate.lt(limit))) break;
        const set = offers.map((o) => (o.offerId === "me" ? { ...o, price: candidate, submissionMs: 999n, registrationNumber: 999n } : o));
        if (evaluate(s, set).ranked[0].offerId === "me") {
          expected = candidate.toDecimal();
          break;
        }
      }
    }
    const actual = decision.action === "submit" ? decision.price.toDecimal() : decision.action === "none" ? "none" : null;
    assert.equal(actual, expected, `round ${round}`);
  }
});

const conditions = (extra: Partial<AllocationConditions> = {}): AllocationConditions => ({
  divisible: true, qcap: d("100"), minAllocationQuantity: null, minTotalAllocation: null,
  maxWinnerCount: null, fullCompletionRequired: false, ...extra,
});
const ranked = (rank: number, quantity: string, extra: Partial<RankedOffer> = {}): RankedOffer => ({
  offerId: `r${rank}`, rank, quantity: d(quantity), price: d("1000"), allOrNothing: false, minAcceptableQuantity: null, ...extra,
});
const grants = (c: AllocationConditions, offers: RankedOffer[]) => {
  const out = allocateByRank(c, offers);
  return out.result === "allocated"
    ? out.grants.map((g) => `${g.offerId}:${g.quantity.toDecimal()}`).join(",") + `|rem=${out.remainder.toDecimal()}`
    : out.reason;
};

test("allocation D-008: strict rank order, partial fill of the last winner", () => {
  assert.equal(grants(conditions(), [ranked(1, "60"), ranked(2, "30"), ranked(3, "40")]), "r1:60,r2:30,r3:10|rem=0");
  assert.equal(grants(conditions(), [ranked(2, "30"), ranked(1, "60")]), "r1:60,r2:30|rem=10");
});

test("allocation: acceptance conditions pass over an offer without reordering higher ranks (§12.2, §13.3)", () => {
  assert.equal(
    grants(conditions(), [ranked(1, "60"), ranked(2, "50", { allOrNothing: true }), ranked(3, "40")]),
    "r1:60,r3:40|rem=0",
  );
  assert.equal(
    grants(conditions(), [ranked(1, "80"), ranked(2, "50", { minAcceptableQuantity: d("30") }), ranked(3, "20")]),
    "r1:80,r3:20|rem=0",
  );
  assert.equal(grants(conditions({ minAllocationQuantity: d("25") }), [ranked(1, "80"), ranked(2, "50")]), "r1:80|rem=20");
});

test("allocation D-245: an offer gets its exact offered quantity or is passed over; the next rank is tried", () => {
  const full = (extra: Partial<AllocationConditions> = {}) => conditions({ fullOfferOnly: true, ...extra });
  const whole = (rank: number, quantity: string) => ranked(rank, quantity, { allOrNothing: true });
  // 100 available: rank 2 does not fit in the 40 left after rank 1 and is passed over; rank 3 fits exactly.
  assert.equal(grants(full(), [whole(1, "60"), whole(2, "50"), whole(3, "40")]), "r1:60,r3:40|rem=0");
  // Nothing is cut to fit: the 10 left stays as remainder.
  assert.equal(grants(full(), [whole(1, "60"), whole(2, "30"), whole(3, "40")]), "r1:60,r2:30|rem=10");
  // A passed-over offer never reorders or reduces a higher rank.
  assert.equal(grants(full(), [whole(1, "70"), whole(2, "70"), whole(3, "30")]), "r1:70,r3:30|rem=0");
  // An offer row that still carries the earlier partial terms is not cut either.
  assert.equal(grants(full(), [ranked(1, "60"), ranked(2, "50", { minAcceptableQuantity: d("20") })]), "r1:60|rem=40");
  // Opportunity-level conditions keep their meaning (D-245 item 7).
  assert.equal(grants(full({ maxWinnerCount: 1 }), [whole(1, "20"), whole(2, "20")]), "r1:20|rem=80");
  assert.equal(grants(full({ minTotalAllocation: d("70") }), [whole(1, "60"), whole(2, "50")]), "minimum_total_not_met");
  assert.equal(grants(full({ fullCompletionRequired: true }), [whole(1, "60"), whole(2, "50")]), "full_completion_not_met");
  assert.equal(grants(full({ divisible: false }), [whole(1, "100"), whole(2, "100")]), "r1:100|rem=0");
  // The earlier rules still fill the last winner in part.
  assert.equal(grants(conditions(), [ranked(1, "60"), ranked(2, "50")]), "r1:60,r2:40|rem=0");
});

test("reserves D-245: a reserve takes the released quantity only when it covers its whole offer", () => {
  const full = conditions({ fullOfferOnly: true });
  const offers = [ranked(1, "60", { allOrNothing: true }), ranked(2, "50", { allOrNothing: true }), ranked(3, "40", { allOrNothing: true }), ranked(4, "10", { allOrNothing: true })];
  const next = nextReserve(full, offers, new Set(["r1"]), d("45"));
  assert.deepEqual([next?.offerId, next?.quantity.toDecimal()], ["r3", "40"]);
  assert.equal(nextReserve(full, offers, new Set(["r1", "r3", "r4"]), d("45")), null);
});

test("allocation: winner cap, minimum total and full completion (§3.3, §13.4)", () => {
  assert.equal(grants(conditions({ maxWinnerCount: 2 }), [ranked(1, "20"), ranked(2, "20"), ranked(3, "20")]), "r1:20,r2:20|rem=60");
  assert.equal(grants(conditions({ minTotalAllocation: d("70") }), [ranked(1, "40"), ranked(2, "20")]), "minimum_total_not_met");
  assert.equal(grants(conditions({ minTotalAllocation: d("60") }), [ranked(1, "40"), ranked(2, "20")]), "r1:40,r2:20|rem=40");
  assert.equal(grants(conditions({ fullCompletionRequired: true }), [ranked(1, "40"), ranked(2, "20")]), "full_completion_not_met");
  assert.equal(grants(conditions(), []), "no_valid_offer");
});

test("allocation: indivisible goes whole to the first rank", () => {
  assert.equal(grants(conditions({ divisible: false }), [ranked(1, "100"), ranked(2, "100")]), "r1:100|rem=0");
});

test("reserves D-039: next untried rank whose conditions the free quantity satisfies", () => {
  const offers = [ranked(1, "60"), ranked(2, "50", { allOrNothing: true }), ranked(3, "40"), ranked(4, "10")];
  const next = nextReserve(conditions(), offers, new Set(["r1"]), d("40"));
  assert.equal(next?.offerId, "r3");
  assert.equal(next?.quantity.toDecimal(), "40");
  assert.equal(nextReserve(conditions(), offers, new Set(["r1", "r3", "r4"]), d("40")), null);
});

test("fee D-035: one round-half-up to whole IRR on the final amount", () => {
  assert.equal(feeAmountIrr(d("12345.5"), d("1")), "123");
  assert.equal(feeAmountIrr(d("150"), d("1")), "2");
  assert.equal(feeAmountIrr(d("149"), d("1")), "1");
  assert.equal(feeAmountIrr(d("1000000"), d("1.0")), "10000");
  assert.equal(feeAmountIrr(d("333"), d("0.5")), "2");
  assert.equal(feeAmountIrr(d("40"), d("1")), "0");
});
