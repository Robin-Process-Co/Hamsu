/**
 * Illustrative homepage product tour.
 * Stories follow competition-rules.md / glossary.md / state-machines.md:
 * offers are price and quantity; organizer sets opportunity specifications;
 * ranking may update during competition; allocation declares the winner later.
 */

export const WALK_SCENES = [
  "published",
  "offers",
  "closed",
  "result",
] as const;

export type WalkScene = (typeof WALK_SCENES)[number];

export type WalkTab = "auction" | "tender";

export type WalkFocus = "opportunity" | "status" | string;

export type WalkFrame = {
  scene: WalkScene;
  /** How many anonymous offers are on screen. */
  visible: number;
  /** Card id to highlight: opportunity | status | offer id. */
  focus: WalkFocus;
  calloutKey: string;
  durationMs: number;
};

/** Default reading time per callout. */
export const STEP_MS = 3600;
/** Extra hold on the declared result before the selected tab loops. */
export const RESULT_HOLD_MS = 5200;

export type AuctionBid = {
  id: string;
  aliasKey: string;
  priceKey: string;
  /** Full opportunity quantity in this indivisible example. */
  qtyKey: string;
};

export const AUCTION_BIDS: AuctionBid[] = [
  {
    id: "p17",
    aliasKey: "walkAuctionAlias1",
    priceKey: "walkAuctionPrice1",
    qtyKey: "walkAuctionOfferQty",
  },
  {
    id: "p24",
    aliasKey: "walkAuctionAlias2",
    priceKey: "walkAuctionPrice2",
    qtyKey: "walkAuctionOfferQty",
  },
  {
    id: "p31",
    aliasKey: "walkAuctionAlias3",
    priceKey: "walkAuctionPrice3",
    qtyKey: "walkAuctionOfferQty",
  },
];

export type TenderOffer = {
  id: string;
  aliasKey: string;
  priceKey: string;
  qtyKey: string;
  /** Ascending price order: 1 = lowest. */
  priceOrder: number;
};

export const TENDER_OFFERS: TenderOffer[] = [
  {
    id: "s08",
    aliasKey: "walkTenderAlias1",
    priceKey: "walkTenderPrice1",
    qtyKey: "walkTenderOfferQty",
    priceOrder: 1,
  },
  {
    id: "s19",
    aliasKey: "walkTenderAlias2",
    priceKey: "walkTenderPrice2",
    qtyKey: "walkTenderOfferQty",
    priceOrder: 3,
  },
  {
    id: "s22",
    aliasKey: "walkTenderAlias3",
    priceKey: "walkTenderPrice3",
    qtyKey: "walkTenderOfferQty",
    priceOrder: 2,
  },
];

export const AUCTION_FRAMES: WalkFrame[] = [
  {
    scene: "published",
    visible: 0,
    focus: "opportunity",
    calloutKey: "walkAuctionCallPublished",
    durationMs: STEP_MS,
  },
  {
    scene: "offers",
    visible: 1,
    focus: "p17",
    calloutKey: "walkAuctionCallOffer1",
    durationMs: STEP_MS,
  },
  {
    scene: "offers",
    visible: 2,
    focus: "p24",
    calloutKey: "walkAuctionCallOffer2",
    durationMs: STEP_MS,
  },
  {
    scene: "offers",
    visible: 3,
    focus: "p31",
    calloutKey: "walkAuctionCallOffer3",
    durationMs: STEP_MS,
  },
  {
    scene: "closed",
    visible: 3,
    focus: "status",
    calloutKey: "walkAuctionCallClosed",
    durationMs: STEP_MS,
  },
  {
    scene: "result",
    visible: 3,
    focus: "p31",
    calloutKey: "walkAuctionCallResult",
    durationMs: RESULT_HOLD_MS,
  },
];

export const TENDER_FRAMES: WalkFrame[] = [
  {
    scene: "published",
    visible: 0,
    focus: "opportunity",
    calloutKey: "walkTenderCallPublished",
    durationMs: STEP_MS,
  },
  {
    scene: "offers",
    visible: 1,
    focus: "s08",
    calloutKey: "walkTenderCallOffer1",
    durationMs: STEP_MS,
  },
  {
    scene: "offers",
    visible: 2,
    focus: "s19",
    calloutKey: "walkTenderCallOffer2",
    durationMs: STEP_MS,
  },
  {
    scene: "offers",
    visible: 3,
    focus: "s22",
    calloutKey: "walkTenderCallOffer3",
    durationMs: STEP_MS,
  },
  {
    scene: "closed",
    visible: 3,
    focus: "status",
    calloutKey: "walkTenderCallClosed",
    durationMs: STEP_MS,
  },
  {
    scene: "result",
    visible: 3,
    focus: "s08",
    calloutKey: "walkTenderCallResult",
    durationMs: RESULT_HOLD_MS,
  },
];

export function framesFor(tab: WalkTab): WalkFrame[] {
  return tab === "auction" ? AUCTION_FRAMES : TENDER_FRAMES;
}

export function sceneIndex(scene: WalkScene): number {
  return WALK_SCENES.indexOf(scene);
}

/** Ranked view: auction highest price first; tender lowest price first. */
export function rankedAuctionBids(visible: number): AuctionBid[] {
  return AUCTION_BIDS.slice(0, visible).slice().reverse();
}

export function rankedTenderOffers(visible: number): TenderOffer[] {
  return TENDER_OFFERS.slice(0, visible)
    .slice()
    .sort((a, b) => a.priceOrder - b.priceOrder);
}

export function tabFromHash(hash: string): WalkTab | null {
  if (hash === "#sample-auction" || hash === "#walkthrough-auction") {
    return "auction";
  }
  if (hash === "#sample-tender" || hash === "#walkthrough-tender") {
    return "tender";
  }
  return null;
}
