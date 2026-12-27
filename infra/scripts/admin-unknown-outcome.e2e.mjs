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

/** `answers`: "METHOD path" → a list of answers, the last one repeated. An answer is [status, body], "lost", or a function that resolves to one. */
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
    if (!list) return route.fulfill({ status: key === "GET /api/auth/me" ? 200 : 404, json: key === "GET /api/auth/me" ? ME : {} });
    let next = list.length > 1 ? list.shift() : list[0];
    if (typeof next === "function") next = await next();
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
{
  let release;
  const slow = new Promise((resolve) => { release = () => resolve([200, {}]); });
  await scenario("KYC: a slow command of another page blocks one attempt, says so, and does not lock the page", `/marketplace/opportunities/${ID}`,
    { ...market([opportunity]), [`POST ${OPP}/approve`]: [() => slow], [`GET ${KYC}`]: [kycCase("under_review")], [`POST ${KYC}/decision`]: [[200, {}]] },
    async (t) => {
      await t.page.getByRole("button", { name: "تأیید انتشار" }).click();
      await t.page.evaluate((url) => window.next.router.push(url), `/identity/kyc/cases/${ID}`); // the page is left, not reloaded
      await t.sees("s***@example.invalid");
      await decide(t);
      await t.sees("درخواست قبلی هنوز در حال ارسال است و این درخواست ارسال نشد.");
      expect(t.count(`POST ${KYC}/decision`) === 0, "nothing sent");
      expect((await t.page.locator("main textarea").inputValue()) === "synthetic reason", "the reason is kept");
      const confirm = t.page.getByRole("button", { name: "تأیید ثبت" });
      expect(await confirm.isEnabled(), "the button is usable again");
      const answered = t.page.waitForEvent("requestfinished", (r) => r.url().endsWith("/approve"));
      release();
      await answered;
      await confirm.click();
      await t.sees("تصمیم نهایی ثبت شد.");
      expect(t.count(`POST ${KYC}/decision`) === 1 && t.count(`POST ${OPP}/approve`) === 1, "each command sent once");
    });
}
const endedSession = (answers) => () => {
  answers["GET /api/auth/me"] = [[401, { code: "UNAUTHORIZED" }]];
  return [401, { code: "UNAUTHORIZED" }];
};
{
  const COMP = `/api/marketplace/competitions/${ID}`;
  const answers = {
    "GET /api/marketplace/capabilities": [[200, { commands: { "competition.view": allowed, "offer.invalidate": allowed } }]],
    [`GET ${COMP}`]: [[200, {
      opportunityId: ID, title: "Synthetic cargo", priceUnit: "USD", quantityUnit: "t", quantityCap: "100", basePrice: "10", mode: "auction", transactionCurrency: "USD",
      startTime: "2026-12-01T08:00:00Z", endTime: "2026-12-30T08:00:00Z", phase: "open", outcome: null, outcomeReason: null, holdReason: null, remainderRequestedQuantity: null,
      serverTime: "2026-12-02T08:00:00Z", allocations: [], invoices: [],
      ranking: [{ rank: 1, alias: "P-77", participantPartyId: ID, offerId: ID, score: "1", unitPrice: "12", quantity: "100", submissionTime: "2026-12-02T08:00:00Z", registrationNumber: "SYN-1", automatic: false }],
    }]],
  };
  answers[`POST ${COMP}/offers/${ID}/invalidate`] = [endedSession(answers)];
  await scenario("competition: without a session the typed text stays and no record does", `/marketplace/competitions/${ID}`, answers, async (t) => {
    await t.sees("Synthetic cargo");
    await t.page.getByRole("button", { name: "ابطال", exact: true }).click();
    await t.page.getByLabel("دلیل ابطال").fill("synthetic reason");
    await t.page.getByLabel("اثر بر محاسبات").fill("synthetic impact");
    await t.page.getByRole("button", { name: "ثبت ابطال" }).click();
    await t.page.locator('[data-command-hold="signed_out"]').waitFor();
    expect(!/Synthetic cargo|P-77|SYN-1/.test(await t.text()), "no title, participant or offer");
    expect((await t.page.locator("main table").count()) === 0, "no table");
    expect((await t.page.getByLabel("دلیل ابطال").inputValue()) === "synthetic reason", "the text is kept");
  });
}
const signInAgain = async (t, answers) => {
  delete answers["GET /api/auth/me"];
  await t.page.getByRole("button", { name: "وارد شدم، ادامه" }).click();
  await t.page.locator('[data-command-hold="review"]').waitFor();
};
{
  const DOCS = "/api/marketplace/documents";
  const answers = market([opportunity]);
  answers["GET /api/marketplace/capabilities"][0][1].commands["document.review"] = allowed;
  answers[`GET ${DOCS}`] = [[200, { items: [{
    documentId: ID, kind: "opportunity", requirementKey: null, title: "Synthetic certificate", contentType: "application/pdf", sizeBytes: 1000, filename: "synthetic.pdf",
    scanStatus: "clean", reviewStatus: "pending", reviewReason: null, inherited: false, uploadedAt: "2026-12-01T08:00:00Z", ownerPartyId: ID,
  }] }]];
  answers[`POST ${DOCS}/${ID}/decision`] = [endedSession(answers)];
  await scenario("documents: hidden without a session; the open card and its reason come back after sign-in", `/marketplace/opportunities/${ID}`, answers, async (t) => {
    await t.page.getByText("Synthetic certificate").click();
    const reason = t.page.locator(`#doc-reason-${ID}`);
    await reason.fill("synthetic reason");
    await t.page.getByRole("button", { name: "رد سند" }).click();
    await t.page.locator('[data-command-hold="signed_out"]').waitFor();
    await reason.waitFor({ state: "hidden" });
    expect(!(await t.text()).includes("Synthetic"), "no document and no opportunity");
    await signInAgain(t, answers);
    await reason.waitFor({ state: "visible" });
    expect((await reason.inputValue()) === "synthetic reason", "the reason is kept");
    expect(t.count(`POST ${DOCS}/${ID}/decision`) === 1, "sent once");
  });
}
{
  const answers = {
    "GET /api/marketplace/capabilities": [[200, { commands: { "catalog.read": allowed, "catalog.manage": allowed } }]],
    "GET /api/marketplace/catalog": [[200, {
      categories: [{ categoryId: ID, code: "synthetic", labelFa: "Synthetic category", labelEn: "Synthetic", descriptionFa: null, descriptionEn: null, parentCategoryId: null, displayOrder: 0, active: true, rowVersion: 1, publishedTemplateVersion: null, draftTemplateVersion: null }],
      products: [], units: [], packaging: [], deliveryBases: [],
    }]],
  };
  answers["POST /api/marketplace/catalog/categories"] = [endedSession(answers)];
  await scenario("catalog: hidden without a session; typed text comes back after sign-in", "/marketplace/catalog", answers, async (t) => {
    await t.sees("Synthetic category");
    await t.page.getByText("افزودن دسته").click();
    const name = t.page.getByLabel("نام فارسی");
    await name.fill("typed name");
    await t.page.getByLabel("نام انگلیسی").fill("typed");
    await t.page.getByLabel("کد", { exact: true }).fill("typed");
    await t.page.getByRole("button", { name: "ایجاد دسته" }).click();
    await t.page.locator('[data-command-hold="signed_out"]').waitFor();
    await name.waitFor({ state: "hidden" });
    expect(!(await t.text()).includes("Synthetic category"), "no record");
    await signInAgain(t, answers);
    await name.waitFor({ state: "visible" });
    expect((await name.inputValue()) === "typed name", "the text is kept");
  });
}
{
  const answers = market([opportunity]);
  answers[`POST ${OPP}/approve`] = [endedSession(answers)];
  await scenario("marketplace: without a session and typed text the page shows only the notice", `/marketplace/opportunities/${ID}`, answers, async (t) => {
    const approve = t.page.getByRole("button", { name: "تأیید انتشار" });
    await approve.click();
    await t.page.locator('[data-command-hold="signed_out"]').waitFor();
    await approve.waitFor({ state: "hidden" });
    expect(!(await t.text()).includes("Synthetic"), "no record");
  });
}
const CONFIG = "/api/config/overview";
const PUBLISH = "/api/config/publications";
const draft = {
  draftId: ID, settingKey: "publishing.daily_limit", value: 7, note: null, status: "approved", revision: 2, createdBy: "author", authorIds: ["author"],
  createdAt: "2026-12-01T08:00:00Z", updatedAt: "2026-12-01T08:00:00Z", baseVersionNo: 0, publishedConfigVersionId: null, approvalValid: true,
  decision: { approverId: "approver", decision: "approved", justification: null, decidedAt: "2026-12-01T09:00:00Z", draftRevision: 2 },
};
const configuration = [200, {
  settings: [{ key: "publishing.daily_limit", category: "publishing", type: "integer", unit: "count", labelEn: "Synthetic limit", labelFa: "سقف نمونه", min: 0, consumers: [], decisions: [], status: "approved" }],
  current: { configVersionId: null, versionNo: 0, publishedAt: null, publishedBy: null, entries: [] },
  consumers: [], drafts: [draft], actors: {}, me: { id: "publisher", permissions: ["config:view", "config:manage", "config:approve", "config:publish"] },
}];
const publishDraft = async ({ page }) => {
  const box = page.getByRole("checkbox", { name: "انتخاب برای انتشار" });
  if (!(await box.isChecked())) await box.check();
  await page.getByRole("button", { name: "انتشار موارد انتخاب‌شده" }).click();
  await page.getByRole("button", { name: "انتشار نسخهٔ جدید" }).click();
};
for (const [name, url, answers, send] of [
  ["KYC", `/identity/kyc/cases/${ID}`, (refusal) => ({ [`GET ${KYC}`]: [kycCase("under_review"), refusal, kycCase("approved")], [`POST ${KYC}/decision`]: ["lost"] }), decide],
  ["marketplace", `/marketplace/opportunities/${ID}`, (refusal) => market([opportunity, refusal, opportunity]), (t) => t.page.getByRole("button", { name: "تأیید انتشار" }).click()],
  ["configuration", "/system/configuration?tab=drafts", (refusal) => ({ [`GET ${CONFIG}`]: [configuration, refusal, configuration], [`POST ${PUBLISH}`]: ["lost"] }), (t) => publishDraft(t)],
]) {
  for (const status of [403, 404]) {
    await scenario(`${name}: a read refused with ${status} does not settle an unknown outcome`, url, answers([status, { code: status === 403 ? "FORBIDDEN" : "NOT_FOUND" }]),
      async (t) => {
        await send(t);
        await t.sees("وضعیت تازه خوانده نشد");
        const hold = t.page.locator("[data-command-hold]");
        expect((await hold.getAttribute("data-command-hold")) === "unknown", "still unknown");
        expect((await t.page.getByRole("button", { name: "بررسی کردم" }).count()) === 0, "no confirmation without a state");
        await t.page.getByRole("button", { name: "خواندن وضعیت تازه" }).click();
        await t.page.getByRole("button", { name: "بررسی کردم" }).waitFor();
        expect(t.sent.filter((k) => k.startsWith("POST")).length === 1, "sent once");
      });
  }
}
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

