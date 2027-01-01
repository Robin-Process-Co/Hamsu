import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SessionMeResponse } from "@/lib/auth/api";
import { CAPABILITIES, existingPolicySnapshot, facetsForMode, type AccessSnapshot, type CapabilityId } from "@/lib/access/capabilities";
import { workspaceFromCategory } from "@/lib/navigation/workspace";
import { AuthenticatedAppShell } from "../shell/AuthenticatedAppShell";
import { DashboardView, liveDashboardContent, type DashboardContent } from "./DashboardView";
import { STEP_META } from "../verification/JourneyParts";
import { StepNav } from "../verification/VerificationJourney";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");

function me(overrides: Partial<SessionMeResponse> = {}): SessionMeResponse {
  return {
    userAccountId: "synthetic-1",
    email: "synthetic@example.test",
    accountCategory: "iranian_individual",
    registrationLifecycle: "active_restricted",
    emailVerified: true,
    passwordSet: true,
    limitedDashboard: true,
    verificationRequired: true,
    participationBlocked: true,
    mobile: {
      recorded: true,
      e164Masked: "+989***01",
      ownershipMatchStatus: "not_checked",
      accessVerified: false,
      manuallyVerified: false,
      smsDeliverySupported: null,
      usableForRecovery: false,
    },
    verificationCases: [],
    visualKyc: "not_submitted",
    passportRecorded: false,
    nextSteps: [],
    providers: { shahkar: true, smsOtp: true, visualKyc: true, corporateKyb: true },
    companyIdentifiersRecorded: false,
    ...overrides,
  };
}

function renderContent(content: DashboardContent): string {
  return renderToStaticMarkup(createElement(DashboardView, { content, dateLabel: "date", stale: false, refreshing: false, onRetry: () => undefined }));
}

function render(m: SessionMeResponse): string {
  return renderContent(liveDashboardContent(m, existingPolicySnapshot(), workspaceFromCategory(m.accountCategory)));
}

function synthetic(modes: Partial<Record<CapabilityId, "H" | "R" | "F">>): AccessSnapshot {
  const decisions: AccessSnapshot["decisions"] = {};
  for (const cap of CAPABILITIES) decisions[cap] = facetsForMode(modes[cap] ?? "H");
  return { source: "synthetic", decisions };
}

const row = {
  id: "r1", title: "Synthetic row", side: "supply" as const, product: "p", quantity: 10, unit: "t",
  deadlineIso: "2026-12-22T10:00:00.000Z", status: { tone: "success" as const, label: "open" }, href: "#M02",
};

const actionLinks = (html: string) => html.match(/verification:journey\.action\.[a-z]+/g) ?? [];

test("a new applicant gets exactly one primary verification action", () => {
  const html = render(me());
  assert.deepEqual(actionLinks(html), ["verification:journey.action.start"]);
  assert.match(html, /href="\/verification"/);
});

test("a test account is named beside its real status, and no other account is (D-362)", () => {
  const at = "2027-01-01T10:00:00.000Z";
  assert.equal(render(me()).includes("dashboard:testAccount"), false);
  assert.equal(render(me({ syntheticTest: null })).includes("dashboard:testAccount"), false);
  for (const [current, testVerifiedAt, state] of [[true, at, "verified"], [true, null, "listed"], [false, at, "inactive"]] as const) {
    const html = render(me({ syntheticTest: { current, endsAt: at, testVerifiedAt } }));
    assert.match(html, new RegExp(`dashboard:testAccount\\.${state}`));
    assert.match(html, /dashboard:lifecycleValue\.active_restricted/, "the real status stays");
  }
});

test("unconnected commercial sections and the public support page are not rendered", () => {
  const html = render(me());
  for (const absent of ["dashboard:market.title", "dashboard:activeWork.title", "dashboard:activity.title", "dashboard:summaries.label", "dashboard:restriction.title", "/auth/support"]) {
    assert.equal(html.includes(absent), false, absent);
  }
});

