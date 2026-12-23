import { canView, isReadOnly, type AccessSnapshot, type CapabilityId } from "@/lib/access/capabilities";
import { MARKET_PREVIEW_ENABLED } from "@/lib/market/flag";

/**
 * Main PWA navigation registry (Decision D-137, `Docs/main-menu.md` §3).
 *
 * One typed inventory feeds the sidebar, the drawer, breadcrumbs, shortcuts and command search.
 * IDs are documentation anchors (M01–M10), not permission keys, routes or analytics events.
 * Placement does not grant access: a node appears only when it is ready for the current mode
 * and the access snapshot shows its capability as visible and readable in the current context.
 */

export type NavIconName =
  | "dashboard"
  | "market"
  | "opportunities"
  | "offers"
  | "transactions"
  | "contracts"
  | "finance"
  | "notifications"
  | "account"
  | "verification"
  | "organization"
  | "security"
  | "support";

/** D-137 dispositions. Only `live` nodes with an existing route may appear in production. */
export type NavReadiness = "live" | "partial" | "deferred";

/** `organization` needs a valid organization context; `any` works in personal and organization. */
export type NavContextRequirement = "any" | "organization";

/** Authoritative counter a badge may read. No client-side counting. */
export type NavBadgeSource = "notifications_unread" | null;

export type NavGroupId = "home" | "commercial" | "commitments" | "account";

export type NavNode = {
  id: string;
  group: NavGroupId;
  /** Parent module for a child destination; `null` for a module. */
  parent: string | null;
  order: number;
  /** Key in the `navigation` locale namespace. */
  labelKey: string;
  icon: NavIconName;
  /** Existing route. `null` means no page exists, so the node never links in production. */
  route: string | null;
  /** Extra path prefixes that keep this node current on detail pages. */
  matchPrefixes: readonly string[];
  capability: CapabilityId;
  context: NavContextRequirement;
  readiness: NavReadiness;
  badge: NavBadgeSource;
};

export const NAV_GROUPS: ReadonlyArray<{ id: NavGroupId; labelKey: string | null; order: number }> = [
  { id: "home", labelKey: null, order: 0 },
  { id: "commercial", labelKey: "group.commercial", order: 1 },
  { id: "commitments", labelKey: "group.commitments", order: 2 },
  { id: "account", labelKey: "group.account", order: 3 },
];

function node(n: Omit<NavNode, "matchPrefixes" | "badge" | "context"> & Partial<Pick<NavNode, "matchPrefixes" | "badge" | "context">>): NavNode {
  return { matchPrefixes: [], badge: null, context: "any", ...n };
}

/**
 * M02–M04 are Deferred in `Docs/main-menu.md`. Their pages exist only in a build made with the
 * marketplace preview flag, so they link only there; every other build keeps them without a route.
 */
function marketPlace(marketPreview: boolean, route: string): Pick<NavNode, "route" | "readiness"> {
  return marketPreview ? { route, readiness: "live" } : { route: null, readiness: "deferred" };
}

