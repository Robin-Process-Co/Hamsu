// TASK 16 UX audit: screenshots and measured presentation defects of one surface, on loopback only.
//
//   SURFACE=main-public|main-review|admin-review BASE_URL=http://127.0.0.1:PORT node infra/scripts/ux-audit.mjs
//
// main-public is the real production build without a backend; the two review surfaces are the
// synthetic design-review builds. The run records defects and fails only when a page cannot be
// captured, so a finding never blocks unrelated work. An empty axe result is not WCAG conformance.
import { createRequire } from "node:module";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const require = createRequire(path.resolve("frontend/package.json"));
const { chromium } = require("playwright");
const AXE = require.resolve("axe-core/axe.min.js");

const SURFACE = process.env.SURFACE;
const BASE = process.env.BASE_URL;
const OUT = process.env.OUT_DIR || "ux-audit-evidence";
const WIDTHS = [320, 390, 768, 1024, 1280, 1440, 1920];
const DEEP_WIDTHS = new Set([390, 1440]); // axe and keyboard checks: one phone and one desktop width
const WORKERS = 4;
// The policy PR 48 adds at the Admin edge. Applying it here shows whether a page breaks on it.
const ADMIN_CSP = "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'";
if (!BASE || !/^http:\/\/127\.0\.0\.1:\d+$/.test(BASE)) throw new Error("BASE_URL must be a loopback origin");

const open = (route) => (page) => page.goto(BASE + route, { waitUntil: "networkidle" });

/** Opens one Main review page in a language and data state, then hides the review toolbar. */
const review = (target, lang, data = "ready") => async (page) => {
  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  if (lang === "en") await page.getByRole("button", { name: "English" }).click();
  if (target) await page.locator(`a[href$="${target}"], a[href$="${target}/"]`).first().evaluate((a) => a.click());
  const state = page.locator("select").filter({ has: page.locator('option[value="partial"]') });
  if (data !== "ready") await state.selectOption(data);
  await state.evaluate((el) => { el.closest("section").style.display = "none"; });
};

const admin = (route) => async (page) => {
  await page.goto(`${BASE}/api/auth/review-enter`, { waitUntil: "networkidle" });
  await page.goto(BASE + route, { waitUntil: "networkidle" });
  await page.locator('p[role="note"]').evaluateAll((els) => els.forEach((el) => { el.style.display = "none"; }));
};

/** The status filter by keyboard and by choice: both must change the list and the address. */
const filteredOpportunities = async (page) => {
  await admin("/marketplace/opportunities?state=all")(page);
  const filter = page.getByLabel("وضعیت فرصت");
  await filter.focus();
  await page.keyboard.press("ArrowDown");
  await page.getByText("موردی با این وضعیت وجود ندارد.").waitFor();
  await filter.selectOption("Published");
  await page.getByRole("link", { name: "فرصت نمونه سه" }).waitFor();
  await page.waitForURL(/state=Published/);
};

const both = (name, make) => ["fa", "en"].map((lang) => [`${name}-${lang}`, make(lang)]);
const SURFACES = {
  "main-public": () => [
    ["home", "/"], ["register", "/auth/register"], ["recover-password", "/auth/recover/password"],
    ["recover-username", "/auth/recover/username"], ["access-support", "/auth/support"],
  ].flatMap(([name, route]) => both(name, (lang) => open(lang === "en" ? `/en${route === "/" ? "" : route}` : route))),
  "main-review": () => [
    ...both("dashboard", (lang) => review("", lang)),
    ...["loading", "empty", "partial"].map((data) => [`dashboard-${data}-fa`, review("", "fa", data)]),
    ...[["market", "#M02"], ["my-opportunities", "#M03"], ["my-offers", "#M04"], ["finance", "#M07"], ["verification", "/verification"]]
      .flatMap(([name, target]) => both(name, (lang) => review(target, lang))),
    ["market-empty-fa", review("#M02", "fa", "empty")],
  ],
  "admin-review": () => [
    ["login", open("/login")],
    ["dashboard", admin("/")], ["parties", admin("/identity/parties")], ["kyc-queues", admin("/identity/kyc/queues")],
    ["kyc-case", admin("/identity/kyc/cases/00000000-0000-4000-8000-000000000301")],
    ["market-opportunities", admin("/marketplace/opportunities?state=all")],
    ["market-opportunities-empty", admin("/marketplace/opportunities?state=Cancelled")],
    ["market-opportunities-filtered", filteredOpportunities],
    ["permissions", admin("/security/permissions")], ["smtp", admin("/communications/providers/smtp")],
    ["email-delivery", admin("/communications/registration-email-delivery")],
    ["finnotech", admin("/system/external-services/finnotech")], ["support-tickets", admin("/support/tickets")],
  ],
};
if (!SURFACES[SURFACE]) throw new Error(`unknown SURFACE ${SURFACE}`);