test("the dashboard is divided into tabs, and a tab without a source is left out", () => {
  const html = render(me());
  assert.match(html, /id="dashboard-tab-overview"[^>]*aria-selected="true"/);
  assert.match(html, /id="dashboard-panel-account"[^>]*hidden=""/);
  assert.equal(html.includes("dashboard-tab-trade"), false);
  const market = renderContent({
    ...liveDashboardContent(me(), synthetic({ dashboard: "F", view_marketplace: "F" }), workspaceFromCategory("iranian_individual")),
    opportunities: { status: "ready", items: [row] },
  });
  assert.match(market, /id="dashboard-tab-trade"/);
  // The banner with the state and the main action stays above the tabs.
  assert.ok(html.indexOf("banner-status-title") < html.indexOf('role="tablist"'));
});

test("priority actions list only steps the applicant can act on now", () => {
  const html = render(me());
  assert.match(html, /dashboard:priorities\.title/);
  // A new applicant can act on exactly one step now (mobile ownership); locked steps are not listed.
  assert.equal(html.match(/dashboard:priorities\.stepDetail/g)?.length, 1);
  const review = render(me({ mobile: { ...me().mobile, ownershipMatchStatus: "matched", accessVerified: true }, visualKyc: "submitted", verificationCases: [{ caseKind: "iranian_individual_kyc", status: "under_review", correctionReason: null, updatedAt: "2026-12-21T00:00:00.000Z" }] }));
  assert.match(review, /dashboard:priorities\.emptyTitle/);
});

test("sections with data still need their capability", () => {
  const base = liveDashboardContent(me(), synthetic({ dashboard: "F" }), workspaceFromCategory("iranian_individual"));
  const withData: DashboardContent = {
    ...base,
    opportunities: { status: "ready", items: [row] },
    activity: { status: "ready", items: [{ id: "a", text: "t", timeIso: "2026-12-21T00:00:00.000Z", unread: true, href: null }] },
    summaries: [{ id: "s", label: "S", scope: "scope", value: 3, icon: "market", href: null, capability: "view_marketplace" }],
  };
  const hidden = renderContent(withData);
  for (const absent of ["dashboard:market.title", "dashboard:activity.title", "Synthetic row", "scope"]) assert.equal(hidden.includes(absent), false, absent);

  const readOnly = renderContent({ ...withData, access: synthetic({ dashboard: "F", view_marketplace: "R", notifications: "F" }) });
  assert.match(readOnly, /dashboard:market\.readOnly/);
  assert.match(readOnly, /Synthetic row/);
  assert.match(readOnly, /dashboard:activity\.title/);
  assert.equal(readOnly.includes("dashboard:market.description"), false);
});

test("loading, failure and confirmed-empty states stay distinct and never read as a restriction", () => {
  const access = synthetic({ dashboard: "F", view_marketplace: "F", notifications: "F" });
  const base = liveDashboardContent(me(), access, workspaceFromCategory("iranian_individual"));
  const loading = renderContent({ ...base, opportunities: { status: "loading" } });
  assert.match(loading, /aria-busy="true"/);
  assert.equal(loading.includes("Synthetic row"), false);
  const failed = renderContent({ ...base, opportunities: { status: "error" }, activity: { status: "ready", items: [] } });
  assert.match(failed, /dashboard:sectionError/);
  assert.match(failed, /dashboard:activity\.emptyTitle/);
  assert.equal(failed.includes("dashboard:restriction"), false);
});

test("a restriction appears only when supplied, with retained access stated", () => {
  const base = liveDashboardContent(me(), existingPolicySnapshot(), workspaceFromCategory("iranian_individual"));
  const html = renderContent({ ...base, restriction: { codes: ["outstanding_debt"], remedy: { label: "Pay", href: "#M07" } } });
  assert.match(html, /dashboard:restriction\.outstanding_debt/);
  assert.match(html, /dashboard:restriction\.retained/);
  assert.equal(html.includes("dashboard:restriction.negative_score"), false);
});

const count = (html: string, text: string) => html.split(text).length - 1;
const approvedMe = () =>
  me({
    registrationLifecycle: "active",
    mobile: { ...me().mobile, ownershipMatchStatus: "matched", accessVerified: true },
    visualKyc: "submitted",
    verificationCases: [{ caseKind: "iranian_individual_kyc", status: "approved", correctionReason: null, updatedAt: "2026-12-21T00:00:00.000Z" }],
  });

