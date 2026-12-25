#!/usr/bin/env node
/**
 * What an operator sees when a command may have been carried out but no usable answer arrived.
 * Drives the production build of the Admin Panel in Chromium. Every API answer is made up here;
 * no service, database or identity provider runs, and all data is synthetic.
 *
 * Usage: ADMIN_URL=http://127.0.0.1:3101 SESSION_PORT=3199 node admin-unknown-outcome.e2e.mjs
 * The Admin server must run with ADMIN_MIDDLEWARE_ORIGIN=http://127.0.0.1:$SESSION_PORT.
 */
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { chromium } = createRequire(path.join(root, "frontend/package.json"))("playwright");
const ADMIN = process.env.ADMIN_URL;
const ID = "11111111-1111-4111-8111-111111111111";
const ME = { state: "active", username: "synthetic", permissions: [], isSuperAdmin: true };
const UNKNOWN = "ممکن است";
const NOTHING_CHANGED = /تغییری (انجام نشد|اعمال نشد|نکرد)/;

const session = createServer((_req, res) => res.setHeader("content-type", "application/json").end(JSON.stringify(ME)));
await new Promise((resolve) => session.listen(Number(process.env.SESSION_PORT), "127.0.0.1", resolve));
const browser = await chromium.launch();
let failed = 0;