/** Facts read from the rendered page. Runs in the browser. */
function measure() {
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1 && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  };
  const name = (el) => (el.getAttribute("aria-label") || el.innerText || el.id || el.tagName).trim().slice(0, 40);
  const root = document.documentElement;
  const small = [...document.querySelectorAll("a[href], button, select, input:not([type=hidden]), summary")]
    // Links inside a sentence are exempt from the target-size rule; a labelled choice control uses its label.
    .filter((el) => visible(el) && !el.closest(".visually-hidden") && !(el.tagName === "A" && getComputedStyle(el).display === "inline"))
    .map((el) => {
      const box = (["checkbox", "radio"].includes(el.type) && el.closest("label")) || el;
      const r = box.getBoundingClientRect();
      return { name: name(box), width: Math.round(r.width), height: Math.round(r.height) };
    })
    .filter((t) => t.height < 44 || t.width < 44);
  const tiny = new Set();
  for (const el of document.querySelectorAll("body *")) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (own && visible(el) && parseFloat(getComputedStyle(el).fontSize) < 12) tiny.add(`${getComputedStyle(el).fontSize} ${name(el)}`);
  }
  return {
    overflow: Math.max(0, root.scrollWidth - root.clientWidth),
    smallTargets: small,
    textBelow12px: [...tiny],
    headings1: [...document.querySelectorAll("h1")].filter((el) => el.checkVisibility()).length,
    wordmarks: [...document.images].filter((i) => /\/brand\/.*Logo/.test(i.src) && visible(i)).length,
    lang: root.lang, dir: root.dir,
  };
}

/** Tabs through the page: the order of the stops, and those that show no outline or shadow. */
async function focusStops(page) {
  const focusOrder = [];
  const focusWithoutIndicator = [];
  for (let i = 0; i < 40; i += 1) {
    await page.keyboard.press("Tab");
    const stop = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const s = getComputedStyle(el);
      const shown = (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== "none";
      return { shown, name: (el.getAttribute("aria-label") || el.innerText || el.id || el.tagName).trim().slice(0, 40) };
    });
    if (!stop) break;
    focusOrder.push(stop.name);
    if (!stop.shown) focusWithoutIndicator.push(stop.name);
  }
  return { focusOrder, focusWithoutIndicator };
}

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const queue = SURFACES[SURFACE]().flatMap(([name, go]) => WIDTHS.map((width) => ({ name, go, width })));
const total = queue.length;
const results = [];

async function capture({ name, go, width }) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: "reduce", locale: "fa-IR" });
  const page = await context.newPage();
  const result = { page: name, width, captured: false, pageErrors: [], cspViolations: [] };
  page.on("pageerror", (error) => result.pageErrors.push(String(error.message).split("\n")[0]));
  page.on("console", (m) => { if (/Content Security Policy/i.test(m.text())) result.cspViolations.push(m.text().slice(0, 240)); });
  if (SURFACE === "admin-review") {
    await page.route("**/*", async (route) => {
      if (route.request().resourceType() !== "document") return route.fallback();
      const response = await route.fetch({ maxRedirects: 0 });
      return route.fulfill({ response, headers: { ...response.headers(), "content-security-policy": ADMIN_CSP, "x-frame-options": "DENY" } });
    });
  }
  try {
    await go(page);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `${OUT}/${name}-${width}.png`, fullPage: true });
    // Touch layouts are selected by `pointer: coarse`. The screenshot keeps the plain viewport.
    if (width <= 768) {
      const cdp = await context.newCDPSession(page);
      await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
      result.coarsePointer = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
    }
    Object.assign(result, await page.evaluate(measure));
    if (DEEP_WIDTHS.has(width)) {
      await page.addScriptTag({ path: AXE });
      result.axe = await page.evaluate(async () => {
        const run = await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] });
        return run.violations.map((v) => ({ id: v.id, impact: v.impact, count: v.nodes.length, sample: v.nodes[0].target.join(" "), why: v.nodes[0].failureSummary.slice(0, 240) }));
      });
      Object.assign(result, await focusStops(page));
    }
    result.captured = true;
  } catch (error) {
    result.error = String(error.message || error).split("\n")[0];
  }
  await context.close();
  results.push(result);
}
await Promise.all(Array.from({ length: WORKERS }, async () => { while (queue.length) await capture(queue.shift()); }));
await browser.close();

results.sort((a, b) => a.page.localeCompare(b.page) || a.width - b.width);
const failed = results.filter((r) => !r.captured);
const lines = [`### UX audit: ${SURFACE}`, "", `Revision \`${process.env.TESTED_SHA || "unknown"}\`, ${total - failed.length}/${total} captured. Synthetic or backend-less build, not the deployed environment.`, "", "| Page | Width | Overflow px | Targets under 44px | Text under 12px | Wordmarks | axe | No focus indicator | Page or CSP errors |", "|---|---|---|---|---|---|---|---|---|"];
for (const r of results) {
  if (!r.captured) { lines.push(`| ${r.page} | ${r.width} | NOT CAPTURED: ${r.error} | | | | | | |`); continue; }
  const phone = r.width <= 768; // the 44px target is required on touch layouts
  const axe = r.axe ? r.axe.map((v) => `${v.id} (${v.count})`).join(", ") || "none" : "";
  if (r.overflow || (phone && r.smallTargets.length) || r.textBelow12px.length || r.wordmarks > 1 || r.axe?.length || r.focusWithoutIndicator?.length || r.pageErrors.length || r.cspViolations.length)
    lines.push(`| ${r.page} | ${r.width} | ${r.overflow} | ${phone ? r.smallTargets.length : ""} | ${r.textBelow12px.length} | ${r.wordmarks} | ${axe} | ${r.focusWithoutIndicator?.length ?? ""} | ${r.pageErrors.length + r.cspViolations.length || ""} |`);
}
writeFileSync(`${OUT}/results.json`, JSON.stringify({ surface: SURFACE, commit: process.env.TESTED_SHA || null, classification: SURFACE === "main-public" ? "MOCK (production build, no backend)" : "SIMULATED (synthetic review build)", results }, null, 2));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join("\n")}\n`);
console.log(lines.join("\n"));
process.exit(failed.length ? 1 : 0);