/** M01–M10 and the child destinations D-137 places under them. */
export function navRegistry(marketPreview: boolean): readonly NavNode[] {
  return Object.freeze([
  node({ id: "M01", group: "home", parent: null, order: 1, labelKey: "item.dashboard", icon: "dashboard", route: "/dashboard", capability: "dashboard", readiness: "live" }),
  node({ id: "M02", group: "commercial", parent: null, order: 1, labelKey: "item.marketplace", icon: "market", capability: "view_marketplace", ...marketPlace(marketPreview, "/market") }),
  node({ id: "M03", group: "commercial", parent: null, order: 2, labelKey: "item.myOpportunities", icon: "opportunities", capability: "my_opportunities", ...marketPlace(marketPreview, "/opportunities") }),
  node({ id: "M04", group: "commercial", parent: null, order: 3, labelKey: "item.myOffers", icon: "offers", capability: "my_offers", ...marketPlace(marketPreview, "/offers") }),
  node({ id: "M05", group: "commercial", parent: null, order: 4, labelKey: "item.myTransactions", icon: "transactions", route: null, capability: "my_transactions", readiness: "deferred" }),
  node({ id: "M06", group: "commitments", parent: null, order: 1, labelKey: "item.contracts", icon: "contracts", route: null, capability: "contracts", readiness: "deferred" }),
  node({ id: "M07", group: "commitments", parent: null, order: 2, labelKey: "item.finance", icon: "finance", route: null, capability: "view_financial_status", readiness: "deferred" }),
  node({ id: "M08", group: "account", parent: null, order: 1, labelKey: "item.notifications", icon: "notifications", route: null, capability: "notifications", readiness: "deferred", badge: "notifications_unread" }),
  node({ id: "M09", group: "account", parent: null, order: 2, labelKey: "item.account", icon: "account", route: null, capability: "account", readiness: "partial" }),
  node({ id: "M09.verification", group: "account", parent: "M09", order: 1, labelKey: "item.verification", icon: "verification", route: "/verification", capability: "identity_verification", readiness: "live" }),
  node({ id: "M09.details", group: "account", parent: "M09", order: 2, labelKey: "item.accountDetails", icon: "account", route: null, capability: "account", readiness: "deferred" }),
  node({ id: "M09.organization", group: "account", parent: "M09", order: 3, labelKey: "item.organization", icon: "organization", route: null, capability: "account", readiness: "deferred", context: "organization" }),
  node({ id: "M09.representatives", group: "account", parent: "M09", order: 4, labelKey: "item.representatives", icon: "organization", route: null, capability: "account", readiness: "deferred", context: "organization" }),
  node({ id: "M09.security", group: "account", parent: "M09", order: 5, labelKey: "item.security", icon: "security", route: "/account/security", capability: "account", readiness: "live" }),
  node({ id: "M10", group: "account", parent: null, order: 3, labelKey: "item.support", icon: "support", route: null, capability: "support", readiness: "deferred" }),
]);
}

export const NAV_REGISTRY: readonly NavNode[] = navRegistry(MARKET_PREVIEW_ENABLED);

/**
 * Where each prototype concept belongs. Concepts are views, filters or record sections of
 * the documented parent, not extra navigation destinations (main-menu.md §2 rule 4).
 */
export const PROTOTYPE_CONCEPT_PARENT = Object.freeze({
  supplyDemand: { parent: "M02", kind: "filter" },
  savedOpportunities: { parent: "M02", kind: "view_requires_feature" },
  technicalSpecifications: { parent: "M02", kind: "record_section" },
  productAnalysis: { parent: "M03", kind: "record_section" },
  contractsDocuments: { parent: "M06", kind: "view" },
  invoices: { parent: "M07", kind: "view" },
  organizationMembers: { parent: "M09.organization", kind: "view" },
  representativeAuthority: { parent: "M09.representatives", kind: "view" },
  signingAuthority: { parent: "M09.representatives", kind: "view" },
  userSecurity: { parent: "M09.security", kind: "view" },
  verificationStatus: { parent: "M09.verification", kind: "destination" },
  supportRequests: { parent: "M10", kind: "view" },
  activityHistory: { parent: "M08", kind: "filter" },
} as const);

/** `live`: production. `review`: isolated synthetic design review, where deferred places show. */
export type NavMode = "live" | "review";

export type NavWorkspaceKind = "personal" | "organization";

export type NavFilterInput = {
  access: AccessSnapshot;
  mode: NavMode;
  workspace: NavWorkspaceKind;
  /** Authoritative counts by badge source. A missing count shows no badge. */
  badges?: Partial<Record<Exclude<NavBadgeSource, null>, number>>;
};

export type NavItemView = {
  id: string;
  labelKey: string;
  icon: NavIconName;
  /** Link target. Review mode gives deferred nodes a fragment so nothing reaches a live route. */
  href: string | null;
  matchPrefixes: readonly string[];
  readOnly: boolean;
  badge: number | null;
  children: NavItemView[];
};

export type NavGroupView = {
  id: NavGroupId;
  labelKey: string | null;
  items: NavItemView[];
};

function ready(n: NavNode, mode: NavMode): boolean {
  if (mode === "review") return true;
  return n.readiness === "live" && n.route !== null;
}

function allowed(n: NavNode, input: NavFilterInput): boolean {
  if (n.context === "organization" && input.workspace !== "organization") return false;
  return canView(input.access, n.capability);
}

