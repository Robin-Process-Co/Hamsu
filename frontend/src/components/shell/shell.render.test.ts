import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CAPABILITIES, existingPolicySnapshot, facetsForMode, type AccessSnapshot } from "@/lib/access/capabilities";
import { filterNavigation } from "@/lib/navigation/registry";
import { MainShellView, type MainShellViewProps } from "./MainShellView";

function shell(overrides: Partial<MainShellViewProps> = {}): string {
  const props: MainShellViewProps = {
    title: "Dashboard",
    pathname: "/dashboard",
    groups: filterNavigation({ access: existingPolicySnapshot(), mode: "live", workspace: "personal" }),
    workspace: { kind: "personal", category: "iranian_individual", organizationName: null },
    account: { email: "synthetic@example.test", contextLabel: "ctx", showVerification: true },
    onSignOut: () => undefined,
    onNavigate: () => undefined,
    children: null,
    ...overrides,
  };
  return renderToStaticMarkup(createElement(MainShellView, props));
}

test("current page, named navigation, skip link and keyboard search trigger are present", () => {
  const html = shell();
  assert.match(html, /<a[^>]*href="\/dashboard"[^>]*aria-current="page"/);
  assert.match(html, /aria-label="navigation:shell\.navLabel"/);
  assert.match(html, /href="#main-content"/);
  assert.match(html, /aria-keyshortcuts="Control\+K Meta\+K"/);
  assert.match(html, /aria-controls="main-primary-nav"/);
});

test("drawer and search dialogs are not rendered until opened", () => {
  const html = shell();
  assert.equal(html.includes('role="dialog"'), false);
});

test("the email is an identifier in the header, never a greeting or initial", () => {
  const html = shell();
  assert.match(html, /<bdi[^>]*dir="ltr"[^>]*>synthetic@example\.test<\/bdi>/);
  assert.equal(/>S<\/span>/.test(html), false);
});

test("organization context shows its authorized name only when supplied", () => {
  const html = shell({ workspace: { kind: "organization", category: "legal_entity_operator", organizationName: "Synthetic Co." } });
  assert.match(html, /navigation:workspace\.organization/);
  assert.match(html, /Synthetic Co\./);
});

test("review groups render children as an expandable disclosure", () => {
  const decisions: AccessSnapshot["decisions"] = {};
  for (const cap of CAPABILITIES) decisions[cap] = facetsForMode("F");
  const groups = filterNavigation({ access: { source: "synthetic", decisions }, mode: "review", workspace: "personal" });
  const html = shell({ groups, pathname: "/verification" });
  assert.match(html, /<button[^>]*aria-expanded="true"[^>]*>/);
  assert.match(html, /navigation:group\.commercial/);
  assert.match(html, /<a[^>]*href="\/verification"[^>]*aria-current="page"/);
});