for (const [name, answer, own] of [
  ["not confirmed", [503, { code: "PUBLICATION_OUTCOME_UNKNOWN" }], "نتیجهٔ انتشار تأیید نشد"],
  ["published without its drafts", [500, { code: "PUBLICATION_STATE_INCONSISTENT" }], "دوباره منتشر نکنید"],
  ["no answer", "lost", "نتیجه تأیید نشد"],
]) {
  await scenario(`configuration: ${name}, held until it is read and confirmed`, "/system/configuration?tab=drafts",
    { [`GET ${CONFIG}`]: [configuration, [503, {}], configuration], [`POST ${PUBLISH}`]: [answer, [200, { versionNo: 1 }]] },
    async (t) => {
      await publishDraft(t);
      await t.sees(own);
      await t.sees("وضعیت تازه خوانده نشد");
      expect(!NOTHING_CHANGED.test(await t.text()), "no claim that nothing changed");
      await publishDraft(t);
      await t.sees("این درخواست ارسال نشد");
      // Neither another tab of the page nor another form lifts the hold.
      await t.page.getByRole("tab", { name: "تنظیمات" }).click();
      await t.page.getByRole("tab", { name: /^پیش‌نویس‌ها/ }).click();
      await t.page.getByRole("button", { name: "پس‌گرفتن" }).click();
      expect(t.sent.filter((k) => k.startsWith("POST")).length === 1, "one command only");
      await t.page.getByRole("button", { name: "خواندن وضعیت تازه" }).click();
      const confirm = t.page.getByRole("button", { name: "بررسی کردم" });
      await confirm.waitFor();
      expect(t.count(`POST ${PUBLISH}`) === 1, "nothing is sent again by itself");
      await confirm.click();
      await publishDraft(t);
      await t.sees("نسخهٔ جدید منتشر شد");
      expect(t.count(`POST ${PUBLISH}`) === 2, "the operator may publish the same drafts again");
    });
}
await scenario("configuration: a refusal before the publication holds nothing", "/system/configuration?tab=drafts",
  { [`GET ${CONFIG}`]: [configuration], [`POST ${PUBLISH}`]: [[503, { code: "PUBLICATION_LOCK_UNAVAILABLE" }]] },
  async (t) => {
    await publishDraft(t);
    await t.sees("انتشار آغاز نشد");
    expect((await t.page.locator("[data-command-hold]").count()) === 0, "no hold");
  });
await scenario("configuration: a stale revision reads the draft again and cannot overwrite it", "/system/configuration?tab=drafts",
  { [`GET ${CONFIG}`]: [configuration], [`POST /api/config/drafts/${ID}/edit`]: [[409, { code: "DRAFT_CHANGED" }]] },
  async (t) => {
    await t.page.getByRole("button", { name: "ویرایش" }).click();
    const reads = t.count(`GET ${CONFIG}`);
    await t.page.locator("main form").getByRole("textbox").first().fill("9");
    await t.page.locator("main form button[type=submit]").click();
    await t.sees("این پیش‌نویس توسط فرد دیگری تغییر کرده است");
    await t.page.waitForTimeout(300);
    expect(t.count(`GET ${CONFIG}`) === reads + 1, "the drafts were read again");
    expect((await t.page.locator("main form").getByRole("textbox").first().inputValue()) === "9", "the typed value is kept");
    expect((await t.page.locator("[data-command-hold]").count()) === 0, "no hold");
  });

await browser.close();
session.close();
console.log(failed ? `${failed} failed` : "admin-unknown-outcome.e2e.mjs: ok");
process.exit(failed ? 1 : 0);
