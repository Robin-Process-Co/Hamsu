import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { CAPABILITIES, DENIED, decisionFor, existingPolicySnapshot, facetsForMode, type AccessSnapshot, type CapabilityId } from "@/lib/access/capabilities";
import {
  NAV_GROUPS,
  NAV_REGISTRY,
  PROTOTYPE_CONCEPT_PARENT,
  navRegistry,
  breadcrumbsFor,
  filterNavigation,
  flattenNavigation,
  searchDestinations,
} from "./registry";
import { workspaceFromCategory } from "./workspace";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");

function snapshot(mode: "H" | "R" | "F", overrides: Partial<Record<CapabilityId, "H" | "R" | "F">> = {}): AccessSnapshot {
  const decisions: AccessSnapshot["decisions"] = {};
  for (const cap of CAPABILITIES) decisions[cap] = facetsForMode(overrides[cap] ?? mode);
  return { source: "synthetic", decisions };
}

const hrefs = (groups: ReturnType<typeof filterNavigation>) => flattenNavigation(groups).map((i) => i.href);

test("live navigation is the D-137 baseline tree plus account security", () => {
  const groups = filterNavigation({ access: existingPolicySnapshot(), mode: "live", workspace: "personal" });
  assert.deepEqual(groups.map((g) => g.id), ["home", "account"]);
  assert.deepEqual(hrefs(groups).filter(Boolean), ["/dashboard", "/verification", "/account/security"]);
  // With two implemented children the account root groups them.
  assert.equal(groups[1].items[0].id, "M09");
  assert.deepEqual(groups[1].items[0].children.map((c) => c.id), ["M09.verification", "M09.security"]);
});

test("full access never adds a production link to a deferred destination", () => {
  for (const workspace of ["personal", "organization"] as const) {
    const groups = filterNavigation({ access: snapshot("F"), mode: "live", workspace });
    assert.deepEqual(hrefs(groups).filter(Boolean), ["/dashboard", "/verification", "/account/security"]);
  }
});

test("the marketplace destinations link only in a build with the marketplace preview flag", () => {
  const off = filterNavigation({ access: existingPolicySnapshot(false), mode: "live", workspace: "personal" }, navRegistry(false));
  assert.equal(hrefs(off).some((href) => href === "/market" || href === "/opportunities" || href === "/offers"), false);
  // The flag alone is not enough: without the capability the routed nodes stay hidden.
  const routedOnly = filterNavigation({ access: existingPolicySnapshot(false), mode: "live", workspace: "personal" }, navRegistry(true));
  assert.deepEqual(hrefs(routedOnly), hrefs(off));
  const on = filterNavigation({ access: existingPolicySnapshot(true), mode: "live", workspace: "personal" }, navRegistry(true));
  assert.deepEqual(on.map((g) => g.id), ["home", "commercial", "account"]);
  assert.deepEqual(on[1].items.map((i) => [i.id, i.href]), [["M02", "/market"], ["M03", "/opportunities"], ["M04", "/offers"]]);
  // M05 onward have no page in any build.
  assert.equal(flattenNavigation(on).some((i) => i.id === "M05"), false);
});

test("review mode shows every M01–M10 place in its documented group without live routes", () => {
  const groups = filterNavigation({ access: snapshot("F"), mode: "review", workspace: "organization" });
  const ids = flattenNavigation(groups).map((i) => i.id);
  for (const id of ["M01", "M02", "M03", "M04", "M05", "M06", "M07", "M08", "M09", "M10"]) assert.ok(ids.includes(id), id);
  assert.deepEqual(groups.map((g) => g.id), ["home", "commercial", "commitments", "account"]);
  for (const item of flattenNavigation(groups)) {
    if (item.href && !item.href.startsWith("#")) assert.ok(["/dashboard", "/verification", "/account/security"].includes(item.href), item.id);
  }
});

test("organization-only children need an organization context", () => {
  const personal = flattenNavigation(filterNavigation({ access: snapshot("F"), mode: "review", workspace: "personal" })).map((i) => i.id);
  assert.equal(personal.includes("M09.organization"), false);
  assert.equal(personal.includes("M09.representatives"), false);
  const org = flattenNavigation(filterNavigation({ access: snapshot("F"), mode: "review", workspace: "organization" })).map((i) => i.id);
  assert.ok(org.includes("M09.organization") && org.includes("M09.representatives"));
});

