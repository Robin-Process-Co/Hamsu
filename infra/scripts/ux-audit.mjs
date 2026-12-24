// TASK 16 UX audit: screenshots and measured presentation defects of one surface, on loopback only.
//
//   SURFACE=main-public|main-forms|main-review|admin-review BASE_URL=http://127.0.0.1:PORT node infra/scripts/ux-audit.mjs
//
// main-public is the real production build without a backend; main-forms is the same code with the
// marketplace preview flag and simulated answers; the two review surfaces are the synthetic
// design-review builds. The run records defects and fails only when a page cannot be
// captured or a tested behaviour differs, so a presentation finding never blocks unrelated work.
// An empty axe result is not WCAG conformance.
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
  const titles = await page.locator("h1").allInnerTexts();
  check(titles.length === 1, `one level-one heading, got ${titles.join(" | ")}`);
};

/** Counts in the navigation use the digits of the page language. */
const dashboard = (lang) => async (page) => {
  await review("", lang)(page);
  const badge = await page.locator('nav [class*="navBadge"]').first().textContent({ timeout: 5000 });
  check((lang === "fa" ? /^[۰-۹]+/ : /^[0-9]+/).test(badge.trim()), `a count in ${lang} digits, got ${badge}`);
};

/** Invoice numbers read left to right in both languages, also beyond six digits. */
const finance = (lang) => async (page) => {
  await review("#M07", lang)(page);
  for (const tab of [2, 0]) {
    await page.getByRole("tab").nth(tab).click();
    const number = page.locator('[dir="ltr"], .ltr-isolate').filter({ hasText: /^INV-1405-(000001|1000000)$/ }).locator("visible=true").first();
    await number.waitFor();
    check((await number.evaluate((el) => getComputedStyle(el).direction)) === "ltr", "a left-to-right invoice number");
  }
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

const TYPED = "دلیل نمونه که نباید از دست برود";
const NOTICE = {
  signed_out: "نشست کاربری شما منقضی شده است. اطلاعات واردشده حفظ شده‌اند. لطفاً دوباره وارد شوید و پس از بررسی اطلاعات، درخواست خود را مجدداً ارسال کنید.",
  unknown: "نتیجه‌ی درخواست مشخص نیست و ممکن است ثبت شده باشد. اطلاعات واردشده حفظ شده‌اند. پیش از ارسال دوباره، وضعیت تازه را بخوانید.",
  stale: "دوباره وارد شده‌اید. تا وضعیت تازه‌ی این صفحه خوانده نشود، درخواستی ارسال نمی‌شود.",
  review: "وضعیت این صفحه تازه شد. درخواست قبلی به‌صورت خودکار تکرار نمی‌شود. وضعیت و اطلاعات واردشده را بررسی کنید و در صورت نیاز، خودتان درخواست را دوباره ثبت کنید.",
};
const HELD_AGAIN = "این درخواست ارسال نشد. ابتدا پیام بالای صفحه را بررسی کنید.";
const check = (ok, what) => { if (!ok) throw new Error(`EXPECTED ${what}`); };
const MARKET_FORM = { route: "/marketplace/opportunities/00000000-0000-4000-8000-000000000503", resource: "/api/marketplace/opportunities/", send: ["لغو مدیریتی فرصت"] };
const KYC_FORM = { route: "/identity/kyc/cases/00000000-0000-4000-8000-000000000301", resource: "/api/identity/kyc/cases/", send: ["درخواست اصلاح از متقاضی", "ارسال درخواست"] };

/**
 * One operator form with a typed reason and a simulated server: `answer` decides what each command
 * gets, and `server` is the session the page sees. All of it is SIMULATED: whether and when the
 * identity provider refuses an operator is proven only by the Keycloak tests of the Admin app.
 */
async function commandForm(page, form, answer) {
  const server = { signedIn: true, username: null, denied: false, failReads: false, sent: 0, reads: 0 };
  await page.route("**/api/**", async (r) => {
    const { pathname } = new URL(r.request().url());
    const json = (status, body) => r.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (pathname === "/api/auth/logout") {
      server.signedIn = false;
      await page.context().clearCookies(); // as the real route does; the middleware reads this cookie
      return json(200, {});
    }
    if (r.request().method() === "POST") { server.sent += 1; return answer(server, json, r); }
    if (pathname === "/api/auth/review-enter") return r.fallback();
    if (!server.signedIn) return json(401, { code: "UNAUTHORIZED" });
    if (pathname === "/api/auth/me" && server.username) return json(200, { ...(await (await r.fetch()).json()), username: server.username });
    if (pathname === "/api/marketplace/capabilities" && server.denied) return json(200, { commands: { "opportunity.review": { keyApproved: true, granted: true } } });
    if (pathname.startsWith(form.resource)) {
      server.reads += 1;
      if (server.failReads) return json(503, { code: "UNAVAILABLE" });
    }
    return r.fallback();
  });
  await admin(form.route)(page);
  const reason = page.getByLabel(/^دلیل/);
  await reason.fill(TYPED);
  const send = async () => { for (const name of form.send) await page.getByRole("button", { name, exact: true }).click(); };
  /** The notice of a phase: its exact text in the page's own alert, the focus on it, and nothing lost. */
  const notice = async (phase, sent) => {
    const box = page.locator(`[data-command-hold="${phase}"]`);
    await box.waitFor();
    const text = (await box.locator('[role="alert"] p').innerText()).replace(/\s+/g, " ").trim();
    check(text.endsWith(NOTICE[phase]), `the ${phase} message, got: ${text}`);
    await page.waitForFunction((p) => document.activeElement?.getAttribute("data-command-hold") === p, phase);
    check(new URL(page.url()).pathname === form.route, `to stay on the page, got ${page.url()}`);
    check((await reason.inputValue()) === TYPED, "the typed text to be kept");
    check(server.sent === sent, `${sent} sent commands, got ${server.sent}`);
    const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie, location.href, history.state]));
    check(!stored.includes(TYPED) && !stored.includes(encodeURIComponent(TYPED)), "no typed text outside component memory");
    return box;
  };
  return { server, reason, send, notice };
}

