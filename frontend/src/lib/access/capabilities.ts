import { MARKET_PREVIEW_ENABLED } from "@/lib/market/flag";
/**
 * Main PWA capability vocabulary and access-decision shape (Decision D-138, not activated).
 *
 * This module is a typed container for answers the server gives. It is not a policy engine:
 * nothing here combines baselines, evaluates facts or derives a permission from an account
 * category, KYC result or role name. A capability without an explicit decision is denied
 * (fail closed), and an unknown decision is never treated as permission (main-menu.md §2).
 */

/** The 17 D-138 capability rows, in matrix order. Identifiers are presentation keys only. */
export const CAPABILITIES = [
  "dashboard",
  "view_marketplace",
  "opportunity_details",
  "create_opportunity",
  "my_opportunities",
  "submit_offer",
  "my_offers",
  "my_transactions",
  "contracts",
  "fulfil_obligations",
  "view_financial_status",
  "pay_debt",
  "notifications",
  "account",
  "identity_verification",
  "agreement",
  "support",
] as const;

export type CapabilityId = (typeof CAPABILITIES)[number];

/** D-138 modes: H hidden, R read only, F full. Reserved for a future authoritative answer. */
export type AccessMode = "H" | "R" | "F";

/** User-facing restriction reasons a server may supply. The UI never infers one. */
export type RestrictionCode = "outstanding_debt" | "negative_score" | "administrative" | "verification_required";

/**
 * Independent access facets for one capability. Visibility, read, create, mutate, sensitive
 * fields, context and restriction stay separate: a visible parent never implies an action.
 */
export type CapabilityDecision = {
  visible: boolean;
  read: boolean;
  create: boolean;
  mutate: boolean;
  /** Sensitive fields of the capability may be shown unmasked. */
  sensitiveFields: boolean;
  /** The current personal or organization context satisfies the capability's context rule. */
  contextSatisfied: boolean;
  /** Present only when the server supplied a user-facing reason. */
  restriction: RestrictionCode | null;
};

/** Where a snapshot came from. `synthetic` exists only in the isolated design review. */
export type AccessSource = "existing_policy" | "server" | "synthetic";

export type AccessSnapshot = {
  source: AccessSource;
  decisions: Partial<Record<CapabilityId, CapabilityDecision>>;
};

export const DENIED: CapabilityDecision = Object.freeze({
  visible: false,
  read: false,
  create: false,
  mutate: false,
  sensitiveFields: false,
  contextSatisfied: false,
  restriction: null,
});

/** Missing means denied. Never substitute an inferred default. */
export function decisionFor(snapshot: AccessSnapshot, id: CapabilityId): CapabilityDecision {
  return snapshot.decisions[id] ?? DENIED;
}

/** Visible and readable in the current context: the minimum for a destination or a widget. */
export function canView(snapshot: AccessSnapshot, id: CapabilityId): boolean {
  const d = decisionFor(snapshot, id);
  return d.visible && d.read && d.contextSatisfied;
}

/** Visible and readable, but neither create nor mutate: a read-only presentation. */
export function isReadOnly(snapshot: AccessSnapshot, id: CapabilityId): boolean {
  const d = decisionFor(snapshot, id);
  return canView(snapshot, id) && !d.create && !d.mutate;
}

/**
 * Presentation of one D-138 mode as facets, for a future server answer that carries a mode.
 * F grants only the capability's defined operations; domain checks still apply on the server.
 */
export function facetsForMode(mode: AccessMode, restriction: RestrictionCode | null = null): CapabilityDecision {
  if (mode === "H") return { ...DENIED, restriction };
  const full = mode === "F";
  return {
    visible: true,
    read: true,
    create: full,
    mutate: full,
    sensitiveFields: full,
    contextSatisfied: true,
    restriction,
  };
}

const VISIBLE_READ: CapabilityDecision = Object.freeze({
  visible: true,
  read: true,
  create: false,
  mutate: false,
  sensitiveFields: false,
  contextSatisfied: true,
  restriction: null,
});

/**
 * The live snapshot today: only destinations covered by the existing authenticated access
 * policy (D-137 baseline live tree). Verification actions come from the server's step facts in
 * `session/me`, not from this snapshot. Every other capability stays denied until a server
 * contract supplies it.
 */
export function existingPolicySnapshot(marketPreview: boolean = MARKET_PREVIEW_ENABLED): AccessSnapshot {
  return {
    source: "existing_policy",
    decisions: {
      dashboard: VISIBLE_READ,
      account: VISIBLE_READ,
      identity_verification: VISIBLE_READ,
      // Only a build made with the marketplace preview flag has these pages. Showing the
      // destination grants nothing: the opportunity and competition services decide every read
      // and every command.
      ...(marketPreview ? { view_marketplace: VISIBLE_READ, my_opportunities: VISIBLE_READ, my_offers: VISIBLE_READ } : {}),
    },
  };
}
