import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { composeSnapshot, modeOf, SCENARIO_ORDER, buildReview, defaultSwitches } from "../../design-review/scenarios";
import { canView, decisionFor } from "@/lib/access/capabilities";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ModuleView, REVIEW_PAGES, reviewHref } from "../../design-review/modules/ModuleView";
import { COLLECTIONS } from "../../design-review/modules/content";
import { formatDate, toLatinDigits } from "../../design-review/modules/kit";

const frontend = join(dirname(fileURLToPath(import.meta.url)), "../..");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

test("production sources never import the design review", () => {
  for (const file of files(join(frontend, "src"))) {
    if (!/\.(ts|tsx|mjs|css)$/.test(file) || file.endsWith("designReview.test.ts")) continue;
    // Any import, re-export, dynamic import or CSS @import naming the review directory.
    assert.equal(/(?:from|import|require)\s*\(?\s*["'][^"']*design-review/.test(readFileSync(file, "utf8")), false, file);
  }
});

test("the review has no production route and no runtime switch", () => {
  const pages = files(join(frontend, "src/pages")).map((f) => f.slice(join(frontend, "src/pages").length));
  assert.equal(pages.some((p) => /review|preview|synthetic/i.test(p)), false);
  const nextConfig = readFileSync(join(frontend, "next.config.mjs"), "utf8");
  assert.equal(/review|preview/i.test(nextConfig), false);
  const build = readFileSync(join(frontend, "design-review/build.sh"), "utf8");
  assert.match(build, /rm -rf "\$work\/src\/pages"/);
  assert.match(build, /output: "export"/);
  assert.ok(existsSync(join(frontend, "design-review/page.tsx")));
});

test("review code reads no session, API, storage or network", () => {
  for (const file of files(join(frontend, "design-review")).filter((f) => /\.(ts|tsx)$/.test(f))) {
    // Type-only imports of the session shape are allowed; nothing may call the session API.
    const source = readFileSync(file, "utf8").replace(/^import type .*$/gm, "");
    for (const banned of ["fetch(", "localStorage", "sessionStorage", "document.cookie", "@/lib/auth/api\"", "useSessionMe", "XMLHttpRequest", "sendBeacon"]) {
      assert.equal(source.includes(banned), false, `${file}: ${banned}`);
    }
  }
});

test("every review destination renders for every scenario, language and data state", () => {
  for (const id of SCENARIO_ORDER) {
    for (const lang of ["fa", "en"] as const) {
      for (const data of ["ready", "loading", "empty", "partial"] as const) {
        const { content, access } = buildReview(id, lang, defaultSwitches(id), data);
        for (const target of REVIEW_PAGES) {
          const html = renderToStaticMarkup(createElement(ModuleView, { target, lang, data, access, me: content.me, onRetry: () => undefined }));
          assert.ok(html.length > 0, `${id} ${lang} ${data} ${target}`);
          assert.equal(/undefined|NaN|\[object Object\]/.test(html), false, `${id} ${lang} ${data} ${target}`);
        }
      }
    }
  }
});

test("review destinations follow access: hidden capabilities never render content", () => {
  const registered = buildReview("registered", "en", defaultSwitches("registered"), "ready");
  const html = renderToStaticMarkup(createElement(ModuleView, { target: "#M02", lang: "en", data: "ready", access: registered.access, me: registered.content.me, onRetry: () => undefined }));
  assert.equal(html.includes("OPP-SYN"), false);
  const combined = buildReview("combined", "en", defaultSwitches("combined"), "ready");
  const market = renderToStaticMarkup(createElement(ModuleView, { target: "#M02", lang: "en", data: "ready", access: combined.access, me: combined.content.me, onRetry: () => undefined }));
  // Read-only marketplace: records stay visible, the create action is withheld.
  assert.match(market, /OPP-SYN-101/);
  assert.match(market, /View only/);
});

test("every review form validates required fields and normalizes Persian digits", () => {
  assert.equal(toLatinDigits("۱۲۳٤٥"), "12345");
  for (const spec of Object.values(COLLECTIONS)) {
    const forms = [spec.create?.form, ...spec.rows.flatMap((r) => (r.actions ?? []).map((a) => a.form))].filter(Boolean);
    for (const form of forms) assert.ok(form!.fields.some((f) => f.required), `${spec.id} ${form!.id}`);
  }
});

test("fixture composition reproduces the D-138 worked cases", () => {
  const both = composeSnapshot("agreement", ["debtor", "negative"]);
  const mode = (cap: Parameters<typeof decisionFor>[1]) => {
    const d = decisionFor(both, cap);
    return !d.visible ? "H" : d.create ? "F" : "R";
  };
  assert.equal(mode("view_marketplace"), "R");
  assert.equal(mode("submit_offer"), "H");
  assert.equal(mode("contracts"), "R");
  assert.equal(mode("fulfil_obligations"), "F");
  assert.equal(mode("pay_debt"), "F");
  const registeredDebtor = composeSnapshot("registered", ["debtor"]);
  assert.equal(decisionFor(registeredDebtor, "pay_debt").visible, false);
  assert.equal(modeOf("identity_verification", "verified"), "R");
});

test("scenarios stay synthetic and supply marketplace data only where it is visible", () => {
  for (const id of SCENARIO_ORDER) {
    for (const lang of ["fa", "en"] as const) {
      const { content, access } = buildReview(id, lang, defaultSwitches(id), "ready");
      // Registered-only accounts get no marketplace data at all (D-138 cell H).
      if (!canView(access, "view_marketplace")) assert.equal(content.opportunities, null, id);
      assert.equal(content.me.email.endsWith("@example.test"), true, id);
      if (content.displayName) assert.equal(content.displayName.includes("@"), false, id);
    }
  }
  const registered = buildReview("registered", "fa", defaultSwitches("registered"), "ready");
  assert.equal(registered.content.opportunities, null);
  assert.equal(canView(registered.access, "view_marketplace"), false);
});

test("exported nav hrefs resolve to review pages", () => {
  assert.equal(reviewHref("/#M02"), "#M02");
  assert.equal(reviewHref("/verification/"), "/verification");
  assert.equal(reviewHref("/dashboard/"), "/dashboard");
  assert.equal(reviewHref("#M09.security"), "#M09.security");
  for (const page of REVIEW_PAGES) assert.equal(reviewHref(page.startsWith("#") ? `/${page}` : `${page}/`), page);
});

test("calendar dates show no time; timestamps keep it", () => {
  assert.equal(formatDate("2015-05-10", "en"), "10 May 2015");
  assert.match(formatDate("2015-05-10T08:00:00.000Z", "en"), /12:30/);
});