const endSession = (server, json) => { server.signedIn = false; return json(401, { code: "OPERATOR_TOKEN_INVALID" }); };

/** Session ended: held page, sign-in path, and no command leaves while it is held. */
const refused = (form) => async (page) => {
  const { server, send, notice } = await commandForm(page, form, endSession);
  const account = await page.evaluate(async () => (await (await fetch("/api/auth/me")).json()).username);
  await send();
  const box = await notice("signed_out", 1);
  check(!(await page.locator("body").innerText()).includes(account), "no signed-in account on an ended session");
  const signIn = box.getByRole("link", { name: "ورود دوباره در برگه‌ی تازه" });
  check((await signIn.getAttribute("href")) === "/login" && (await signIn.getAttribute("target")) === "_blank", "a sign-in link in a new tab");
  await signIn.hover();
  check((await signIn.evaluate((el) => window.textContrast(el))) >= 4.5, "a readable sign-in link under the pointer");
  await page.keyboard.press("Tab");
  check(await signIn.evaluate((el) => el === document.activeElement), "the sign-in link to be the next keyboard stop");
  await send();
  await page.getByText(HELD_AGAIN).waitFor();
  await notice("signed_out", 1);
  await box.getByRole("button", { name: "وارد شدم، ادامه" }).click(); // still signed out
  await page.getByText("هنوز وارد نشده‌اید.").waitFor();
  check(server.sent === 1, "no replay of the command");
};

/** Signs in again as the same operator and returns to the page, as a new tab would cause. */
const signInAgain = async (page, server) => {
  server.signedIn = true;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
};

/** After a new sign-in: rights and state are read again, and only the operator can send again. */
const resumed = (form, resend) => async (page) => {
  let ended = false;
  const { server, send, notice, reason } = await commandForm(page, form, (s, json) => {
    if (ended) return json(200, {});
    ended = true;
    return endSession(s, json);
  });
  await send();
  await notice("signed_out", 1);
  const reads = server.reads;
  server.failReads = true;
  await signInAgain(page, server);
  await page.getByText("وضعیت تازه خوانده نشد. دوباره تلاش کنید.").waitFor();
  const stale = await notice("stale", 1);
  server.failReads = false;
  await stale.getByRole("button", { name: "خواندن وضعیت تازه" }).click();
  const box = await notice("review", 1);
  check(server.reads >= reads + 2, "the resource to be read again");
  if (!resend) return;
  await send();
  await notice("review", 1);
  await box.getByRole("button", { name: "بررسی کردم" }).press("Enter");
  await box.waitFor({ state: "detached" });
  check(server.sent === 1 && (await reason.inputValue()) === TYPED, "nothing sent by the confirmation itself");
  await send();
  await page.waitForFunction(() => !document.querySelector("textarea")?.value);
  check(server.sent === 2, "exactly one new command after the confirmation");
};

/** No answer, or an answer that also covers a timeout: never called "not executed". */
const unknownOutcome = (form, answer) => async (page) => {
  const { server, send, notice } = await commandForm(page, form, answer);
  await send();
  const box = await notice("unknown", 1);
  check(!/تغییری (انجام|اعمال) نشد/.test(await page.locator("main").innerText()), "no claim that nothing was changed");
  await send();
  await notice("unknown", 1);
  const reads = server.reads;
  await box.getByRole("button", { name: "خواندن وضعیت تازه" }).click();
  await notice("review", 1);
  check(server.reads > reads, "the state to be read before a new command");
};