test("the banner panel states the status once, with progress and no illustration", () => {
  const html = render(me());
  assert.match(html, /aria-labelledby="banner-status-title"/);
  assert.equal(count(html, "verification:journey.status.action_available.title"), 1);
  assert.equal(count(html, "verification:journey.status.action_available.body"), 1);
  assert.equal(count(html, "verification:journey.progress"), 1);
  assert.equal(/refinery|bannerArt/i.test(html), false);
  // Detailed steps are kept below the banner.
  assert.match(html, /dashboard:readiness\.title/);
});

test("an approved account sees facts instead of verification progress", () => {
  const html = render(approvedMe());
  assert.match(html, /dashboard:banner\.approved\.title/);
  assert.match(html, /dashboard:banner\.approved\.steps/);
  assert.equal(html.includes("dashboard:readiness.title"), false);
  assert.deepEqual(actionLinks(html), []);
});

test("an operational action replaces the verification panel action", () => {
  const base = liveDashboardContent(approvedMe(), existingPolicySnapshot(), workspaceFromCategory("iranian_individual"));
  const html = renderContent({ ...base, primaryAction: { label: "Open opportunities", href: "#M02" } });
  assert.match(html, /dashboard:banner\.operational\.title/);
  assert.equal(count(html, "Open opportunities"), 1);
  assert.equal(html.includes("dashboard:viewDetails"), false);
});

test("a restriction takes over the panel once, without a separate duplicate alert", () => {
  const base = liveDashboardContent(me(), existingPolicySnapshot(), workspaceFromCategory("iranian_individual"));
  const html = renderContent({ ...base, restriction: { codes: ["outstanding_debt", "negative_score"], remedy: { label: "Pay", href: "#M07" } } });
  assert.match(html, /dashboard:banner\.restricted\.label/);
  assert.equal(count(html, "dashboard:restriction.title"), 1);
  assert.equal(count(html, "dashboard:restriction.outstanding_debt"), 1);
  assert.equal(count(html, "Pay"), 1);
  // The restriction outranks verification: no competing verification primary action in the panel.
  assert.deepEqual(actionLinks(html), []);
});

test("a synthetic display name is shown as given; production passes none", () => {
  assert.equal(liveDashboardContent(me(), existingPolicySnapshot(), workspaceFromCategory("x")).displayName, null);
  const html = renderContent({ ...liveDashboardContent(me(), existingPolicySnapshot(), workspaceFromCategory("x")), displayName: "Sample" });
  assert.match(html, /dashboard:welcomeNamed/);
});

