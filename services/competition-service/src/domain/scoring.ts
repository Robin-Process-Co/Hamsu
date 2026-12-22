import { Frac } from "./decimal";

export type CompetitionMode = "auction" | "tender";

/** One effective valid offer entering an evaluation (competition-rules.md §9.1). */
export type ScoringOffer = {
  offerId: string;
  price: Frac;
  quantity: Frac;
  /** Effective version's submission time in epoch milliseconds (§5.6). */
  submissionMs: bigint;
  /** Effective version's system-assigned sequential registration number (§5.6). */
  registrationNumber: bigint;
};

export type ScoringParams = {
  mode: CompetitionMode;
  qcap: Frac;
  /** Wp, percentage. */
  priceWeight: Frac;
  /** Wq, percentage. */
  quantityWeight: Frac;
};

export type ScoredOffer = ScoringOffer & {
  rank: number;
  priceScore: Frac;
  quantityScore: Frac;
  finalScore: Frac;
};

export type Evaluation = {
  pmin: Frac | null;
  pmax: Frac | null;
  ranked: ScoredOffer[];
};

/**
 * Scores and ranks the effective valid offers with the approved equations of
 * competition-rules.md §10.3–§10.4 and the tie-break order of §11.
 *
 * `Pmin` and `Pmax` come from the offers in this evaluation, not from organizer limits (§9.1).
 */
export function evaluate(params: ScoringParams, offers: ScoringOffer[]): Evaluation {
  if (offers.length === 0) return { pmin: null, pmax: null, ranked: [] };

  let pmin = offers[0].price;
  let pmax = offers[0].price;
  for (const offer of offers) {
    if (offer.price.lt(pmin)) pmin = offer.price;
    if (offer.price.gt(pmax)) pmax = offer.price;
  }
  const spread = pmax.sub(pmin);

  const scored = offers.map((offer) => {
    // §10.4: when Pmax = Pmin every valid offer scores 100, including a single offer.
    const priceScore = spread.n === 0n
      ? Frac.HUNDRED
      : (params.mode === "auction" ? offer.price.sub(pmin) : pmax.sub(offer.price))
          .div(spread)
          .mul(Frac.HUNDRED);
    const quantityScore = offer.quantity.div(params.qcap).min(Frac.ONE).mul(Frac.HUNDRED);
    const finalScore = params.priceWeight
      .mul(priceScore)
      .add(params.quantityWeight.mul(quantityScore))
      .div(Frac.HUNDRED);
    return { ...offer, rank: 0, priceScore, quantityScore, finalScore };
  });

  scored.sort(compareRanked);
  scored.forEach((entry, index) => {
    entry.rank = index + 1;
  });
  return { pmin, pmax, ranked: scored };
}

/**
 * §11: exact final score, then earlier submission time (ms), then smaller registration number.
 */
export function compareRanked(
  a: Pick<ScoredOffer, "finalScore" | "submissionMs" | "registrationNumber">,
  b: Pick<ScoredOffer, "finalScore" | "submissionMs" | "registrationNumber">,
): number {
  const byScore = b.finalScore.cmp(a.finalScore);
  if (byScore !== 0) return byScore;
  if (a.submissionMs !== b.submissionMs) return a.submissionMs < b.submissionMs ? -1 : 1;
  if (a.registrationNumber !== b.registrationNumber) {
    return a.registrationNumber < b.registrationNumber ? -1 : 1;
  }
  return 0;
}