/** The session ran out while the operator was away; coming back to the page finds it, before any command. */
const awayTooLong = async (page, form) => {
  const tools = await commandForm(page, form, (_s, json) => json(200, {}));
  const account = await page.evaluate(async () => (await (await fetch("/api/auth/me")).json()).username);
  tools.server.signedIn = false;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await tools.notice("signed_out", 0);
  check(!(await page.locator("body").innerText()).includes(account), "no signed-in account on an ended session");
  await tools.send();
  await tools.notice("signed_out", 0);
  return tools;
};
const idleHeld = (form) => async (page) => { await awayTooLong(page, form); };
const idleResumed = (form) => async (page) => {
  const { server, send, notice, reason } = await awayTooLong(page, form);
  const reads = server.reads;
  await signInAgain(page, server);
  const box = await notice("review", 0);
  check(server.reads > reads, "the state to be read again");
  await box.getByRole("button", { name: "بررسی کردم" }).press("Enter");
  await box.waitFor({ state: "detached" });
  check(server.sent === 0 && (await reason.inputValue()) === TYPED, "nothing sent by the confirmation itself");
  await send();
  await page.waitForFunction(() => !document.querySelector("textarea")?.value);
  check(server.sent === 1, "exactly one command after the confirmation");
};
/** The right was withdrawn while the operator was away: the text goes with it. */
const idleLostRight = async (page) => {
  const { server, reason } = await awayTooLong(page, MARKET_FORM);
  server.denied = true;
  await signInAgain(page, server);
  await reason.waitFor({ state: "detached" });
  check(server.sent === 0, "no command");
};
/** Nothing typed: an ended session still goes to sign-in at once. */
const idleWithoutText = async (page) => {
  const { server, reason } = await commandForm(page, MARKET_FORM, (_s, json) => json(200, {}));
  await reason.fill("");
  server.signedIn = false;
  await page.context().clearCookies();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForURL(/\/login$/);
};
/** Signing out in one tab drops the text of the other open tabs. */
const signedOutElsewhere = async (page) => {
  const { server } = await commandForm(page, MARKET_FORM, (_s, json) => json(200, {}));
  const other = await page.context().newPage();
  await other.route("**/api/auth/*", async (r) => {
    const { pathname } = new URL(r.request().url());
    if (pathname === "/api/auth/logout") {
      server.signedIn = false;
      await page.context().clearCookies();
      return r.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    }
    if (!server.signedIn) return r.fulfill({ status: 401, contentType: "application/json", body: '{"code":"UNAUTHORIZED"}' });
    return r.fallback();
  });
  await other.goto(`${BASE}/`, { waitUntil: "networkidle" });
  await other.getByRole("button", { name: "خروج", exact: true }).click();
  await page.waitForURL(/\/login$/);
  await other.close();
  server.signedIn = true;
  await admin(MARKET_FORM.route)(page);
  check((await page.getByLabel(/^دلیل/).inputValue()) === "" && server.sent === 0, "no text after a sign-out in another tab");
};

/** The right was withdrawn: its own message, no hold, and the text goes with the right. */
const denied = async (page) => {
  const { server, send, reason } = await commandForm(page, MARKET_FORM, (s, json) => { s.denied = true; return json(403, { code: "FORBIDDEN" }); });
  await send();
  await page.getByRole("alert").getByText("مجوز این عملیات برای حساب شما ثبت نشده است.").waitFor();
  await reason.waitFor({ state: "detached" });
  check((await page.locator("[data-command-hold]").count()) === 0 && server.sent === 1, "a denial not to be treated as a lost session");
};

/** The target service answers 401 while the Admin session is fine. */
const serviceRefusal = async (page) => {
  const { send, reason } = await commandForm(page, MARKET_FORM, (_s, json) => json(401, { code: "COMMAND_CLIENT_REJECTED" }));
  await send();
  await page.getByRole("alert").getByText("سرویس مقصد این درخواست را نپذیرفت و درخواست ثبت نشد. نشست شما همچنان معتبر است.").waitFor();
  check((await reason.inputValue()) === TYPED && (await page.locator("[data-command-hold]").count()) === 0, "the page to stay usable");
};

/** Another account signs in: the first operator's text must not be shown to it. */
const switchedAccount = async (page) => {
  const { server, send, notice } = await commandForm(page, MARKET_FORM, endSession);
  await send();
  await notice("signed_out", 1);
  await page.evaluate(() => { window.firstOperatorPage = true; });
  server.username = "another.synthetic";
  const left = page.waitForURL((url) => url.pathname === "/");
  await signInAgain(page, server);
  await left;
  check(!(await page.evaluate(() => window.firstOperatorPage)), "a full load that drops the first operator's memory");
  await admin(MARKET_FORM.route)(page);
  check((await page.getByLabel(/^دلیل/).inputValue()) === "" && server.sent === 1, "an empty form for the other account");
};