test("dashboard and navigation strings have the same keys in Persian and English", () => {
  const keys = (o: unknown, prefix = ""): string[] =>
    Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => (typeof v === "object" && v ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`]));
  for (const ns of ["dashboard", "navigation"]) {
    const fa = keys(JSON.parse(readFileSync(join(root, `public/locales/fa/${ns}.json`), "utf8"))).sort();
    const en = keys(JSON.parse(readFileSync(join(root, `public/locales/en/${ns}.json`), "utf8"))).sort();
    assert.deepEqual(fa, en, ns);
  }
});

test("review and approval do not ask for another submission", () => {
  const base = { mobile: { ...me().mobile, ownershipMatchStatus: "matched", accessVerified: true }, visualKyc: "submitted" as const };
  for (const status of ["under_review", "approved", "rejected"]) {
    const html = render(me({ ...base, verificationCases: [{ caseKind: "iranian_individual_kyc", status, correctionReason: null, updatedAt: "2026-12-21T00:00:00.000Z" }] }));
    assert.deepEqual(actionLinks(html), [], status);
    assert.match(html, /dashboard:viewDetails/);
  }
});

test("a reviewer note is escaped and isolated for mixed-direction text", () => {
  const html = render(
    me({
      mobile: { ...me().mobile, ownershipMatchStatus: "matched", accessVerified: true },
      verificationCases: [{ caseKind: "iranian_individual_kyc", status: "correction_required", correctionReason: "<b>dark</b> ویدئو", updatedAt: "2026-12-21T00:00:00.000Z" }],
    }),
  );
  assert.deepEqual(actionLinks(html), ["verification:journey.action.correct"]);
  assert.match(html, /<bdi>&lt;b&gt;dark&lt;\/b&gt; ویدئو<\/bdi>/);
});

test("the email is shown as an account detail, not as a greeting name", () => {
  const html = render(me());
  const greeting = html.match(/<h2 id="welcome-title"[^>]*>([^<]*)<\/h2>/)?.[1];
  assert.equal(html.includes("dashboard:welcomeNamed"), false);
  assert.equal(greeting, "dashboard:welcome");
  assert.match(html, /<bdi[^>]*dir="ltr"[^>]*>synthetic@example\.test<\/bdi>/);
});

test("signed-in navigation is limited to dashboard, the read-only marketplace, verification, account security and the legal page", () => {
  const html = renderToStaticMarkup(createElement(AuthenticatedAppShell, { title: "x", children: null }));
  const hrefs = Array.from(new Set(Array.from(html.matchAll(/<a\b[^>]*\shref="([^"]+)"/g), (m) => m[1])));
  // The skip link is an in-page fragment, not a destination.
  assert.deepEqual(hrefs.filter((h) => !h.startsWith("#")).sort(), ["/account/legal", "/account/security", "/dashboard", "/market", "/offers", "/opportunities", "/verification"]);
  assert.deepEqual(hrefs.filter((h) => h.startsWith("#")), ["#main-content"]);
  for (const absent of ["admin", "role", "/auth/support"]) assert.equal(hrefs.some((h) => h.includes(absent)), false, absent);
});

test("every journey string exists in Persian and English", () => {
  for (const locale of ["fa", "en"]) {
    const v = JSON.parse(readFileSync(join(root, `public/locales/${locale}/verification.json`), "utf8")).journey;
    for (const [id, meta] of Object.entries(STEP_META)) {
      assert.ok(v.step[id]?.title && v.step[id]?.summary, `${locale} ${id}`);
      for (let i = 1; i <= meta.prepCount; i += 1) assert.ok(v.step[id][`prep${i}`], `${locale} ${id}.prep${i}`);
    }
    for (const state of ["complete", "current", "locked", "in_progress", "awaiting_review", "correction_required", "approved", "rejected", "technical_failure", "provider_unavailable", "needs_support", "support_handled"]) {
      assert.ok(v.state[state], `${locale} state ${state}`);
    }
    for (const status of ["correction_required", "action_available", "awaiting_review", "approved", "rejected", "needs_support", "temporarily_unavailable", "unsupported"]) {
      assert.ok(v.status[status]?.label && v.status[status]?.title && v.status[status]?.body, `${locale} status ${status}`);
    }
  }
});

test("an inactive service is named as such: no promise, no action asked, nothing called temporary", () => {
  const later = { fa: /موقتاً|بعداً|به‌زودی|دوباره سر بزنید/, en: /temporar|later|soon|check again|try again/i };
  const nothingToDo = { fa: /لازم نیست کاری انجام دهید/, en: /nothing for you to do/ };
  for (const locale of ["fa", "en"] as const) {
    const v = JSON.parse(readFileSync(join(root, `public/locales/${locale}/verification.json`), "utf8"));
    const j = v.journey;
    const status = j.status.temporarily_unavailable;
    for (const text of [v.providerNotReady, j.unavailableTitle, j.state.provider_unavailable, status.label, status.title, status.body, j.status.correction_required.unavailable]) {
      assert.doesNotMatch(text, later[locale], text);
      assert.doesNotMatch(text, /finnotech|فینوتک|شاهکار|shahkar/i, text);
    }
    for (const text of [v.providerNotReady, status.body]) assert.match(text, nothingToDo[locale]);
    // The user did nothing on this step, so no text speaks about a change.
    assert.doesNotMatch(v.providerNotReady, /تغییری اعمال نشد|Nothing was changed/);
    assert.ok(j.viewPrevious && j.viewNext && !j.previous && !j.next, `${locale} the controls view steps`);
  }
});

test("the step controls say that they show a step, and name a next step that cannot be done now", () => {
  const nav = (state: "locked" | "provider_unavailable" | "current" | "complete") => renderToStaticMarkup(createElement(StepNav, {
    previous: { id: "registration", state: "complete", actionable: false, correctionReason: null },
    following: { id: "possession", state, actionable: state === "current", correctionReason: null },
    onView: () => undefined,
  }));
  for (const state of ["locked", "provider_unavailable"] as const) {
    const html = nav(state);
    assert.match(html, /journey\.viewPrevious/);
    assert.ok(html.includes(`verification:journey.viewNext (verification:journey.state.${state})`), state);
  }
  for (const state of ["current", "complete"] as const) assert.ok(!nav(state).includes("journey.state."), state);
});