function hrefFor(n: NavNode, mode: NavMode): string | null {
  if (n.route && n.readiness === "live") return n.route;
  return mode === "review" ? `#${n.id}` : null;
}

function view(n: NavNode, input: NavFilterInput, children: NavItemView[]): NavItemView {
  const count = n.badge ? input.badges?.[n.badge] : undefined;
  return {
    id: n.id,
    labelKey: n.labelKey,
    icon: n.icon,
    href: hrefFor(n, input.mode),
    matchPrefixes: n.matchPrefixes,
    // The existing policy carries no D-138 mode, so it never marks a destination read-only.
    readOnly: input.access.source !== "existing_policy" && isReadOnly(input.access, n.capability),
    badge: typeof count === "number" && count > 0 ? count : null,
    children,
  };
}

const byOrder = (a: NavNode, b: NavNode) => a.order - b.order;

/**
 * The single filtered tree. Children are filtered first; a module without a route keeps only
 * its permitted children, is dropped when none remain and is replaced by its only child when
 * exactly one remains (D-137 M09: "Verification status" appears directly). Empty groups are omitted.
 */
export function filterNavigation(input: NavFilterInput, registry: readonly NavNode[] = NAV_REGISTRY): NavGroupView[] {
  const groups: NavGroupView[] = [];
  for (const group of [...NAV_GROUPS].sort((a, b) => a.order - b.order)) {
    const items: NavItemView[] = [];
    const modules = registry.filter((n) => n.group === group.id && n.parent === null).sort(byOrder);
    for (const mod of modules) {
      const children = registry
        .filter((c) => c.parent === mod.id)
        .sort(byOrder)
        .filter((c) => ready(c, input.mode) && allowed(c, input))
        .map((c) => view(c, input, []));
      if (children.length > 0) {
        if (!allowed(mod, input)) continue;
        items.push(children.length === 1 ? children[0] : view(mod, input, children));
        continue;
      }
      const hasChildren = registry.some((c) => c.parent === mod.id);
      if (hasChildren) continue;
      if (ready(mod, input.mode) && allowed(mod, input)) items.push(view(mod, input, []));
    }
    if (items.length > 0) groups.push({ id: group.id, labelKey: group.labelKey, items });
  }
  return groups;
}

/** Every reachable item, children included, in display order. */
export function flattenNavigation(groups: readonly NavGroupView[]): NavItemView[] {
  const out: NavItemView[] = [];
  for (const g of groups) {
    for (const item of g.items) {
      out.push(item);
      out.push(...item.children);
    }
  }
  return out;
}

/** Current page match: exact route, a declared prefix, or a detail path under the route. */
export function isActive(item: NavItemView, pathname: string): boolean {
  if (!item.href) return false;
  // Review-mode fragments ("#M02") exist only in the isolated design review; match them exactly.
  if (item.href.startsWith("#")) return pathname === item.href;
  if (pathname === item.href || pathname.startsWith(`${item.href}/`)) return true;
  return item.matchPrefixes.some((p) => pathname.startsWith(p));
}

export type Crumb = { labelKey: string; href: string | null };

/** Dashboard first, then the current item's parent and the item. Unknown paths show the title only. */
export function breadcrumbsFor(groups: readonly NavGroupView[], pathname: string): Crumb[] {
  const home: Crumb = { labelKey: "item.dashboard", href: "/dashboard" };
  for (const g of groups) {
    for (const item of g.items) {
      if (isActive(item, pathname)) return item.id === "M01" ? [{ ...home, href: null }] : [home, { labelKey: item.labelKey, href: null }];
      const child = item.children.find((c) => isActive(c, pathname));
      if (child) return [home, { labelKey: item.labelKey, href: null }, { labelKey: child.labelKey, href: null }];
    }
  }
  return [home];
}

/** Command-search candidates: authorized, linkable destinations only. Labels are resolved by the caller. */
export function searchDestinations(groups: readonly NavGroupView[], query: string, label: (key: string) => string): NavItemView[] {
  const q = query.trim().toLocaleLowerCase();
  return flattenNavigation(groups).filter((item) => {
    if (!item.href) return false;
    if (!q) return true;
    return label(item.labelKey).toLocaleLowerCase().includes(q);
  });
}