/** Explicit sign-out from a held page drops the text and the hold. */
const signedOut = async (page) => {
  const { server, send, notice } = await commandForm(page, MARKET_FORM, (_s, _json, r) => r.abort());
  await send();
  await notice("unknown", 1);
  await page.getByRole("button", { name: "خروج", exact: true }).click();
  await page.waitForURL(/\/login$/);
  server.signedIn = true;
  await admin(MARKET_FORM.route)(page);
  check((await page.getByLabel(/^دلیل/).inputValue()) === "" && (await page.locator("[data-command-hold]").count()) === 0, "no text and no hold after sign-out");
};

/**
 * The low-emphasis button beside a decision (UX-19) must be readable in every state. The disabled
 * state is exempt from the WCAG ratio; it only has to differ from its background.
 */
const cancelButton = async (page) => {
  let release;
  const waiting = new Promise((resolve) => { release = resolve; });
  const { send } = await commandForm(page, KYC_FORM, async (_s, json) => { await waiting; return json(200, {}); });
  await page.getByRole("button", { name: KYC_FORM.send[0], exact: true }).click();
  const cancel = page.getByRole("button", { name: "انصراف", exact: true });
  const readable = async (state, least = 4.5) => {
    const ratio = await cancel.evaluate((el) => window.textContrast(el));
    check(ratio >= least, `a readable cancel button (${state}), got ${ratio?.toFixed(2)}`);
  };
  await page.mouse.move(0, 0);
  await readable("default");
  await cancel.hover();
  await readable("hover");
  await page.mouse.down();
  await readable("active");
  await page.mouse.move(0, 0);
  await page.mouse.up();
  await page.getByRole("button", { name: KYC_FORM.send[1], exact: true }).focus();
  await page.keyboard.press("Tab");
  check(await cancel.evaluate((el) => el === document.activeElement && getComputedStyle(el).outlineStyle !== "none"), "a visible keyboard focus on the cancel button");
  await readable("focus");
  await page.getByRole("button", { name: KYC_FORM.send[1], exact: true }).click();
  await page.waitForFunction(() => [...document.querySelectorAll("button:disabled")].some((el) => el.innerText.trim() === "انصراف"));
  await readable("disabled", 1.5);
  release();
  await cancel.waitFor({ state: "detached" });
  await page.getByLabel(/^دلیل/).fill(TYPED);
  await page.getByRole("button", { name: KYC_FORM.send[0], exact: true }).click();
  await cancel.waitFor();
};

const COMPETITION = "/marketplace/competitions/00000000-0000-4000-8000-000000000504";
const competitionTab = (name) => async (page) => {
  await admin(COMPETITION)(page);
  await page.getByRole("tab", { name }).click();
};
const invoices = async (page) => {
  await competitionTab(/^صورت‌حساب‌ها/)(page);
  const shown = await page.getByRole("table").innerText();
  for (const term of ["صادرشده", "بدهی ثبت‌شده", "تسویه‌شده", "ابطال‌شده"]) check(shown.includes(term), `the canonical term ${term}`);
};

/** A blank registration step: every message under its field, and the focus on the first one. */
const blankRegistration = (lang, choices, first) => async (page) => {
  await open(lang === "en" ? "/en/auth/register" : "/auth/register")(page);
  for (const choice of choices) {
    const group = page.locator('[role="group"][aria-labelledby="reg-question"]');
    check((await group.locator("#reg-question").innerText()).trim() !== "", "a question above the choices");
    await group.getByRole("button").nth(choice).click();
  }
  await page.locator('button[type="submit"]').click();
  await page.waitForFunction((id) => document.activeElement?.id === id, first);
  const invalid = await page.locator('form [aria-invalid="true"]').count();
  check(invalid >= 3, `messages for the empty fields, got ${invalid}`);
};

