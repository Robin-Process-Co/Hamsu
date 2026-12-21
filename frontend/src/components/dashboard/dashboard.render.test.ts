import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SessionMeResponse } from "@/lib/auth/api";
import { AuthenticatedAppShell } from "../shell/AuthenticatedAppShell";
import { DashboardView } from "./DashboardHome";
import { STEP_META } from "../verification/JourneyParts";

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

function render(m: SessionMeResponse): string {
  return renderToStaticMarkup(createElement(DashboardView, { me: m, dateLabel: "date", stale: false, refreshing: false, onRetry: () => undefined }));
}

const actionLinks = (html: string) => html.match(/verification:journey\.action\.[a-z]+/g) ?? [];

test("a new applicant gets exactly one primary verification action", () => {
  const html = render(me());
  assert.deepEqual(actionLinks(html), ["verification:journey.action.start"]);
  assert.match(html, /href="\/verification"/);
});

test("unconnected commercial sections and the public support page are not rendered", () => {
  const html = render(me());
  for (const absent of ["marketTitle", "trackingTitle", "notificationsTitle", "unavailableBody", "/auth/support"]) {
    assert.equal(html.includes(absent), false, absent);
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
  assert.equal(greeting, "dashboard:welcome");
  assert.match(html, /<bdi[^>]*dir="ltr"[^>]*>synthetic@example\.test<\/bdi>/);
});

test("signed-in navigation is limited to dashboard and verification", () => {
  const html = renderToStaticMarkup(createElement(AuthenticatedAppShell, { title: "x", children: null }));
  const hrefs = Array.from(new Set(Array.from(html.matchAll(/<a\b[^>]*\shref="([^"]+)"/g), (m) => m[1])));
  assert.deepEqual(hrefs.sort(), ["/dashboard", "/verification"]);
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
