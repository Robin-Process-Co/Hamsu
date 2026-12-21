import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { composeSnapshot, modeOf, SCENARIO_ORDER, buildReview, defaultSwitches } from "../../design-review/scenarios";
import { canView, decisionFor } from "@/lib/access/capabilities";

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
  for (const name of ["DesignReviewApp.tsx", "scenarios.ts", "page.tsx"]) {
    const source = readFileSync(join(frontend, "design-review", name), "utf8");
    for (const banned of ["fetch(", "localStorage", "sessionStorage", "document.cookie", "@/lib/auth/api\"", "useSessionMe", "XMLHttpRequest", "sendBeacon"]) {
      if (banned === "@/lib/auth/api\"" && name === "scenarios.ts") continue; // type-only import of the session shape
      assert.equal(source.includes(banned), false, `${name}: ${banned}`);
    }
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