// ---- Main forms after the session ended. Every answer is SIMULATED; no identity service runs. ----
const OPPORTUNITY = "00000000-0000-4000-8000-0000000007c1";
const DRAFT_TITLE = "Sample title that must not be lost";
const words = {
  fa: { signIn: "ورود در برگهٔ تازه", resume: "وارد شدم، ادامه", confirm: "بررسی کردم", offer: "ثبت پیشنهاد" },
  en: { signIn: "Sign in in a new tab", resume: "I have signed in, continue", confirm: "I have checked it", offer: "Submit offer" },
};
const simulatedCompetition = () => ({
  opportunityId: OPPORTUNITY, title: "Synthetic competition", priceUnit: "USD/t", quantityUnit: "t", mode: "auction", divisible: true,
  transactionCurrency: "USD", basePrice: "100", priceStep: "1", maxPriceStep: null, quantityCap: "500", minimumQuantity: "10", quantityStep: "10",
  priceWeight: "70", quantityWeight: "30", minAllocationQuantity: null, minTotalAllocation: null, maxWinnerCount: null, fullCompletionRequired: false,
  startTime: new Date(Date.now() - 3_600_000).toISOString(), endTime: new Date(Date.now() + 86_400_000).toISOString(), withdrawalDeadline: null,
  ruleVersion: "1", status: "open", outcomeReason: null, activeOfferCount: 0, viewerIsOrganizer: false, viewerCanParticipate: true,
  complianceRequired: false, viewerComplianceComplete: null, serverTime: new Date().toISOString(),
});
const simulatedAccount = (id) => ({
  userAccountId: id, email: `${id}@example.test`, accountCategory: "non_iranian_individual", registrationLifecycle: "active_restricted",
  emailVerified: true, passwordSet: true, limitedDashboard: true, verificationRequired: true, participationBlocked: true,
  mobile: { recorded: false, e164Masked: null, ownershipMatchStatus: "not_checked", accessVerified: false, manuallyVerified: false, smsDeliverySupported: null, usableForRecovery: false },
  verificationCases: [], visualKyc: "not_submitted", passportRecorded: false, nextSteps: [],
  providers: { shahkar: true, smsOtp: true, visualKyc: true, corporateKyb: true }, companyIdentifiersRecorded: false,
});

async function mainForm(page, lang, route) {
  const server = { signedIn: true, account: "account-one", failReads: false, commands: [] };
  await page.route("**/api/v1/**", async (r) => {
    const { pathname } = new URL(r.request().url());
    const json = (status, body) => r.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (pathname === "/api/v1/auth/logout") { server.signedIn = false; return json(200, {}); }
    if (!server.signedIn) return json(401, { code: "UNAUTHORIZED" });
    if (pathname === "/api/v1/auth/session/me") return json(200, simulatedAccount(server.account));
    if (pathname === "/api/v1/auth/session") return json(200, { userAccountId: server.account, registrationLifecycle: "active_restricted", email: `${server.account}@example.test`, csrfToken: "synthetic", absoluteExpiresAt: new Date(Date.now() + 3_600_000).toISOString() });
    if (r.request().method() !== "GET") {
      server.commands.push(r.request().postDataJSON());
      return json(200, { status: "accepted", versionNo: 1, registrationNumber: "SYN-1", submissionTime: new Date().toISOString(), rank: 1 });
    }
    if (server.failReads) return json(503, { code: "UNAVAILABLE" });
    if (pathname === "/api/v1/opportunities/catalog") return json(200, { categories: [], products: [], units: [], packaging: [], deliveryBases: [] });
    if (pathname.endsWith("/ranking")) return json(200, { opportunityId: OPPORTUNITY, version: "1", serverTime: new Date().toISOString(), entries: [] });
    if (pathname.endsWith("/my-offer")) return json(200, { offer: null, automaticBidding: null, versions: [], rejections: [] });
    if (pathname === `/api/v1/competitions/${OPPORTUNITY}`) return json(200, simulatedCompetition());
    return json(503, { code: "UNAVAILABLE" });
  });
  await page.goto(`${BASE}${lang === "en" ? "/en" : ""}${route}`, { waitUntil: "load" });
  // The account is read after hydration, so typing before this would not reach the form.
  await page.waitForFunction(() => document.body.textContent.includes("account-one@example.test"));
  const { signIn, resume, confirm } = words[lang];
  const hold = (phase) => page.locator(`[data-session-hold="${phase}"]`);
  /** `online` makes the page read its session at once, as a return to the tab does after 15 seconds. */
  const readSession = () => page.evaluate(() => window.dispatchEvent(new Event("online")));
  const held = async (phase, field, value) => {
    await hold(phase).waitFor();
    await page.waitForFunction((p) => document.activeElement?.getAttribute("data-session-hold") === p, phase);
    check((await field.inputValue()) === value, "the typed text to be kept");
    const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie, location.href, history.state]));
    check(!stored.includes(value) && !stored.includes(encodeURIComponent(value)), "no typed text outside component memory");
    check((await page.evaluate(async () => (await indexedDB.databases()).length)) === 0, "no IndexedDB database");
  };
  return { server, signIn, resume, confirm, hold, readSession, held };
}