/** `answers`: "METHOD path" → a list of answers, the last one repeated. An answer is [status, body] or "lost". */
async function scenario(name, url, answers, run) {
  const context = await browser.newContext();
  await context.addCookies([{ name: "hamsu_admin_session", value: ID, url: ADMIN }]);
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  const sent = [];
  await page.route("**/api/**", async (route) => {
    const key = `${route.request().method()} ${new URL(route.request().url()).pathname}`;
    sent.push(key);
    const list = answers[key];
    if (key === "GET /api/auth/me" || !list) return route.fulfill({ status: key === "GET /api/auth/me" ? 200 : 404, json: key === "GET /api/auth/me" ? ME : {} });
    const next = list.length > 1 ? list.shift() : list[0];
    return next === "lost" ? route.abort() : route.fulfill({ status: next[0], json: next[1] });
  });
  const text = () => page.locator("main").innerText();
  const sees = (value) => page.locator("main").getByText(value).first().waitFor();
  try {
    await page.goto(`${ADMIN}${url}`);
    await run({ page, sent, text, sees, count: (key) => sent.filter((k) => k === key).length });
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name}: ${String(err?.message ?? err).split("\n")[0]}\n     page: ${(await text().catch(() => "")).replace(/\s+/g, " ").slice(0, 400)}`);
  } finally {
    await context.close();
  }
}
const expect = (ok, what) => {
  if (!ok) throw new Error(what);
};

const GRANTS = [200, { grantableKeys: ["smtp:manage"], grants: [] }];
const grant = async ({ page }) => {
  await page.locator("#grant-username").fill("synthetic-operator");
  await page.locator("#perm-key").selectOption("smtp:manage");
  await page.locator("form button[type=submit]").first().click();
};
await scenario("grants: a lost answer and a failed list keep the warning, and offer no repeat", "/security/permissions",
  { "GET /api/rbac/grants": [GRANTS, [503, {}], GRANTS], "POST /api/rbac/grants": ["lost"] },
  async (t) => {
    await grant(t);
    await t.sees(UNKNOWN);
    expect((await t.page.locator("#grant-username").count()) === 0, "the form is gone while the list is unknown");
    expect(!(await t.text()).includes("فقط"), "not a statement about the role");
    await t.page.getByRole("button", { name: "خواندن دوبارهٔ فهرست" }).click();
    await t.page.locator("#grant-username").waitFor();
    await t.sees(UNKNOWN);
    expect(t.count("POST /api/rbac/grants") === 1, "sent once");
  });
await scenario("grants: a gateway error is unknown, not a refusal", "/security/permissions",
  { "GET /api/rbac/grants": [GRANTS], "POST /api/rbac/grants": [[502, {}]] },
  async (t) => {
    await grant(t);
    await t.sees(UNKNOWN);
    expect(t.count("GET /api/rbac/grants") >= 2, "the list was read again");
  });
await scenario("grants: another operator is told about the role", "/security/permissions",
  { "GET /api/rbac/grants": [[403, { code: "FORBIDDEN" }]] },
  async (t) => t.sees("فقط مدیر ارشد"));

const kycCase = (status) => [200, {
  case: {
    verificationCaseId: ID, caseKind: "individual", status, createdAt: "2026-12-01T08:00:00Z", updatedAt: "2026-12-01T08:00:00Z", decisionReason: null,
    applicant: { userAccountId: null, accountCategory: null, name: "Synthetic", emailMasked: "s***@example.invalid" }, checks: [], history: [],
  },
  capabilities: { queueAccess: true, preliminaryReview: true, finalDecision: true },
}];
const KYC = `/api/identity/kyc/cases/${ID}`;
const decide = async ({ page }) => {
  await page.locator("main textarea").fill("synthetic reason");
  await page.getByRole("button", { name: "تأیید نهایی" }).click();
  await page.getByRole("button", { name: "تأیید ثبت" }).click();
};
await scenario("KYC: the warning survives a failed read; the typed reason and the present state come back", `/identity/kyc/cases/${ID}`,
  { [`GET ${KYC}`]: [kycCase("under_review"), [503, { code: "IDENTITY_READ_UNAVAILABLE" }], kycCase("under_review")], [`POST ${KYC}/decision`]: [[504, { code: "COMMAND_OUTCOME_UNKNOWN" }]] },
  async (t) => {
    await decide(t);
    await t.sees("خواندن پرونده ممکن نشد");
    await t.sees(UNKNOWN);
    expect(!NOTHING_CHANGED.test(await t.text()), "no claim that nothing changed");
    expect((await t.page.locator("main textarea").count()) === 0, "no repeat before the case was read");
    await t.page.getByRole("button", { name: "خواندن دوبارهٔ پرونده" }).click();
    await t.page.locator("main textarea").waitFor();
    expect((await t.page.locator("main textarea").inputValue()) === "synthetic reason", "the reason is kept");
    await t.sees(UNKNOWN);
    expect(t.count(`POST ${KYC}/decision`) === 1, "sent once");
  });
await scenario("KYC: a decision that was carried out is shown as decided", `/identity/kyc/cases/${ID}`,
  { [`GET ${KYC}`]: [kycCase("under_review"), kycCase("approved")], [`POST ${KYC}/decision`]: ["lost"] },
  async (t) => {
    await decide(t);
    await t.sees("اقدامی برای آن باز نیست");
    await t.sees(UNKNOWN);
  });

const OPP = `/api/marketplace/opportunities/${ID}`;
const opportunity = [200, {
  opportunityId: ID, title: "Synthetic", state: "Pending approval", mode: "single", divisible: false, specification: null,
  organizerPartyId: ID, history: [], approvals: [], cancellation: null, isRemainder: false, fullCompletionRequired: false,
}];
const allowed = { keyApproved: true, granted: true };
const market = (reads) => ({
  "GET /api/marketplace/capabilities": [[200, { commands: { "opportunity.review": allowed, "opportunity.approve": allowed, "opportunity.reject": allowed } }]],
  [`GET ${OPP}`]: reads,
  [`POST ${OPP}/approve`]: [[504, { code: "COMMAND_OUTCOME_UNKNOWN" }]],
});
await scenario("marketplace: the warning survives a failed read", `/marketplace/opportunities/${ID}`,
  market([opportunity, [503, { code: "MARKET_COMMAND_UNAVAILABLE" }]]),
  async (t) => {
    await t.page.getByRole("button", { name: "تأیید انتشار" }).click();
    await t.sees("وضعیت تازه خوانده نشد");
    await t.sees(UNKNOWN);
    expect(!NOTHING_CHANGED.test(await t.text()), "no claim that nothing changed");
    // The form stays, so that typed text is not lost (D-181). No way of using it sends anything.
    const button = t.page.getByRole("button", { name: "تأیید انتشار" });
    await button.click();
    await button.dblclick();
    await button.press("Enter");
    await button.press("Space");
    await button.evaluate((el) => { el.click(); el.closest("form")?.requestSubmit(); });
    // Neither does another page of the panel.
    await t.page.locator('main a[href="/marketplace/opportunities"]').click();
    await t.page.getByRole("link", { name: "رفتن به همان صفحه" }).click();
    await t.page.waitForURL(`**/marketplace/opportunities/${ID}`);
    await t.sees(UNKNOWN);
    await t.page.waitForTimeout(500);
    expect(t.count(`POST ${OPP}/approve`) === 1, "no repeat before the state was read");
    expect((await t.page.getByRole("button", { name: "بررسی کردم" }).count()) === 0, "no confirmation before the state was read");
  });
await scenario("marketplace: after a successful read the warning stays and a repeat is the operator's choice", `/marketplace/opportunities/${ID}`,
  market([opportunity]),
  async (t) => {
    await t.page.getByRole("button", { name: "تأیید انتشار" }).click();
    await t.sees(UNKNOWN);
    await t.page.waitForTimeout(500);
    expect(t.count(`POST ${OPP}/approve`) === 1, "nothing is sent again by itself");
    expect(t.count(`GET ${OPP}`) >= 2, "the state was read again");
    await t.page.getByRole("button", { name: "تأیید انتشار" }).click();
    await t.page.waitForTimeout(500);
    expect(t.count(`POST ${OPP}/approve`) === 1, "not before the operator confirmed the review");
    await t.page.getByRole("button", { name: "بررسی کردم" }).click();
    await t.page.getByRole("button", { name: "تأیید انتشار" }).dblclick();
    await t.page.waitForTimeout(500);
    expect(t.count(`POST ${OPP}/approve`) === 2, "the operator may repeat, once per decision");
  });

await browser.close();
session.close();
console.log(failed ? `${failed} failed` : "admin-unknown-outcome.e2e.mjs: ok");
process.exit(failed ? 1 : 0);