test("hidden capabilities drop items, and a group left empty disappears", () => {
  const access = snapshot("F", { contracts: "H", view_financial_status: "H" });
  const groups = filterNavigation({ access, mode: "review", workspace: "personal" });
  assert.equal(groups.some((g) => g.id === "commitments"), false);
});

test("a missing decision is denied, never inferred", () => {
  const partial: AccessSnapshot = { source: "server", decisions: { dashboard: facetsForMode("F") } };
  assert.deepEqual(decisionFor(partial, "view_marketplace"), DENIED);
  const groups = filterNavigation({ access: partial, mode: "review", workspace: "personal" });
  assert.deepEqual(flattenNavigation(groups).map((i) => i.id), ["M01"]);
});

test("read-only is marked for a synthetic R decision, never for the existing policy", () => {
  const review = flattenNavigation(filterNavigation({ access: snapshot("F", { view_marketplace: "R" }), mode: "review", workspace: "personal" }));
  assert.equal(review.find((i) => i.id === "M02")?.readOnly, true);
  assert.equal(review.find((i) => i.id === "M03")?.readOnly, false);
  const live = flattenNavigation(filterNavigation({ access: existingPolicySnapshot(), mode: "live", workspace: "personal" }));
  assert.ok(live.every((i) => !i.readOnly));
});

test("badges show only an authoritative positive count", () => {
  const items = (n?: number) => flattenNavigation(filterNavigation({ access: snapshot("F"), mode: "review", workspace: "personal", badges: n === undefined ? undefined : { notifications_unread: n } }));
  assert.equal(items().find((i) => i.id === "M08")?.badge, null);
  assert.equal(items(0).find((i) => i.id === "M08")?.badge, null);
  assert.equal(items(3).find((i) => i.id === "M08")?.badge, 3);
});

test("breadcrumbs and search use the same filtered tree", () => {
  const groups = filterNavigation({ access: existingPolicySnapshot(), mode: "live", workspace: "personal" });
  assert.deepEqual(breadcrumbsFor(groups, "/dashboard"), [{ labelKey: "item.dashboard", href: null }]);
  for (const [path, key] of [["/verification", "item.verification"], ["/account/security", "item.security"]] as const) {
    const crumbs = breadcrumbsFor(groups, path);
    assert.deepEqual(crumbs[0], { labelKey: "item.dashboard", href: "/dashboard" });
    assert.deepEqual(crumbs[crumbs.length - 1], { labelKey: key, href: null });
  }
  const label = (key: string) => ({ "item.dashboard": "Dashboard", "item.verification": "Verification status" })[key] ?? key;
  assert.deepEqual(searchDestinations(groups, "verif", label).map((i) => i.href), ["/verification"]);
  assert.deepEqual(searchDestinations(groups, "market", label), []);
});

test("registry is complete, unique, Main-only and localized in both languages", () => {
  const ids = NAV_REGISTRY.map((n) => n.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const n of NAV_REGISTRY) {
    if (n.parent) assert.ok(ids.includes(n.parent), n.id);
    assert.ok(!n.route || !/admin|system/i.test(n.route), n.id);
    if (n.readiness !== "live") assert.equal(n.route, null, `${n.id} must not link before it is live`);
  }
  for (const concept of Object.values(PROTOTYPE_CONCEPT_PARENT)) assert.ok(ids.includes(concept.parent), concept.parent);
  for (const locale of ["fa", "en"]) {
    const nav = JSON.parse(readFileSync(join(root, `public/locales/${locale}/navigation.json`), "utf8"));
    const get = (key: string) => key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], nav);
    for (const n of NAV_REGISTRY) assert.equal(typeof get(n.labelKey), "string", `${locale} ${n.labelKey}`);
    for (const g of NAV_GROUPS) if (g.labelKey) assert.equal(typeof get(g.labelKey), "string", `${locale} ${g.labelKey}`);
  }
});

test("workspace context comes from the server category and grants nothing", () => {
  assert.deepEqual(workspaceFromCategory("legal_entity_operator"), { kind: "organization", category: "legal_entity_operator", organizationName: null });
  assert.equal(workspaceFromCategory("iranian_individual").kind, "personal");
  assert.equal(workspaceFromCategory(undefined).category, null);
});