const typedDraft = async (page, lang) => {
  const form = await mainForm(page, lang, "/opportunities/new");
  const title = page.locator("#f-title");
  await title.fill(DRAFT_TITLE);
  return { ...form, title };
};
/** Expiry found by a read: the draft form stays, says so, and offers sign-in in a new tab. */
const draftHeld = (lang) => async (page) => {
  const f = await typedDraft(page, lang);
  f.server.signedIn = false;
  await f.readSession();
  await f.held("ended", f.title, DRAFT_TITLE);
  check((await page.getByRole("link", { name: f.signIn }).getAttribute("target")) === "_blank", "sign-in in a new tab");
  await page.getByRole("button", { name: f.resume }).click();
  await page.locator('[data-session-hold="ended"] [role="alert"] p').nth(2).waitFor(); // still not signed in
  check(f.server.commands.length === 0, "no command");
};
const draftResumed = (lang) => async (page) => {
  const f = await typedDraft(page, lang);
  f.server.signedIn = false;
  await f.readSession();
  await f.held("ended", f.title, DRAFT_TITLE);
  Object.assign(f.server, { signedIn: true, failReads: true });
  await page.getByRole("button", { name: f.resume }).click();
  await page.locator('[data-session-hold="ended"] [role="alert"] p').nth(2).waitFor(); // signed in, state not read
  f.server.failReads = false;
  await page.getByRole("button", { name: f.resume }).click();
  await f.held("review", f.title, DRAFT_TITLE);
  await page.getByRole("button", { name: f.confirm }).click();
  await f.hold("review").waitFor({ state: "detached" });
  check((await f.title.inputValue()) === DRAFT_TITLE, "the typed text to be kept");
  check(f.server.commands.length === 0, "nothing sent without the user");
};
/** Another account signed in: the form starts again empty. */
const draftOtherAccount = async (page) => {
  const f = await typedDraft(page, "fa");
  f.server.signedIn = false;
  await f.readSession();
  await f.held("ended", f.title, DRAFT_TITLE);
  Object.assign(f.server, { signedIn: true, account: "account-two" });
  await page.getByRole("button", { name: f.resume }).click();
  await f.hold("ended").waitFor({ state: "detached" });
  check((await f.title.inputValue()) === "", "no text of the other account");
};
/** An explicit sign-out in another tab removes the text at once and asks nothing. */
const draftSignedOutElsewhere = async (page) => {
  const f = await typedDraft(page, "fa");
  f.server.signedIn = false;
  const other = await page.context().newPage();
  await other.route("**/api/**", (r) => r.abort());
  await other.goto(`${BASE}/auth/support`);
  await other.evaluate(() => { const c = new BroadcastChannel("hamsu-main-sign-out"); c.postMessage(null); });
  await page.waitForURL(/\/auth\/login\?logged_out=1/);
  await other.close();
};
/** An offer refused by an ended session: sent once only, by the user, after the review. */
const offerHeld = (lang, finish) => async (page) => {
  const f = await mainForm(page, lang, `/market/${OPPORTUNITY}/compete`);
  const price = page.locator("#offer-price");
  await price.fill("123");
  await page.locator("#offer-quantity").fill("100");
  await page.locator("#offer-rules").check();
  f.server.signedIn = false;
  const send = page.getByRole("button", { name: words[lang].offer, exact: true });
  await send.click();
  await f.held("ended", price, "123");
  f.server.signedIn = true; // signed in again in another tab; the page has not been reviewed
  await send.click();
  await page.waitForTimeout(300);
  check(f.server.commands.length === 0, "no offer from a held page");
  if (!finish) return;
  await page.getByRole("button", { name: f.resume }).click();
  await f.held("review", price, "123");
  check(f.server.commands.length === 0, "no automatic replay");
  await page.getByRole("button", { name: f.confirm }).click();
  await send.click();
  await page.waitForFunction(() => document.querySelector("#offer-price")?.value === "");
  check(f.server.commands.length === 1 && f.server.commands[0].unitPrice === "123", "one offer, sent by the user");
};
/** Identity data is never kept: the verification page goes to sign-in. */
const identityNotKept = async (page) => {
  const f = await mainForm(page, "fa", "/verification");
  await page.locator("#passport-number").fill("SYNTHETIC1");
  f.server.signedIn = false;
  await f.readSession();
  await page.waitForURL(/\/auth\/login\?expired=1/);
};

const both = (name, make) => ["fa", "en"].map((lang) => [`${name}-${lang}`, make(lang)]);
const SURFACES = {
  "main-public": () => [
    ["home", "/"], ["register", "/auth/register"], ["recover-password", "/auth/recover/password"],
    ["recover-username", "/auth/recover/username"], ["access-support", "/auth/support"],
  ].flatMap(([name, route]) => both(name, (lang) => open(lang === "en" ? `/en${route === "/" ? "" : route}` : route))),
  "main-forms": () => [
    ...both("register-individual-blank", (lang) => blankRegistration(lang, [0, 0], "reg-first-name")),
    ...both("register-company-blank", (lang) => blankRegistration(lang, [1], "reg-legal-name")),
    ...both("draft-held", draftHeld),
    ...both("offer-held", (lang) => offerHeld(lang, false)),
    ...[
      ["draft-resumed-fa", draftResumed("fa")], ["draft-resumed-en", draftResumed("en")], ["draft-other-account", draftOtherAccount],
      ["draft-signed-out-elsewhere", draftSignedOutElsewhere], ["offer-resumed-fa", offerHeld("fa", true)],
      ["offer-resumed-en", offerHeld("en", true)], ["identity-not-kept", identityNotKept],
    ].map(([name, go]) => [name, go, DEEP_WIDTHS]),
  ],
  "main-review": () => [
    ...both("dashboard", dashboard),
    ...["loading", "empty", "partial"].map((data) => [`dashboard-${data}-fa`, review("", "fa", data)]),
    ...[["market", "#M02"], ["my-opportunities", "#M03"], ["my-offers", "#M04"], ["verification", "/verification"]]
      .flatMap(([name, target]) => both(name, (lang) => review(target, lang))),
    ...both("finance", finance),
    ["market-empty-fa", review("#M02", "fa", "empty")],
  ],
  "admin-review": () => [
    ["login", open("/login")],
    ["dashboard", admin("/")], ["parties", admin("/identity/parties")], ["kyc-queues", admin("/identity/kyc/queues")],
    ["kyc-case", admin("/identity/kyc/cases/00000000-0000-4000-8000-000000000301")],
    ["market-opportunities", admin("/marketplace/opportunities?state=all")],
    ["market-opportunities-empty", admin("/marketplace/opportunities?state=Cancelled")],
    ["market-opportunities-filtered", filteredOpportunities],
    ["competition-ranking", competitionTab(/^رتبه‌بندی/)], ["competition-invoices", invoices],
    ["kyc-cancel-button", cancelButton],
    ["command-refused-market", refused(MARKET_FORM)], ["command-refused-kyc", refused(KYC_FORM)],
    ["command-review-market", resumed(MARKET_FORM, false), DEEP_WIDTHS], ["command-review-kyc", resumed(KYC_FORM, false), DEEP_WIDTHS],
    ["command-resent-market", resumed(MARKET_FORM, true), DEEP_WIDTHS], ["command-resent-kyc", resumed(KYC_FORM, true), DEEP_WIDTHS],
    ["command-unknown-market", unknownOutcome(MARKET_FORM, (_s, _json, r) => r.abort()), DEEP_WIDTHS],
    ["command-unknown-kyc", unknownOutcome(KYC_FORM, (_s, json) => json(503, { code: "KYC_COMMAND_UNAVAILABLE" })), DEEP_WIDTHS],
    ["command-denied", denied, DEEP_WIDTHS], ["command-service-refusal", serviceRefusal, DEEP_WIDTHS],
    ["idle-held-market", idleHeld(MARKET_FORM)], ["idle-held-kyc", idleHeld(KYC_FORM), DEEP_WIDTHS],
    ["idle-resumed-market", idleResumed(MARKET_FORM), DEEP_WIDTHS], ["idle-resumed-kyc", idleResumed(KYC_FORM), DEEP_WIDTHS],
    ["idle-lost-right", idleLostRight, DEEP_WIDTHS], ["idle-without-text", idleWithoutText, DEEP_WIDTHS],
    ["signed-out-elsewhere", signedOutElsewhere, DEEP_WIDTHS],
    ["command-switched-account", switchedAccount, DEEP_WIDTHS], ["command-signed-out", signedOut, DEEP_WIDTHS],
    ["permissions", admin("/security/permissions")], ["smtp", admin("/communications/providers/smtp")],
    ["email-delivery", admin("/communications/registration-email-delivery")],
    ["finnotech", admin("/system/external-services/finnotech")], ["support-tickets", admin("/support/tickets")],
  ],
};
if (!SURFACES[SURFACE]) throw new Error(`unknown SURFACE ${SURFACE}`);

/**
 * Contrast of an element's text against the colours painted behind it, or null when a background
 * image or an unknown colour format makes the arithmetic unreliable. Runs in the browser.
 */
function textContrast(el) {
  const rgba = (value) => {
    const parts = /^rgba?\(/.test(value) ? value.match(/[\d.]+/g).map(Number) : null;
    return parts && [parts[0], parts[1], parts[2], parts[3] ?? 1];
  };
  const over = (top, back, alpha) => back.map((c, i) => top[i] * alpha + c * (1 - alpha));
  const light = (color) => {
    const [r, g, b] = color.map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const chain = [];
  for (let node = el; node; node = node.parentElement) chain.unshift(getComputedStyle(node));
  let back = [255, 255, 255];
  let faded = null; // what lies behind the outermost translucent element, and its opacity
  for (const style of chain) {
    const color = rgba(style.backgroundColor);
    if (!color || style.backgroundImage !== "none") return null;
    if (!faded && Number(style.opacity) < 1) faded = { back, opacity: Number(style.opacity) };
    back = over(color, back, color[3]);
  }
  const color = rgba(chain.at(-1).color);
  if (!color) return null;
  let text = over(color, back, color[3]);
  if (faded) [text, back] = [text, back].map((c) => over(c, faded.back, faded.opacity));
  const [a, b] = [light(text), light(back)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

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
  // axe reports text in exactly the colour of its background as "incomplete", not as a violation.
  const lowContrast = [];
  for (const el of document.querySelectorAll("button, button *, a[href], a[href] *")) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!own || !visible(el) || el.closest(".visually-hidden, :disabled")) continue;
    const ratio = window.textContrast(el);
    if (ratio !== null && ratio < 4.5) lowContrast.push({ name: name(el), ratio: Number(ratio.toFixed(2)) });
  }
  const tiny = new Set();
  for (const el of document.querySelectorAll("body *")) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (own && visible(el) && parseFloat(getComputedStyle(el).fontSize) < 12) tiny.add(`${getComputedStyle(el).fontSize} ${name(el)}`);
  }
  return {
    overflow: Math.max(0, root.scrollWidth - root.clientWidth),
    smallTargets: small,
    lowContrast,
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
const queue = SURFACES[SURFACE]().flatMap(([name, go, only]) => WIDTHS.filter((width) => !only || only.has(width)).map((width) => ({ name, go, width })));
const total = queue.length;
const results = [];

async function capture({ name, go, width }) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: "reduce", locale: "fa-IR" });
  await context.addInitScript(`window.textContrast = ${textContrast}`);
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
      const axe = await page.evaluate(async () => {
        const run = await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] });
        const brief = (v) => ({ id: v.id, impact: v.impact, count: v.nodes.length, sample: v.nodes[0].target.join(" "), why: v.nodes[0].failureSummary.slice(0, 240) });
        const unsure = run.incomplete.filter((v) => v.id === "color-contrast").flatMap((v) => v.nodes)
          .map((n) => ({ target: n.target.join(" "), reason: n.any[0]?.data?.messageKey ?? null }));
        return { violations: run.violations.map(brief), unsure };
      });
      result.axe = axe.violations;
      result.axeContrastUnsure = axe.unsure;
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
const lines = [`### UX audit: ${SURFACE}`, "", `Revision \`${process.env.TESTED_SHA || "unknown"}\`, ${total - failed.length}/${total} captured. Synthetic or backend-less build, not the deployed environment.`, "", "| Page | Width | Overflow px | Targets under 44px | Text under 12px | Wordmarks | axe | Button or link contrast under 4.5 | No focus indicator | Page or CSP errors |", "|---|---|---|---|---|---|---|---|---|---|"];
for (const r of results) {
  if (!r.captured) { lines.push(`| ${r.page} | ${r.width} | NOT CAPTURED: ${r.error} | | | | | | | |`); continue; }
  const phone = r.width <= 768; // the 44px target is required on touch layouts
  const axe = r.axe ? r.axe.map((v) => `${v.id} (${v.count})`).join(", ") || "none" : "";
  if (r.overflow || (phone && r.smallTargets.length) || r.textBelow12px.length || r.wordmarks > 1 || r.axe?.length || r.lowContrast.length || r.focusWithoutIndicator?.length || r.pageErrors.length || r.cspViolations.length)
    lines.push(`| ${r.page} | ${r.width} | ${r.overflow} | ${phone ? r.smallTargets.length : ""} | ${r.textBelow12px.length} | ${r.wordmarks} | ${axe} | ${r.lowContrast.map((c) => `${c.name} (${c.ratio})`).join(", ")} | ${r.focusWithoutIndicator?.length ?? ""} | ${r.pageErrors.length + r.cspViolations.length || ""} |`);
}
writeFileSync(`${OUT}/results.json`, JSON.stringify({ surface: SURFACE, commit: process.env.TESTED_SHA || null, classification: SURFACE === "main-public" ? "MOCK (production build, no backend)" : SURFACE === "main-forms" ? "SIMULATED (production code, simulated answers)" : "SIMULATED (synthetic review build)", results }, null, 2));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join("\n")}\n`);
console.log(lines.join("\n"));
process.exit(failed.length ? 1 : 0);
