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
import { confidential, confidentialIn } from "./ux-evidence-check.mjs";

const require = createRequire(path.resolve("frontend/package.json"));
const { chromium } = require("playwright");
const AXE = require.resolve("axe-core/axe.min.js");

const SURFACE = process.env.SURFACE;
const BASE = process.env.BASE_URL;
const OUT = process.env.OUT_DIR || "ux-audit-evidence";
const WIDTHS = [320, 390, 768, 1024, 1280, 1440, 1920];
/** Longest page on a desktop, a little over two screens. A longer one is divided into tabs (design-system.md §11.11). Marketing pages and the steps of registration are not. */
const LONGEST_PAGE = 2000;
const DEEP_WIDTHS = new Set([390, 1440]); // axe and keyboard checks: one phone and one desktop width
const WORKERS = 4;
// ONLY=<page>,<page> REPEAT=<n> runs these scenarios n times per width, without the measurements, to show that it is repeatable.
const ONLY = process.env.ONLY || null;
// SHARE=1of2 takes every second page, 2of2 the others; together they are all pages. Without it one run takes all.
const SHARE = process.env.SHARE || "1of1";
const REPEAT = Number(process.env.REPEAT || 1);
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

/** Every style change is painted: reduced motion still leaves a transition of one frame. */
const painted = (page) => page.evaluate(async () => {
  await new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); });
  await Promise.allSettled(document.getAnimations().filter((a) => a instanceof CSSTransition).map((a) => a.finished));
});

/** Counts in the navigation use the digits of the page language. */
const dashboard = (lang) => async (page) => {
  await review("", lang)(page);
  const badge = await page.locator('nav [class*="navBadge"]').first().textContent({ timeout: 5000 });
  check((lang === "fa" ? /^[۰-۹]+/ : /^[0-9]+/).test(badge.trim()), `a count in ${lang} digits, got ${badge}`);
};

/** One tab of the dashboard, with what is above it. */
const dashboardTab = (id) => (lang) => async (page) => {
  await review("", lang)(page);
  await page.locator(`#dashboard-tab-${id}`).click();
  await page.locator(`#dashboard-panel-${id}`).waitFor();
  check((await page.locator('[role="tabpanel"]:visible').count()) === 1, "one panel shown");
  // On a narrow screen the row goes on beyond the edge: some of the words or the count of the tabs beside the open one must show.
  const beside = await page.locator(`#dashboard-tab-${id}`).evaluate((tab) => {
    const row = tab.parentElement.getBoundingClientRect();
    return [tab.previousElementSibling, tab.nextElementSibling].filter(Boolean).map((el) => {
      const parts = [...el.children].filter((part) => !part.classList.contains("visually-hidden")).map((part) => part.getBoundingClientRect());
      const left = Math.min(...parts.map((part) => part.left));
      const right = Math.max(...parts.map((part) => part.right));
      return Math.round(Math.min(right, row.right) - Math.max(left, row.left));
    });
  });
  check(beside.every((px) => px >= 16), `the tabs beside the open one in sight, got ${beside} px`);
};

/** Invoice numbers read left to right in both languages, also beyond six digits. */
const INVOICES = [["INV-1405-000001", "INV-1405-000002"], ["INV-1405-000003"], ["INV-1405-1000000", "INV-1404-000417"]];
/** The painted place of every character, wherever the layout puts the number: a cell, a card title or a fact. */
const paintedLtr = async (page, number, oneLine = true) => {
  const seen = await page.evaluate(([text, whole]) => {
    const found = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const start = node.data.indexOf(text);
      const el = node.parentElement;
      if (start < 0 || !el.checkVisibility() || el.closest(".visually-hidden") || !el.getClientRects().length) continue;
      el.scrollIntoView({ block: "center" });
      const boxes = [...text].map((_, i) => {
        const range = document.createRange();
        range.setStart(node, start + i);
        range.setEnd(node, start + i + 1);
        return range.getBoundingClientRect();
      });
      const shown = (b) => {
        const hit = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2);
        return b.left >= 0 && b.right <= innerWidth && Boolean(hit) && (el.contains(hit) || hit.contains(el));
      };
      const ordered = boxes.every((b, i) => i === 0 || (Math.abs(b.top - boxes[i - 1].top) < 2 ? b.left >= boxes[i - 1].right - 1 : !whole && b.top > boxes[i - 1].top && b.left < boxes[i - 1].left));
      found.push({ ordered, shown: boxes.every(shown), size: parseFloat(getComputedStyle(el).fontSize) });
    }
    scrollTo(0, 0);
    return found;
  }, [number, oneLine]);
  check(seen.length > 0, `${number} on the page`);
  check(seen.every((s) => s.ordered), `${number} painted from left to right${oneLine ? " on one line" : ""}`);
  check(seen.every((s) => s.shown), `${number} complete and not covered or cut`);
  check(seen.every((s) => s.size >= 12), `${number} at 12px or more`);
};
const finance = (lang) => async (page) => {
  await review("#M07", lang)(page);
  for (const tab of [1, 2, 0]) {
    await page.getByRole("tab").nth(tab).click();
    const selected = await page.getByRole("tab").evaluateAll((els) => els.map((el) => el.getAttribute("aria-selected")));
    check(selected.every((s, i) => s === String(i === tab)), `only tab ${tab} selected, got ${selected}`);
    for (const number of INVOICES[tab]) await paintedLtr(page, number);
  }
};
/** The detail view of the longest number, and of an invoice from before numbering. */
const financeDetail = (lang, name, number, label) => async (page) => {
  await review("#M07", lang)(page);
  await page.getByRole("tab").nth(2).click();
  await page.getByRole("button", { name }).locator("visible=true").first().click();
  await page.locator("dt").getByText(label, { exact: true }).waitFor();
  await paintedLtr(page, number, number.startsWith("INV-")); // a 36-character identifier may take two lines
};

const admin = (route) => async (page) => {
  await page.goto(`${BASE}/api/auth/review-enter`, { waitUntil: "networkidle" });
  await page.goto(BASE + route, { waitUntil: "networkidle" });
  await page.locator('p[role="note"]').evaluateAll((els) => els.forEach((el) => { el.style.display = "none"; }));
};

/** Every secret field of a page: hidden at first, shown and hidden by its named button with the keyboard. The last one stays shown. */
const revealSecrets = async (page, count) => {
  const fields = page.locator("main input[type=password], form input[type=password]");
  await fields.first().waitFor();
  const ids = await fields.evaluateAll((els) => els.map((el) => el.id));
  check(ids.length === count, `${count} hidden fields, got ${ids.length}`);
  for (const id of ids) {
    const field = page.locator(`#${id}`);
    const button = page.locator(`button[aria-controls="${id}"]`);
    await field.fill("synthetic-secret");
    await field.press("Tab");
    check(await button.evaluate((el) => el === document.activeElement), "the show button right after its field");
    check((await button.innerText()).trim() === "نمایش" && await button.evaluate((el) => Boolean(document.getElementById(el.getAttribute("aria-describedby"))?.textContent.trim())), "a named button that says which field");
    await button.press("Enter");
    check((await field.getAttribute("type")) === "text" && (await button.innerText()).trim() === "پنهان کردن", "the text shown");
    await button.press(" ");
    check((await field.getAttribute("type")) === "password" && (await field.inputValue()) === "synthetic-secret", "the text hidden again and kept");
  }
  const last = ids.at(-1);
  await page.locator(`button[aria-controls="${last}"]`).click();
  return page.locator(`#${last}`);
};
/** A sent form hides the password before the answer is there, and a refused one leaves it hidden. */
const loginSecret = async (page) => {
  await page.route("**/api/auth/login", (r) => r.fulfill({ status: 401, json: { code: "INVALID_CREDENTIALS" } }));
  await open("/login")(page);
  await page.getByLabel("نام کاربری").fill("reviewer.synthetic");
  const field = await revealSecrets(page, 1);
  check((await field.getAttribute("type")) === "text", "the password shown");
  await field.press("Enter");
  await page.getByText("نام کاربری یا رمز عبور نادرست است.").waitFor();
  check((await field.getAttribute("type")) === "password", "the password hidden after the form was sent");
  await page.locator("form button[aria-controls]").click();
};
const setupSecrets = async (page) => {
  await page.context().addCookies([{ name: "hamsu_admin_session", value: "synthetic-setup_password", url: BASE }]);
  await open("/setup/password")(page);
  await revealSecrets(page, 3);
};
const smtpSecret = async (page) => {
  await admin("/communications/providers/smtp")(page);
  check((await page.locator("#smtp-password").inputValue()) === "", "a stored password never in the field");
  await revealSecrets(page, 1);
};

/** The menu is longer than a low window: the entry of the open page is in view without scrolling by hand. */
const menuCurrent = async (page) => {
  await page.setViewportSize({ width: page.viewportSize().width, height: 600 });
  await admin("/system/configuration")(page);
  await page.locator("#admin-navigation nav [aria-current='page']").waitFor();
  const [scrolls, seen] = await page.locator("#admin-navigation nav").evaluate((nav) => {
    const area = nav.getBoundingClientRect();
    const entry = nav.querySelector("[aria-current='page']").getBoundingClientRect();
    return [nav.scrollHeight > nav.clientHeight, entry.top >= area.top - 1 && entry.bottom <= area.bottom + 1];
  });
  check(scrolls, "a menu that has to scroll");
  check(seen, "the entry of the open page in view");
};

/** A shown secret is hidden, and kept, when another tab is opened. */
const secretTab = async (page) => {
  await admin("/system/external-services/finnotech?tab=connection")(page);
  const field = page.locator("#finnotech-secret");
  await field.fill("synthetic-secret");
  await page.locator(`button[aria-controls="${await field.getAttribute("id")}"]`).click();
  check((await field.getAttribute("type")) === "text", "the secret shown");
  const own = page.getByRole("tab", { selected: true });
  const id = await own.getAttribute("id");
  await own.press("ArrowLeft");
  await page.locator(`#${id}[aria-selected="false"]`).waitFor();
  await page.locator(`#${id}`).click();
  await field.waitFor();
  check((await field.getAttribute("type")) === "password" && (await field.inputValue()) === "synthetic-secret", "the secret hidden and kept after a tab switch");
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
const STILL_UNKNOWN = "نتیجه‌ی درخواست قبلی همچنان مشخص نیست و ممکن است ثبت شده باشد. ";
const HELD_AGAIN = "این درخواست ارسال نشد. ابتدا پیام بالای صفحه را بررسی کنید.";
const check = (ok, what) => { if (!ok) throw new Error(`EXPECTED ${what}`); };
const MARKET_FORM = { route: "/marketplace/opportunities/00000000-0000-4000-8000-000000000503", resource: "/api/marketplace/opportunities/", send: ["لغو مدیریتی فرصت", "لغو شود"] };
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
      return json(200, { ok: true, identityProviderSignedOut: server.identityProviderSignedOut });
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
  const notice = async (phase, sent, { formShown = true, prefix = "" } = {}) => {
    const box = page.locator(`[data-command-hold="${phase}"]`);
    await box.waitFor();
    const text = (await box.locator('[role="alert"] p').innerText()).replace(/\s+/g, " ").trim();
    check(text.endsWith(prefix + NOTICE[phase]) && (prefix !== "" || !text.includes(STILL_UNKNOWN.trim())), `the ${phase} message, got: ${text}`);
    await page.waitForFunction((p) => document.activeElement?.getAttribute("data-command-hold") === p, phase);
    check(new URL(page.url()).pathname === form.route, `to stay on the page, got ${page.url()}`);
    if (formShown) check((await reason.inputValue()) === TYPED, "the typed text to be kept");
    else check((await reason.count()) === 0, "no form for a case that could not be read");
    check(server.sent === sent, `${sent} sent commands, got ${server.sent}`);
    const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie, location.href, history.state]));
    check(!stored.includes(TYPED) && !stored.includes(encodeURIComponent(TYPED)), "no typed text outside component memory");
    return box;
  };
  return { server, reason, send, notice };
}

const endSession = (server, json) => { server.signedIn = false; return json(401, { code: "UNAUTHORIZED" }); };

/** Without a session a held page shows the typed text, but no record it is about. */
const RECORDS = "main dl, main table, main details";
const recordsHidden = async (page) => {
  check((await page.locator(RECORDS).count()) === 0, "no records on an ended session");
};

/** The session ends with the next command, and every check of it after that says so. */
const endsWithCommand = async (page) => {
  let ended = false;
  await page.route("**/api/auth/me", (r) => (ended ? r.fulfill({ status: 401, json: { code: "UNAUTHORIZED" } }) : r.fallback()));
  return (r) => { ended = true; return r.fulfill({ status: 401, json: { code: "UNAUTHORIZED" } }); };
};
/** The page is held: the typed text stays, and no record it is about. */
const heldWithoutRecords = async (page, field) => {
  await page.locator('[data-command-hold="signed_out"]').waitFor();
  await recordsHidden(page);
  // A closed tab holds its own copy of the note: the one in sight counts.
  await page.locator("main").getByText("این اطلاعات پس از ورود دوباره نمایش داده می‌شود.").locator("visible=true").first().waitFor();
  check((await field.inputValue()) === TYPED, "the typed text to be kept");
};

/** Session ended: held page, sign-in path, and no command leaves while it is held. */
const refused = (form) => async (page) => {
  const { server, send, notice } = await commandForm(page, form, endSession);
  const account = await page.evaluate(async () => (await (await fetch("/api/auth/me")).json()).username);
  await send();
  const box = await notice("signed_out", 1);
  check(!(await page.locator("body").innerText()).includes(account), "no signed-in account on an ended session");
  await recordsHidden(page);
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

/**
 * Opens the market form again from a page that may still be loading. `networkidle` cannot be used
 * here: a prefetch of the page being left can be reported after the new page has committed. It then
 * never ends and is counted for the new page, which has long been ready (run 51684214943). The form
 * itself says when it is ready: it appears only after the account, its rights and the record are read.
 */
const reopenForm = async (page, server) => {
  const account = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/auth/me");
  const reads = server.reads;
  await page.goto(BASE + MARKET_FORM.route, { waitUntil: "load" });
  check((await account).ok(), "a signed-in account on the reopened page");
  const reason = page.getByLabel(/^دلیل/);
  await reason.waitFor();
  check(server.reads > reads, "the record to be read for the reopened page");
  await page.locator('p[role="note"]').evaluateAll((els) => els.forEach((el) => { el.style.display = "none"; }));
  return reason;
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

/**
 * No answer, or one that proves nothing: never called "not executed". The state is read at once; as
 * long as that fails nothing can be sent, and a case that cannot be read is not shown.
 */
const unknownOutcome = (form, answer) => async (page) => {
  const { server, reason, send, notice } = await commandForm(page, form, (s, json, r) => { s.failReads = true; return answer(s, json, r); });
  const formShown = form !== KYC_FORM;
  await send();
  await page.getByText("وضعیت تازه خوانده نشد. دوباره تلاش کنید.").waitFor();
  const box = await notice("unknown", 1, { formShown });
  check(!/تغییری (انجام|اعمال) نشد/.test(await page.locator("main").innerText()), "no claim that nothing was changed");
  if (formShown) {
    await send();
    await notice("unknown", 1);
  }
  server.failReads = false;
  const reads = server.reads;
  await box.getByRole("button", { name: "خواندن وضعیت تازه" }).click();
  const review = await notice("review", 1, { prefix: STILL_UNKNOWN });
  check(server.reads > reads, "the state to be read before a new command");
  await send();
  await notice("review", 1, { prefix: STILL_UNKNOWN });
  await review.getByRole("button", { name: "بررسی کردم" }).press("Enter");
  await review.waitFor({ state: "detached" });
  check(server.sent === 1 && (await reason.inputValue()) === TYPED, "nothing sent by the confirmation itself");
};
/** The drafts: on a phone every fact names itself, because the column titles are hidden there. */
const configurationDrafts = async (page) => {
  await admin("/system/configuration?tab=drafts")(page);
  await page.getByRole("button", { name: "انتشار موارد انتخاب‌شده" }).waitFor();
  if (page.viewportSize().width > 720) return;
  const row = page.locator("main tbody tr").first();
  for (const label of ["تغییر", "نویسنده"]) check(await row.getByText(`${label}:`).isVisible(), `the fact names itself: ${label}`);
};
const configurationTab = (tab, ready) => async (page) => {
  await admin(`/system/configuration?tab=${tab}`)(page);
  await page.getByText(ready).first().waitFor();
};
/** The scan page before a scanner exists: no warning of a fault, and no number that reads as a result. */
const scannerAbsent = async (page) => {
  await page.route("**/api/system/malware-scanner", (route) => route.fulfill({ json: {
    checkedAt: at(0), accepting: false, oldestWaitingAt: null,
    scanner: { condition: "not_configured", engine: null, signatureVersion: null, signaturesAt: null, maxSignatureAgeHours: null },
    files: { pending: 0, failed: 0, clean: 0, infected: 0 },
  } }));
  await admin("/system/malware-scanner")(page);
  await page.getByText("راه‌اندازی نشده است").waitFor();
  check((await page.locator("main").innerText()).includes("بسته است"), "no file accepted without a scanner");
};
/** A failed reading keeps the last one and says that it is the last one. */
const scannerUnread = async (page) => {
  await admin("/system/malware-scanner")(page);
  await page.getByText("1.5.5").waitFor();
  await page.route("**/api/system/malware-scanner", (route) => route.fulfill({ status: 503, json: { code: "SCAN_STATUS_UNAVAILABLE" } }));
  await page.getByRole("button", { name: "خواندن دوباره" }).click();
  await page.getByText("از خواندن قبلی است").waitFor();
  check(await page.getByText("1.5.5").isVisible(), "the last reading kept");
};
/** The reason for a refusal is asked for right below its draft; nothing is sent without one. */
const configurationRefusal = async (page) => {
  await configurationDrafts(page);
  const sent = [];
  await page.route("**/api/config/drafts/*/reject", (r) => { sent.push(r.request().url()); return r.fulfill({ json: {} }); });
  await page.getByRole("button", { name: "رد", exact: true }).click();
  await page.waitForFunction(() => document.activeElement?.matches("main form textarea"));
  await page.getByRole("button", { name: "ثبت رد", exact: true }).click();
  await page.locator("main form textarea[aria-invalid='true']").waitFor();
  check(sent.length === 0, "no refusal without a reason");
};
/**
 * Who may decide on an own draft (D-193, D-199): the Super Admin before and after the approval, and another administrator,
 * who can neither approve an own draft nor publish what its author approved.
 */
const configurationApproval = (stop) => async (page) => {
  const superAdmin = stop !== "other";
  let approved = false;
  const sent = [];
  await page.route("**/api/config/overview", async (r) => {
    const body = await (await r.fetch()).json();
    const me = { ...body.me, superAdmin };
    const drafts = body.drafts.map((draft) => {
      if (draft.status === "pending_approval") {
        const mine = { ...draft, createdBy: me.id, authorIds: [me.id] };
        return approved ? { ...mine, status: "approved", approvalValid: true, decision: { approverId: me.id, decision: "approved", justification: null, decidedAt: at(0), draftRevision: draft.revision } } : mine;
      }
      return superAdmin ? draft : { ...draft, authorIds: [draft.decision.approverId], approvalValid: false };
    });
    return r.fulfill({ json: { ...body, me, drafts } });
  });
  await page.route("**/api/config/drafts/*/approve", (r) => { sent.push(r.request().postDataJSON().revision); approved = true; return r.fulfill({ json: {} }); });
  await admin("/system/configuration?tab=drafts")(page);
  const main = page.locator("main");
  const approve = main.getByRole("button", { name: "تأیید", exact: true });
  if (!superAdmin) {
    await main.getByText(/نمی‌توانید دربارهٔ آن تصمیم بگیرید/).waitFor();
    await main.getByText(/فقط خود او می‌تواند آن را منتشر کند/).waitFor();
    return check((await approve.count()) === 0 && (await main.getByRole("checkbox").count()) === 0, "neither approval nor publication");
  }
  await main.getByText(/این پیش‌نویس را خودتان نوشته‌اید/).waitFor();
  if (stop === "own") return check((await main.getByText("تأیید توسط نویسنده", { exact: true }).count()) === 0, "no mark before the approval");
  await approve.click();
  await main.getByText("تأیید توسط نویسنده", { exact: true }).waitFor();
  check((await main.getByRole("checkbox", { name: "انتخاب برای انتشار" }).count()) === 2 && sent.join() === "2", `approved once and ready to publish, got ${sent.join()}`);
};
/** A version opens in its line and shows who wrote and approved the change. */
const configurationVersion = async (page) => {
  await configurationTab("versions", "نسخهٔ ۲")(page);
  await page.locator("main summary").first().click();
  await page.locator("main").getByText("تأییدکنندهٔ نمونه").first().waitFor();
};
/** The arrow keys choose a group of settings and keep it in the address; Back leaves the tab, not one group after the other. */
const configurationGroups = async (page) => {
  await admin("/system/configuration?tab=drafts")(page);
  await page.getByRole("tab", { name: /^تنظیمات/ }).click();
  const groups = page.getByRole("group", { name: "گروه تنظیم‌ها" });
  // The address changes first and the page marks the choice with its next rendering, so both are awaited.
  const chosen = async (group) => {
    await page.waitForURL(new RegExp(`group=${group}`));
    await page.waitForFunction((value) => document.activeElement?.matches(`input[name="config-group"][value="${value}"]:checked`), group);
  };
  await groups.getByRole("radio", { checked: true }).focus();
  await page.keyboard.press("ArrowDown");
  await chosen("competition");
  await page.keyboard.press("ArrowDown");
  await chosen("fees");
  await page.goBack();
  await page.waitForURL(/tab=drafts/);
  await page.goForward();
  await page.waitForURL(/group=fees/);
  await page.getByText("fees.synthetic_tariff").waitFor();
};
/** The tiered tariff beside its comparison: every field whole, and a further tier in its place. */
const configurationTariff = async (page) => {
  await admin("/system/configuration?group=fees")(page);
  await page.getByRole("row", { name: /تعرفهٔ پله‌ای نمونه/ }).getByRole("button", { name: "پیشنهاد مقدار" }).click();
  await page.getByRole("button", { name: "استفاده از مقدار مستند" }).click();
  await page.getByRole("button", { name: "افزودن پله" }).click();
  check((await page.locator("main form fieldset [role=group]").count()) === 4, "four tiers");
  check(await page.locator("main form fieldset").evaluate((el) => el.scrollWidth <= el.clientWidth), "the tiers to fit their frame");
};
/** One setting opened for a change: the editor takes the focus and shows both values. */
const configurationEditor = async (page) => {
  await admin("/system/configuration")(page);
  await page.getByRole("group", { name: "گروه تنظیم‌ها" }).getByRole("radio", { name: /^رقابت/ }).click();
  await page.waitForURL(/group=competition/);
  await page.getByRole("button", { name: /^پیشنهاد/ }).first().click();
  await page.waitForFunction(() => document.activeElement?.matches("main form"));
  // Reading another tab keeps what is typed here, and the tab says that it is not saved.
  const note = page.locator("main form textarea");
  await note.fill(TYPED);
  await page.getByRole("tab", { name: "نسخه‌ها" }).click();
  await note.waitFor({ state: "hidden" });
  await page.getByRole("tab", { name: /^تنظیمات.*ذخیره‌نشده/ }).click();
  check((await note.inputValue()) === TYPED, "the typed text to survive a switch of tabs");
};
/** The weekly operating hours (D-262): every day has to be decided, and what is sent is what was typed. Answers are SIMULATED. */
const weeklyHours = (stop) => async (page) => {
  const sent = [];
  await admin("/system/configuration?group=competition")(page);
  await page.route("**/api/config/drafts", (r) => { if (r.request().method() !== "POST") return r.fallback(); sent.push(r.request().postDataJSON()); return r.fulfill({ status: 201, json: { draftId: "00000000-0000-4000-8000-000000000999", revision: 1, missingDependencies: [] } }); });
  await page.getByRole("row", { name: /ساعات کاری هفتگی رقابت/ }).getByRole("button", { name: "پیشنهاد مقدار" }).click();
  const day = (name) => page.getByRole("group", { name, exact: true });
  const save = page.getByRole("button", { name: "ذخیرهٔ پیش‌نویس" });
  await page.getByText("Asia/Tehran").waitFor();
  check((await day("جمعه").getByLabel("وضعیت روز").inputValue()) === "" && (await day("جمعه").getByLabel("ساعت شروع").isDisabled()), "a day that nobody has decided");
  await day("شنبه").getByLabel("وضعیت روز").selectOption("open");
  await day("شنبه").getByLabel("ساعت شروع").fill("۲۰:۰۰");
  await day("شنبه").getByLabel("ساعت پایان").fill("۰۸:۰۰");
  await save.click();
  await day("شنبه").getByText("ساعت پایان باید دیرتر از ساعت شروع باشد", { exact: false }).waitFor();
  await day("جمعه").getByText("وضعیت این روز را انتخاب کنید.").waitFor();
  check(sent.length === 0, "an incomplete week not to be sent");
  if (stop === "refused") return;
  await day("شنبه").getByLabel("ساعت پایان").fill("۲۱:۰۰");
  const invalid = (name, label) => day(name).getByLabel(label).getAttribute("aria-invalid");
  check((await invalid("شنبه", "ساعت پایان")) === null && (await invalid("جمعه", "وضعیت روز")) === "true", "only the corrected day to lose its mark");
  const described = await day("جمعه").getByLabel("وضعیت روز").getAttribute("aria-describedby");
  check((await page.locator(`[id="${described}"]`).textContent()) === "وضعیت این روز را انتخاب کنید.", "the problem of a day to describe its field");
  await page.getByRole("button", { name: "استفاده از مقدار مستند" }).click();
  await day("شنبه").getByLabel("ساعت شروع").fill("۷:۳۰");
  if (stop === "filled") return;
  await save.click();
  await page.waitForFunction(() => !document.querySelector("form fieldset"));
  const { settingKey, value } = sent[0] ?? {};
  check(sent.length === 1 && settingKey === "competition.operating_hours_weekly" && value.saturday.open === "07:30" && value.thursday.close === "20:00" && value.friday === null, `one draft with the typed hours, got ${JSON.stringify(sent)}`);
};
/** A publication that was not confirmed: its own text, the hold of the panel, and nothing sent twice. */
const publicationUnknown = async (page) => {
  let posts = 0;
  await admin("/system/configuration?tab=drafts")(page);
  await page.route("**/api/config/publications", (r) => { posts += 1; return r.fulfill({ status: 503, json: { code: "PUBLICATION_OUTCOME_UNKNOWN" } }); });
  const publish = async () => {
    await page.getByRole("button", { name: "انتشار موارد انتخاب‌شده" }).click();
    await page.getByRole("button", { name: "انتشار نسخهٔ جدید" }).click();
  };
  await page.getByRole("checkbox", { name: "انتخاب برای انتشار" }).check();
  await publish();
  await page.locator('[data-command-hold="review"]').waitFor();
  await page.getByText("نتیجهٔ انتشار تأیید نشد").waitFor();
  await publish();
  await page.getByText("این درخواست ارسال نشد").waitFor();
  check(posts === 1, `one publication before the confirmation, got ${posts}`);
};
/** Another page of the panel does not lift an unknown outcome; it leads back to the page that can. */
const unknownElsewhere = async (page) => {
  const { server, send } = await commandForm(page, MARKET_FORM, (_s, _json, r) => r.abort());
  await send();
  await page.locator('[data-command-hold="review"]').waitFor();
  // Leaving with typed text asks first (D-292): refused, the page and the text stay; accepted, it leaves.
  const leave = page.locator('main a[href="/marketplace/opportunities"]');
  const asked = [];
  page.once("dialog", (d) => { asked.push(d.message()); return d.dismiss(); });
  await leave.click();
  await page.waitForTimeout(300);
  check(asked.length === 1 && asked[0].includes("ذخیره‌نشده") && new URL(page.url()).pathname === MARKET_FORM.route, "to be asked before typed text is lost");
  check((await page.getByLabel(/^دلیل/).inputValue()) === TYPED, "the typed text to be kept after staying");
  page.once("dialog", (d) => d.accept());
  await leave.click();
  await page.waitForURL(/\/marketplace\/opportunities$/);
  const box = page.locator('[data-command-hold="unknown"]');
  await box.getByText("تا وضعیت همان صفحه بررسی نشود، درخواست تازه‌ای ارسال نمی‌شود.").waitFor();
  check((await box.getByRole("button").count()) === 0, "no way to confirm the outcome from another page");
  check((await box.getByRole("link", { name: "رفتن به همان صفحه" }).getAttribute("href")) === MARKET_FORM.route, "a link to the page of the command");
  check(server.sent === 1, "one command");
};
/** The identity provider refused the operator: not an expiry, so the text goes and sign-in opens. */
const operatorRefused = async (page) => {
  const { server, send } = await commandForm(page, MARKET_FORM, (s, json) => { s.signedIn = false; return json(401, { code: "OPERATOR_TOKEN_INVALID" }); });
  await page.context().clearCookies();
  await send();
  await page.waitForURL(/\/login\?session=refused$/);
  await page.getByText("سامانهٔ هویت نشست شما را دیگر نپذیرفت.").waitFor();
  check(server.sent === 1, "one command");
};
/** The command never left the panel: said so, and the page stays usable. */
const notSent = async (page) => {
  const { reason, send } = await commandForm(page, MARKET_FORM, (_s, json) => json(503, { code: "MARKET_COMMAND_UNAVAILABLE" }));
  await send();
  await page.getByRole("alert").getByText("ارتباط با سرویس بازار برقرار نیست. تغییری انجام نشد.").waitFor();
  check((await reason.inputValue()) === TYPED && (await page.locator("[data-command-hold]").count()) === 0, "the page to stay usable");
};

/** The session ran out while the operator was away; coming back to the page finds it, before any command. */
const awayTooLong = async (page, form) => {
  const tools = await commandForm(page, form, (_s, json) => json(200, {}));
  const account = await page.evaluate(async () => (await (await fetch("/api/auth/me")).json()).username);
  tools.server.signedIn = false;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await tools.notice("signed_out", 0);
  await recordsHidden(page);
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
  check((await page.locator(RECORDS).count()) > 0, "the records to be shown again");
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
  await page.request.get(`${BASE}/api/auth/review-enter`, { maxRedirects: 0 }); // the synthetic sign-in, in the same cookie store
  const reason = await reopenForm(page, server);
  check((await reason.inputValue()) === "" && server.sent === 0, "no text after a sign-out in another tab");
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
  const { send, reason } = await commandForm(page, MARKET_FORM, (_s, json) => json(401, { code: "OPERATOR_TOKEN_INVALID" }));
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
  // The old page counts what it still shows at the moment it goes. A question from outside would wait for the new page.
  await page.evaluate((records) => addEventListener("pagehide", () => {
    const shown = [...document.querySelectorAll(`${records}, main textarea`)].filter((e) => e.checkVisibility());
    sessionStorage.setItem("audit-shown", String(shown.length));
  }), RECORDS);
  const left = page.waitForURL((url) => url.pathname === "/");
  await signInAgain(page, server);
  await left;
  const shown = await page.evaluate(() => sessionStorage.getItem("audit-shown"));
  check(shown === "0", `nothing of the first operator while the page is left, got ${shown}`);
  check(!(await page.evaluate(() => window.firstOperatorPage)), "a full load that drops the first operator's memory");
  const reason = await reopenForm(page, server);
  check((await page.evaluate(async () => (await (await fetch("/api/auth/me")).json()).username)) === server.username, "the other account to be signed in");
  check((await reason.inputValue()) === "" && server.sent === 1, "an empty form for the other account");
};

/** Explicit sign-out from a held page drops the text and the hold. */
const signedOut = async (page) => {
  const { server, send, notice } = await commandForm(page, MARKET_FORM, (s, _json, r) => { s.failReads = true; return r.abort(); });
  await send();
  await notice("unknown", 1);
  server.failReads = false;
  await page.getByRole("button", { name: "خروج", exact: true }).click();
  await page.waitForURL(/\/login$/);
  server.signedIn = true;
  await admin(MARKET_FORM.route)(page);
  check((await page.getByLabel(/^دلیل/).inputValue()) === "" && (await page.locator("[data-command-hold]").count()) === 0, "no text and no hold after sign-out");
};

/** The panel session ended but the identity provider did not confirm: never shown as a full sign-out. */
const signOutUnconfirmed = async (page) => {
  const { server } = await commandForm(page, MARKET_FORM, (_s, json) => json(200, {}));
  server.identityProviderSignedOut = false;
  await page.getByRole("button", { name: "خروج", exact: true }).click();
  await page.getByText("سامانهٔ هویت پایان نشست خود را تأیید نکرد").waitFor();
  check(server.sent === 0, "no command");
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

/** Help beside the page or over it: it takes the focus, Escape closes it and the focus returns. */
const pageHelp = (route) => async (page) => {
  await admin(route)(page);
  const button = page.getByRole("button", { name: "راهنمای این صفحه" });
  const help = page.getByRole("dialog", { name: "راهنما" });
  await button.click();
  await help.waitFor();
  await page.waitForFunction(() => document.activeElement?.closest("dialog"));
  await page.keyboard.press("Escape");
  await help.waitFor({ state: "hidden" });
  check(await button.evaluate((el) => el === document.activeElement), "the focus back on the help button");
  await button.click();
  await help.waitFor();
};
/** A record opened by a direct link to one of its tabs: the tab stays after a refresh, and the facts stay above it. */
/** Every tab opened once: nothing is read again, so a look at another tab leaves no further audit entry. */
const quietTabs = async (page) => {
  const reads = [];
  const note = (r) => { if (new URL(r.url()).pathname.startsWith("/api/")) reads.push(`${r.method()} ${new URL(r.url()).pathname}`); };
  page.on("request", note);
  const tabs = page.getByRole("tab");
  const start = await page.getByRole("tab", { selected: true }).getAttribute("id");
  const ids = await tabs.evaluateAll((els) => els.map((el) => el.id));
  for (const id of [...ids.filter((one) => one !== start), start]) {
    await page.locator(`#${id}`).click();
    await page.locator(`#${id}[aria-selected="true"]`).waitFor();
  }
  await page.waitForLoadState("networkidle");
  page.off("request", note);
  check(ids.length > 1 && reads.length === 0, `no request on a tab switch: ${reads}`);
};
const recordTab = (route, tab, name) => async (page) => {
  await admin(`${route}?tab=${tab}`)(page);
  const panel = page.getByRole("tabpanel", { name });
  await panel.waitFor();
  await page.reload({ waitUntil: "networkidle" });
  await panel.waitFor();
  await page.locator('p[role="note"]').evaluateAll((els) => els.forEach((el) => { el.style.display = "none"; }));
  await quietTabs(page);
  check((await page.getByRole("tabpanel").count()) === 1, "one open tab");
  check(await page.locator("main dl").first().isVisible(), "the facts of the record above the tabs");
};
/** The reason stays typed, and the decision open, while the reviewer reads the other tab. */
const caseHistory = async (page) => {
  await admin("/identity/kyc/cases/00000000-0000-4000-8000-000000000302")(page);
  await page.getByLabel("دلیل").fill("بررسی نمونه");
  await page.getByRole("tab", { name: "بررسی‌ها" }).press("ArrowLeft");
  await page.getByRole("tabpanel", { name: "سابقهٔ تصمیم‌ها" }).waitFor();
  check((await page.getByLabel("دلیل").inputValue()) === "بررسی نمونه", "the typed reason after a tab switch");
  check(await page.getByRole("button", { name: "تأیید نهایی", exact: true }).isEnabled(), "the decision beside the open tab");
};
/** The users: the open tab is one sheet with its list, the tools stay low, and the whole of a row opens the record. */
const partyUsers = async (page) => {
  await admin("/identity/parties")(page);
  const table = page.getByRole("region", { name: "جدول کاربران" });
  await table.waitFor();
  const phone = page.viewportSize().width <= 720;
  const row = table.getByRole("row").filter({ hasText: "کاربر نمونه یک" });
  await row.scrollIntoViewIfNeeded();
  const box = await row.boundingBox();
  await page.mouse.click(box.x + box.width / 4, box.y + box.height - 6);
  await page.waitForURL("**/identity/parties/users/*");
  await page.mouse.move(0, 0);
  await admin("/identity/parties")(page);
  await table.waitFor();
  const tab = await page.getByRole("tab", { name: "کاربران" }).boundingBox();
  const panel = await page.getByRole("tabpanel").boundingBox();
  check(Math.abs(tab.y + tab.height - panel.y) <= 1, "no gap between the open tab and its list");
  const tools = (await table.boundingBox()).y - panel.y;
  check(page.viewportSize().width < 1280 || tools <= 110, `search, filters and count in two low lines, got ${Math.round(tools)}px`);
  if (phone) {
    const tallest = Math.max(...await table.locator("tbody tr").evaluateAll((rows) => rows.map((el) => el.getBoundingClientRect().height)));
    check(tallest <= (page.viewportSize().width < 390 ? 120 : 100), `at most three lines for an account, got ${Math.round(tallest)}px`);
  }
};
/** The companies in the directory. On a phone the filters open on request. */
const partyOrganizations = async (page) => {
  await admin("/identity/parties")(page);
  await page.getByRole("tab", { name: "شرکت‌ها" }).click();
  await page.getByRole("region", { name: "جدول شرکت‌ها" }).waitFor();
  const toggle = page.getByRole("button", { name: "فیلترها" });
  if (await toggle.isVisible()) await toggle.click();
  await page.getByLabel("محل ثبت").waitFor();
};
/** A filter narrows at once and stands in the address; what was searched for does not. Each choice has its own way back. */
const partyFilters = async (page) => {
  await admin("/identity/parties")(page);
  const table = page.getByRole("region", { name: "جدول کاربران" });
  await table.waitFor();
  const toggle = page.getByRole("button", { name: /^فیلترها/ });
  if (await toggle.isVisible()) await toggle.click();
  await page.getByRole("combobox", { name: "وضعیت حساب" }).selectOption("disabled");
  await page.waitForURL((url) => url.search === "?status=disabled");
  await page.getByRole("button", { name: "پاک کردن همه" }).click();
  await page.waitForURL((url) => url.search === "");
  // Two choices before the address has followed the first one: both have to count.
  await page.evaluate((choices) => {
    for (const [name, value] of choices) {
      const select = [...document.querySelectorAll("select")].find((el) => el.labels[0]?.textContent.trim() === name);
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }, [["نوع حساب", "iranian_individual"], ["وضعیت حساب", "active"]]);
  await page.getByText("۲ کاربر").waitFor();
  check(new URL(page.url()).search === "?type=iranian_individual&status=active", `both filters in the address, got ${new URL(page.url()).search}`);
  await page.reload({ waitUntil: "networkidle" });
  await page.getByText("۲ کاربر").waitFor();
  await page.getByLabel("جست‌وجوی کاربر").fill("کاربر");
  await page.getByRole("button", { name: "جست‌وجو", exact: true }).click();
  await page.getByText("۱ کاربر").waitFor();
  check(!decodeURIComponent(page.url()).includes("کاربر"), "nothing searched for in the address");
  await page.getByRole("button", { name: /^برداشتن وضعیت حساب/ }).click();
  await page.waitForURL((url) => url.search === "?type=iranian_individual");
  await page.getByRole("button", { name: /^برداشتن نوع حساب/ }).waitFor();
};
/** Nothing found says so beside the choices that led there, and one button takes them all back. */
const partyNone = async (page) => {
  await admin("/identity/parties?tab=organizations&status=disabled")(page);
  await page.getByText("موردی با این جست‌وجو و فیلترها نیست").waitFor();
  await page.getByRole("button", { name: "پاک کردن همه" }).click();
  await page.getByText("۳ شرکت").waitFor();
  check(new URL(page.url()).search === "?tab=organizations", "only the tab is left in the address");
  await admin("/identity/parties?tab=organizations&status=disabled")(page);
  await page.getByText("موردی با این جست‌وجو و فیلترها نیست").waitFor();
};
/** Several pages, with the longest words a record can bring. */
const partyMany = async (page) => {
  await page.route("**/api/identity/parties/users?*", (r) => {
    const query = new URL(r.request().url()).searchParams;
    const offset = Number(query.get("offset"));
    const items = Array.from({ length: 25 }, (_, i) => ({
      userAccountId: `00000000-0000-4000-8000-0000000${String(10000 + offset + i)}`, accountCategory: i % 3 ? "iranian_individual" : "legal_entity_operator",
      displayName: i % 4 ? `کاربر نمونهٔ ${offset + i}` : "نام نمونهٔ بسیار بلند برای کاربری با چند نام خانوادگی پیوسته که باید کامل خوانده شود",
      emailMasked: `u***${offset + i}@long-synthetic-company-name.example.test`, registrationLifecycle: "active_restricted", status: "active", emailVerified: i % 5 !== 0,
      passwordConfigured: true, kycCaseStatus: i % 2 ? "correction_required" : "technical_failure", createdAt: "2026-12-20T07:30:00.000Z",
    }));
    return r.fulfill({ json: { items: items.slice(0, 137 - offset), total: 137, limit: 25, offset } });
  });
  await admin("/identity/parties")(page);
  await page.getByText("۱ تا ۲۵ از ۱۳۷").waitFor();
  await page.getByRole("button", { name: "بعدی" }).click();
  await page.getByText("۲۶ تا ۵۰ از ۱۳۷").waitFor();
  check(new URL(page.url()).search === "?page=2", "the page in the address");
};
/** Until its own answer comes, a choice shows no number, no range and no word about nothing found; and it is asked for once. */
const partyWaits = async (page) => {
  const asked = [];
  let gate = Promise.resolve();
  let release = () => {};
  const hold = () => { gate = new Promise((done) => { release = done; }); };
  await page.route("**/api/identity/parties/users?*", async (r) => {
    const query = new URL(r.request().url()).searchParams;
    asked.push(query);
    await gate;
    const offset = Number(query.get("offset"));
    const total = query.get("status") === "disabled" ? 0 : 137;
    const items = Array.from({ length: Math.min(25, Math.max(0, total - offset)) }, (_, i) => ({
      userAccountId: `00000000-0000-4000-8000-0000000${String(10000 + offset + i)}`, accountCategory: "iranian_individual", displayName: `کاربر نمونهٔ ${offset + i}`, emailMasked: `u***${offset + i}@example.test`,
      registrationLifecycle: "active", status: "active", emailVerified: true, passwordConfigured: true, kycCaseStatus: "approved", createdAt: "2026-12-20T07:30:00.000Z",
    }));
    // A request that the page itself gave up has nobody to answer.
    await r.fulfill({ json: { items, total, limit: 25, offset } }).catch(() => {});
  });
  await admin("/identity/parties")(page);
  const status = page.getByRole("tabpanel").getByRole("status");
  const next = page.getByRole("button", { name: "بعدی" });
  const quiet = async (what) => {
    await status.filter({ hasText: "در حال بارگذاری…" }).waitFor();
    const said = await page.getByRole("tabpanel").innerText();
    check(!/۱۳۷|۰ کاربر|هنوز کاربری|موردی با این/.test(said), `${what}: nothing of the earlier answer is said about the new choice`);
  };
  await page.getByText("۱ تا ۲۵ از ۱۳۷").waitFor();
  hold();
  await next.press("Enter");
  await quiet("the next page");
  check(await next.isDisabled() && await next.evaluate((button) => button === document.activeElement), "closed meanwhile, and the keyboard stays on it");
  release();
  await page.getByText("۲۶ تا ۵۰ از ۱۳۷").waitFor();
  // A search from the second page goes back to the first one in the same request.
  asked.length = 0;
  hold();
  await page.getByLabel("جست‌وجوی کاربر").fill("کاربر");
  await page.getByLabel("جست‌وجوی کاربر").press("Enter");
  await quiet("a search");
  release();
  await status.filter({ hasText: "۱۳۷ کاربر با این انتخاب" }).waitFor();
  await page.waitForURL((url) => url.search === "");
  const toggle = page.getByRole("button", { name: /^فیلترها/ });
  if (await toggle.isVisible()) await toggle.click();
  hold();
  await page.getByRole("combobox", { name: "وضعیت حساب" }).selectOption("disabled");
  await quiet("a filter");
  release();
  await status.filter({ hasText: "۰ کاربر با این انتخاب" }).waitFor();
  await page.waitForURL((url) => url.search === "?status=disabled");
  hold();
  await page.getByRole("button", { name: "پاک کردن همه" }).press("Enter");
  await quiet("all choices taken back");
  check(await status.evaluate((line) => line === document.activeElement), "the keyboard goes to the count when its button leaves");
  release();
  await status.filter({ hasText: "۱۳۷ کاربر" }).waitFor();
  await page.waitForURL((url) => url.search === "");
  // The other list and the way back: its search does not follow.
  await page.getByRole("tab", { name: "شرکت‌ها" }).click();
  await status.filter({ hasText: "۳ شرکت" }).waitFor();
  check(asked.length === 3, `one request for each choice, got ${asked.length}`);
  await page.getByLabel("جست‌وجوی شرکت").fill("شرکت");
  await page.getByLabel("جست‌وجوی شرکت").press("Enter");
  await page.getByRole("button", { name: /^برداشتن جست‌وجو/ }).waitFor();
  await page.goBack();
  await status.filter({ hasText: "۱۳۷ کاربر" }).waitFor();
  check(asked.length === 4 && !asked[3].has("q"), "the search for a company is not applied to the users");
  check(await page.getByRole("button", { name: /^برداشتن/ }).count() === 0 && await page.getByLabel("جست‌وجوی کاربر").inputValue() === "", "nor shown there");
  hold();
  await next.click();
  await quiet("the picture");
};
/** A list that was not read is neither empty nor zero. */
const partyFailed = async (page) => {
  await page.route("**/api/identity/parties/users?*", (r) => r.fulfill({ status: 503, json: { code: "SYNTHETIC" } }));
  await admin("/identity/parties")(page);
  await page.getByText("خواندن فهرست ممکن نشد").waitFor();
  await page.getByRole("button", { name: "تلاش مجدد" }).waitFor();
  check(await page.getByText("هنوز کاربری ثبت نشده است").count() === 0 && await page.getByText("۰ کاربر").count() === 0, "no word that nobody is there");
};
/** An account that may see only the companies gets that list alone, and nothing asks for the other. */
const partyOneList = async (page) => {
  const asked = [];
  page.on("request", (r) => { if (r.url().includes("/parties/users")) asked.push(r.url()); });
  await page.route("**/api/auth/me", (r) => r.fulfill({ json: { username: "reviewer.synthetic", state: "active", setupComplete: true, isSuperAdmin: false, permissions: ["identity:organizations:view"] } }));
  await admin("/identity/parties?tab=users")(page);
  await page.getByRole("region", { name: "جدول شرکت‌ها" }).waitFor();
  check(await page.getByRole("tab").count() === 0 && asked.length === 0, "one list, and no request for the other");
};
/** Revoking asks first: the focus goes to the question and comes back when it is dropped; nothing is sent. */
const revokeQuestion = async (page) => {
  const sent = [];
  page.on("request", (r) => { if (r.method() === "DELETE") sent.push(r.url()); });
  await admin("/security/permissions")(page);
  const start = page.getByRole("button", { name: /^لغو مجوز/ }).first();
  await start.click();
  const question = page.getByRole("group", { name: /^لغو مجوز/ });
  await question.getByRole("button", { name: "انصراف" }).press("Enter");
  await question.waitFor({ state: "detached" });
  check(await start.evaluate((el) => el === document.activeElement), "the focus back on the revoke button");
  await start.click();
  await question.waitFor();
  check(sent.length === 0, "no revocation before it is confirmed");
};
/** The audit records page by page: the next page, back, a filter that starts again, and a search without a result. */
const auditSearch = (state) => async (page) => {
  if (state === "refused" || state === "failed") {
    await page.route("**/api/audit/search*", (r) => r.fulfill({ status: state === "refused" ? 403 : 503, contentType: "application/json", body: JSON.stringify({ code: "SYNTHETIC" }) }));
  }
  /** The first page again: the newest record, and nothing before it. */
  const newest = async (step) => {
    await page.getByText("admin.future.synthetic_action_without_a_label").waitFor();
    check(await page.getByRole("button", { name: "قبلی" }).isDisabled(), `the newest records after ${step}`);
  };
  const findNothing = async () => {
    await page.getByLabel("نام کاربری مدیر یا شناسهٔ کامل").fill("کسی نیست");
    await page.getByRole("button", { name: "پیدا کردن" }).click();
    await page.getByText("در این بازه و با این فیلترها").waitFor();
  };
  await admin("/audit/search")(page);
  if (state === "refused") return page.getByText("مجوز دیدن سوابق ممیزی").waitFor();
  if (state === "failed") return page.getByRole("button", { name: "تلاش دوباره" }).waitFor();
  await page.getByText("admin.future.synthetic_action_without_a_label").waitFor();
  if (state === "filled") return undefined;
  await page.getByRole("button", { name: "بعدی" }).click();
  await page.getByText("انتشار پیکربندی").waitFor();
  check(await page.getByText("ورود به پنل").count() === 0, "only the second page");
  await page.getByLabel("نتیجه", { exact: true }).selectOption("denied");
  await page.getByText("ورود به پنل").waitFor();
  check(await page.getByRole("button", { name: "بعدی" }).count() === 0, "one page of refused attempts");
  await page.getByLabel("نتیجه", { exact: true }).selectOption("");
  await newest("a filter is taken back");
  await page.getByRole("button", { name: "بعدی" }).click();
  await page.getByText("انتشار پیکربندی").waitFor();
  await findNothing();
  await page.getByRole("button", { name: "برگشت به ۷ روز گذشته، بدون فیلتر" }).click();
  await newest("the way back");
  await page.getByLabel("نتیجه", { exact: true }).selectOption("denied");
  await findNothing();
  check(new URL(page.url()).search === "?status=denied", "the filter in the address, and nothing searched for");
  return undefined;
};
/** The final decision says what it allows while it is chosen, and only then. Nothing is granted by choosing. */
const decisionGrant = async (page) => {
  const sent = [];
  page.on("request", (r) => { if (r.method() === "POST") sent.push(r.url()); });
  await admin("/security/permissions")(page);
  const hint = page.getByText("تصمیم ثبت‌شده قابل بازگشت نیست");
  check(await hint.count() === 0, "no hint before the choice");
  await page.locator("#perm-key").selectOption({ label: "تصمیم نهایی پرونده‌های احراز هویت" });
  await hint.waitFor();
  await hint.scrollIntoViewIfNeeded();
  check(sent.length === 0, "no grant sent by choosing");
};
/**
 * The dashboard in one state of its reads. `answers` maps an API path to what it answers; the others keep the synthetic
 * records. The running competitions get times around now, because the synthetic clock stands still.
 */
const dashboardPage = (answers = {}, me = null) => async (page) => {
  const asked = [];
  const run = (n, title, start, end, more = {}) => ({
    opportunityId: `00000000-0000-4000-8000-00000000050${n}`, title, mode: n % 2 ? "auction" : "tender", transactionCurrency: "IRR", quantityUnit: "تن", quantityCap: "500",
    startTime: at(start), endTime: at(end), status: "open", activeOfferCount: n, ...more,
  });
  const all = {
    "/api/marketplace/competitions": [200, { nextCursor: null, items: [
      run(4, "رقابت نمونه با عنوانی بلند که باید در عرض موبایل بدون بریدگی یا سرریز نمایش داده شود", -60, 12), run(3, "رقابت نمونهٔ دوم", -10, 30.5), run(2, null, -24, 120, { paused: true }),
      run(1, "رقابت نمونهٔ پایان‌یافته", -90, -2, { status: "ended" }),
    ] }],
    ...answers,
  };
  await page.route("**/api/**", async (r) => {
    const { pathname } = new URL(r.request().url());
    asked.push(pathname);
    if (me && pathname === "/api/auth/me") return r.fulfill({ json: { username: "reviewer.synthetic", state: "active", setupComplete: true, isSuperAdmin: false, ...me } });
    const answer = all[pathname];
    if (!answer && pathname === "/api/identity/kyc/queues") {
      const body = await (await r.fetch()).json();
      return r.fulfill({ json: { ...body, counts: Object.fromEntries(Object.keys(body.counts).map((kind, i) => [kind, [6, 3, 2, 1][i] ?? 0])) } });
    }
    return answer ? r.fulfill({ status: answer[0], json: answer[1] }) : r.fallback();
  });
  await admin("/")(page);
  return asked;
};
const work = (page) => page.getByRole("region", { name: "کارهای منتظر اقدام" });
/** On a phone the panels beside the work show only their heads until they are opened. */
const unfold = async (page, name) => {
  const button = page.getByRole("button", { name: `باز کردن ${name}` });
  if (await button.isVisible()) await button.click();
  return page.getByRole("region", { name });
};
const onPhone = (page) => page.viewportSize().width < 640;
const dashboardReady = async (page) => {
  await dashboardPage()(page);
  await work(page).waitFor();
  const first = work(page).locator("li a").first();
  check((await first.innerText()).includes("گذشته"), "what passed its own limit first");
  check(await page.getByText("نزدیک‌ترین پایان اول").isVisible(), "the running competitions");
  const urgent = await page.getByRole("list", { name: "موردهای فوری" }).getByRole("link").evaluateAll((els) => els.map((el) => new URL(el.href).pathname));
  check(urgent.length === 3 && new Set(urgent).size === 3, `one link for each thing the sentence counts, got ${urgent.join(", ")}`);
  const visible = await work(page).locator("li a").filter({ visible: true }).count();
  const boxes = await page.getByRole("list", { name: "موردهای فوری" }).getByRole("listitem").evaluateAll((els) => els.map((el) => el.getBoundingClientRect()).map(({ left, bottom }) => ({ left, bottom })));
  const last = Math.max(...boxes.map((box) => box.bottom));
  check(Math.abs(Math.min(...boxes.filter((box) => box.bottom === last).map((box) => box.left)) - Math.min(...boxes.map((box) => box.left))) < 1, "no hole in the last line of urgent things");
  check(visible === (onPhone(page) ? 5 : 8), `a short queue, got ${visible} rows`);
  const health = page.getByRole("region", { name: "سلامت سامانه" });
  check(await health.getByText("۱ مانع").isVisible(), "the condition of the services in one line");
  if (page.viewportSize().width < 1024) check((await health.boundingBox()).y < (await work(page).boundingBox()).y, "the condition of the services above the work");
  check(await page.getByText("۱ از ۶ منتظر بررسی").count() === 1 && await page.getByText("منتظر اصلاح متقاضی").count() === 1, "both bases of the case numbers");
};
/** The filter narrows the list in place, and reading again asks every service once more. */
const dashboardFilter = async (page) => {
  const asked = await dashboardPage()(page);
  await work(page).getByRole("button", { name: "نمایش همه" }).click();
  check(await work(page).locator("li a").count() > 8, "the whole list on request");
  await work(page).getByRole("button", { name: "نمایش کمتر" }).click();
  check(await work(page).locator("li a").count() === 8, "the short list again");
  const searches = () => asked.filter((path) => path === "/api/audit/search").length;
  check(searches() === 0, "no search of the audit records by opening the page");
  await work(page).getByRole("button", { name: /^درخواست کاربران/ }).click();
  const links = await work(page).locator("li a").evaluateAll((els) => els.map((el) => new URL(el.href).pathname));
  check(links.length === 4 && links.every((href) => /^\/identity\/(privacy-requests|category-corrections)\//.test(href)), `only the requests of people, got ${links.join(", ")}`);
  const before = asked.filter((path) => path === "/api/identity/kyc/queues").length;
  await page.getByRole("button", { name: "خواندن دوباره" }).click();
  await page.getByRole("button", { name: "خواندن دوباره" }).waitFor();
  check(asked.filter((path) => path === "/api/identity/kyc/queues").length === before + 1, "one more recorded read, and only when asked");
  check(searches() === 0, "no search of the audit records by reading the rest again");
  const recent = await unfold(page, "آخرین کارهای ثبت‌شده");
  await recent.getByRole("button", { name: "خواندن سوابق" }).click();
  await recent.locator("time").first().waitFor();
  for (const name of ["سلامت سامانه", "رقابت‌های در جریان", "پرونده‌های باز"]) await unfold(page, name);
  check(searches() === 1, `one search of the audit records when asked, got ${searches()}`);
};
const NOTHING = {
  "/api/identity/kyc/queues": [200, { items: [], total: 0, counts: { iranian_individual_kyc: 0, company_kyb: 0, ceo_kyc: 0, authority: 0 } }],
  "/api/marketplace/opportunities": [200, { items: [], nextCursor: null }], "/api/marketplace/competitions": [200, { items: [], nextCursor: null }],
  "/api/marketplace/result-confirmations": [200, { cases: [] }], "/api/privacy-requests": [200, { total: 0, requests: [] }], "/api/category-corrections": [200, { total: 0, requests: [] }],
  "/api/communications/registration-email-delivery": [200, { items: [], total: 0 }], "/api/audit/search": [200, { items: [], nextCursor: null, actors: {} }],
};
const dashboardEmpty = async (page) => {
  await dashboardPage(NOTHING)(page);
  await unfold(page, "سلامت سامانه");
  await page.getByText("هنوز ایمیلی ارسال نشده است.").waitFor();
  check(await page.getByText("پرونده‌ای منتظر نیست").isVisible(), "zero in words of its own");
};
/** A part that did not answer, and one that is refused, are neither zero nor "nothing waits". */
const dashboardPartial = async (page) => {
  const down = [503, { code: "SYNTHETIC" }];
  await dashboardPage({ "/api/identity/kyc/queues": down, "/api/system/malware-scanner": down, "/api/audit/search": down, "/api/marketplace/result-confirmations": [403, { code: "FORBIDDEN" }] })(page);
  await page.getByText("۳ بخش خوانده نشد").waitFor();
  const recent = await unfold(page, "آخرین کارهای ثبت‌شده");
  await recent.getByRole("button", { name: "خواندن سوابق" }).click();
  await recent.getByText("خوانده نشد.").waitFor();
  check(await page.getByText("شاید کارهای دیگری هم باشد").isVisible(), "the list says that it is not complete");
  check((await page.getByRole("link", { name: /پرونده‌های منتظر بررسی/ }).innerText()).includes("—"), "no number for an unread part");
  check(await page.getByText("اجازهٔ دیدن ندارید").isVisible(), "a refusal in its own words");
  check((await work(page).getByRole("button", { name: /^احراز هویت/ }).innerText()).includes("—"), "no zero for an area that was not read");
};
/** One list of work did not answer and the others are empty: that is never "nothing waits" (review of the dashboard). */
const dashboardGap = async (page) => {
  await dashboardPage({ ...NOTHING, "/api/identity/kyc/queues": [503, { code: "SYNTHETIC" }] }, { permissions: ["kyc:queue:view", "opportunity:review", "competition:monitor"] })(page);
  await page.getByText("فهرست کارها کامل خوانده نشد").waitFor();
  check(await page.getByText("کاری منتظر اقدام نیست").count() === 0, "no word that nothing waits while a list is missing");
  await work(page).getByText("در فهرست‌های خوانده‌شده کاری منتظر نیست.").waitFor();
  check((await work(page).getByRole("button", { name: /^همه/ }).innerText()).includes("—"), "no zero for a list that is not complete");
};
/** A second reading fails: the figures stay, and every part says that they are from the earlier one. */
const dashboardStale = async (page) => {
  await dashboardPage({}, { permissions: ["kyc:queue:view", "opportunity:review", "competition:monitor", "system_monitoring:view"] })(page);
  await work(page).locator("li a").first().waitFor();
  await page.route(/\/api\/(identity|marketplace|system)\//, (r) => r.fulfill({ status: 503, json: { code: "SYNTHETIC" } }));
  await page.getByRole("button", { name: "خواندن دوباره" }).click();
  await page.getByText("۵ بخش تازه خوانده نشد و از خواندن قبلی است.").waitFor();
  check(await page.getByText("در این جمع‌بندی نیست").count() === 0, "old figures are not called left out");
  for (const name of ["رقابت‌های در جریان", "پرونده‌های باز"]) await (await unfold(page, name)).getByText("تازه خوانده نشد؛ آنچه می‌بینید از خواندن قبلی است.").waitFor();
  await unfold(page, "سلامت سامانه");
  check(await work(page).getByText("۳ فهرست از خواندن قبلی است.").isVisible(), "the queue says it too");
  check(await page.getByRole("list", { name: "شمار کارها" }).getByText("از خواندن قبلی است").count() === 3, "and so does every count");
  check(await page.getByRole("region", { name: "سلامت سامانه" }).getByText("۱ تازه خوانده نشد").isVisible(), "the head of the services says it, also when they are folded");
};
/** While a failed reading is tried again, and after it failed again, the empty lists are no fresher than before. */
const dashboardRetry = async (page) => {
  await dashboardPage(NOTHING, { permissions: ["kyc:queue:view", "opportunity:review"] })(page);
  await work(page).getByText("کاری منتظر اقدام نیست.").waitFor();
  const time = page.locator("time").first();
  const before = await time.getAttribute("datetime");
  let answer = null;
  const held = [];
  let reads = 0;
  await page.route(/\/api\/(identity|marketplace)\//, (r) => {
    reads += 1;
    return answer ? r.fulfill(answer) : void held.push(r);
  });
  const down = { status: 503, json: { code: "SYNTHETIC" } };
  const again = page.getByRole("button", { name: "خواندن دوباره" });
  await again.click();
  await page.getByRole("button", { name: "در حال خواندن…" }).first().waitFor();
  answer = down;
  await Promise.all(held.splice(0).map((r) => r.fulfill(down)));
  await page.getByText("فهرست کارها تازه نیست").waitFor();
  await work(page).getByText("در خواندن قبلی کاری منتظر نبود.").waitFor();
  check(await time.getAttribute("datetime") === before, "a failed reading does not move the time of reading");
  answer = null;
  await again.click();
  await page.getByRole("button", { name: "در حال خواندن…" }).first().waitFor();
  check(await page.getByText("فهرست کارها تازه نیست").isVisible(), "not calmer while the answer is awaited");
  check(await page.getByText("کاری منتظر اقدام نیست").count() === 0, "nor in the queue");
  answer = down;
  await Promise.all(held.splice(0).map((r) => r.fulfill(down)));
  const retry = work(page).getByRole("button", { name: "تلاش مجدد" });
  await retry.waitFor();
  check(await page.getByText("فهرست کارها تازه نیست").isVisible() && await time.getAttribute("datetime") === before, "a second failure changes neither the words nor the time");
  answer = null;
  const earlier = reads;
  await retry.press("Enter");
  const busy = work(page).getByRole("button", { name: "در حال خواندن…" });
  await busy.waitFor();
  check(await busy.isDisabled(), "closed while an answer is awaited");
  await busy.press("Enter");
  await page.getByText("خواندن دوباره آغاز شد.").waitFor({ state: "attached" });
  answer = down;
  await Promise.all(held.splice(0).map((r) => r.fulfill(down)));
  await retry.waitFor();
  check(reads === earlier + 3, `the three lists are read once, got ${reads - earlier}`);
  check(await retry.evaluate((button) => button === document.activeElement), "the keyboard stays on the button");
  await page.getByText("خواندن دوباره تمام شد؛ ۳ بخش بی‌پاسخ ماند.").waitFor({ state: "attached" });
};
/** The keyboard keeps a place when a good answer takes the button away, and an open page keeps counting without a read. */
const dashboardOpen = async (page) => {
  await page.clock.install();
  await dashboardPage()(page);
  await work(page).locator("li a").first().waitFor();
  let fails = true;
  let reads = 0;
  await page.route(/\/api\/(identity|marketplace)\//, (r) => {
    reads += 1;
    return fails ? r.fulfill({ status: 503, json: { code: "SYNTHETIC" } }) : r.fallback();
  });
  await page.getByRole("button", { name: "خواندن دوباره" }).click();
  const retry = work(page).getByRole("button", { name: "تلاش مجدد" });
  await retry.waitFor();
  fails = false;
  await retry.press("Enter");
  await retry.waitFor({ state: "detached" });
  await page.waitForFunction(() => document.activeElement?.tagName === "H2" && document.activeElement.textContent === "کارهای منتظر اقدام");
  const rows = page.getByRole("region", { name: "رقابت‌های در جریان" }).locator("li");
  await rows.first().getByText("۱۱ ساعت تا پایان").waitFor();
  const earlier = reads;
  await page.clock.fastForward("13:00:00");
  await rows.last().getByText("زمان پایان رسیده است").waitFor();
  await rows.first().getByText("۱۷ ساعت تا پایان").waitFor();
  check(reads === earlier, "counting the time reads nothing");
};
/** More cases wait than the list gives: the filter says so, as the count above it does. */
const dashboardCut = async (page) => {
  const items = Array.from({ length: 25 }, (_, i) => ({
    verificationCaseId: `00000000-0000-4000-8000-0000000009${String(i).padStart(2, "0")}`, caseKind: "company_kyb", applicantName: `شرکت نمونهٔ ${i + 1}`, updatedAt: at(-30 - i),
  }));
  await dashboardPage({ ...NOTHING, "/api/identity/kyc/queues": [200, { items, total: 60, counts: { iranian_individual_kyc: 0, company_kyb: 60, ceo_kyc: 0, authority: 0 } }] }, { permissions: ["kyc:queue:view", "opportunity:review"] })(page);
  const identity = work(page).getByRole("button", { name: /^احراز هویت/ });
  await identity.getByText("۲۵+").waitFor();
  check((await page.getByRole("link", { name: /پرونده‌های منتظر بررسی/ }).innerText()).includes("۶۰"), "the count of all of them");
  await identity.click();
  check(await work(page).getByText(/بیش از ۲۵ کار/).isVisible(), "the foot of the chosen area");
  await work(page).getByRole("button", { name: /^بازار/ }).click();
  check(await work(page).getByText("در این بخش کاری منتظر اقدام نیست.").isVisible(), "the other area is whole, and empty");
  check(await work(page).getByText(/بیش از/).count() === 0, "and has no foot of a cut list");
  await identity.click();
};
/** The session check fails once on coming back to the window: the board is hidden, and returns without a second recorded read. */
const dashboardSession = async (page) => {
  const asked = await dashboardPage()(page);
  await work(page).locator("li a").first().waitFor();
  const reads = () => asked.filter((path) => !path.startsWith("/api/auth/")).length;
  const before = reads();
  let fails = true;
  await page.route("**/api/auth/me", (r) => (fails ? r.fulfill({ status: 503, json: { code: "SYNTHETIC" } }) : r.fallback()));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await work(page).waitFor({ state: "detached" });
  fails = false;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await work(page).locator("li a").first().waitFor();
  // A read asked for now comes after every one that the returned rows could have started.
  const last = page.waitForResponse("**/api/audit/search");
  await page.getByRole("button", { name: "خواندن سوابق" }).click();
  await last;
  check(reads() === before + 1, `no read repeated, got ${reads() - before - 1} more`);
};
/** A count opens a list of exactly what it counts. */
const dashboardFigure = async (page) => {
  await dashboardPage()(page);
  const digits = async (link) => (await link.locator("span").nth(1).innerText()).trim();
  const list = page.getByRole("list", { name: "شمار کارها" });
  await list.getByText("۳ در جریان، ۱ منتظر نتیجه").waitFor();
  check(await digits(list.getByRole("link", { name: /رقابت‌های جاری/ })) === "۴", "every competition that its list shows");
  const link = list.getByRole("link", { name: /پرونده‌های منتظر بررسی/ });
  const n = await digits(link);
  await link.click();
  await page.waitForURL("**/identity/kyc/queues?status=under_review");
  await page.getByText(`از ${n} پرونده`).waitFor();
  check(await page.getByRole("radio", { name: "در بررسی" }).isChecked(), "the same status on the list");
  await page.reload({ waitUntil: "networkidle" });
  await page.getByText(`از ${n} پرونده`).waitFor();
};
/** Registration rests on the test texts where there are some: the service line says so and never calls it the real one. */
const dashboardTestTexts = async (page) => {
  const text = (kind, inEffect) => ({ kind, current: inEffect ? { version: "1", validFrom: "2026-12-01" } : null, next: null, inEffect, draft: null });
  const documents = [...["terms", "privacy", "identity_video", "passport", "company_documents"].map((kind) => text(kind, false)), text("test_terms", true), text("test_privacy", true)];
  await dashboardPage({ "/api/legal-documents": [200, { documents, mayWrite: true, mayPublish: true, approvesAlone: true }] })(page);
  const services = await unfold(page, "سلامت سامانه");
  await services.getByText("فقط ثبت‌نام آزمایشی").waitFor();
  check((await services.getByText("ثبت‌نام بسته است").count()) === 0, "open for the test");
};
const dashboardUnread = async (page) => {
  await dashboardPage(Object.fromEntries([...Object.keys(NOTHING), "/api/config/overview", "/api/legal-documents", "/api/system/malware-scanner", "/api/system/finnotech"].map((path) => [path, [503, { code: "SYNTHETIC" }]])))(page);
  await page.getByText("وضعیت سامانه خوانده نشد").waitFor();
  check(await page.getByText("کاری منتظر اقدام نیست").count() === 0, "an unread platform is not a calm one");
};
/** An account sees, and asks for, only what its own permissions open. */
const dashboardLimited = async (page) => {
  const asked = await dashboardPage({}, { permissions: ["kyc:queue:view"] })(page);
  await work(page).waitFor();
  const other = asked.filter((path) => !/^\/api\/(auth\/|identity\/kyc\/queues$)/.test(path));
  check(other.length === 0, `no request for another part, got ${other.join(", ")}`);
  check(await page.getByText("اختلالی در").count() === 0, "nothing about faults to an account that sees no service");
};
const dashboardNoWork = async (page) => {
  await dashboardPage({}, { permissions: ["smtp:manage"] })(page);
  await page.locator("main").getByRole("link", { name: "تنظیمات ایمیل" }).waitFor();
};
/** Before the services have answered. */
const dashboardLoading = async (page) => {
  await page.goto(`${BASE}/api/auth/review-enter`, { waitUntil: "networkidle" });
  await page.route("**/api/**", (r) => (new URL(r.request().url()).pathname === "/api/auth/me" ? r.fallback() : undefined));
  await page.goto(BASE, { waitUntil: "load" });
  await page.getByText("در حال خواندن وضعیت سامانه…").waitFor();
  check(await page.getByText("کاری منتظر اقدام نیست").count() === 0, "nothing is said before it is read");
};
/** The menu over the page on a narrow screen. */
const menuOpen = async (page) => {
  await admin("/identity/kyc/queues")(page);
  await page.getByRole("button", { name: "باز کردن منو" }).click();
  await page.getByRole("link", { name: "مدیریت مجوزها" }).waitFor();
};
/** The compact menu keeps every name readable and stays compact on the next page. */
const menuCompact = async (page) => {
  await admin("/")(page);
  await page.getByRole("button", { name: "منوی فشرده" }).click();
  await page.getByRole("navigation", { name: "بخش‌های پنل" }).getByRole("link", { name: "بررسی پرونده‌ها" }).click();
  await page.waitForURL(/\/identity\/kyc\/queues$/);
  await page.locator('[data-sidebar="collapsed"]').waitFor();
  await page.getByRole("link", { name: "کاربر نمونه دو" }).waitFor();
};
/** An approved company case: what can still be done, the reason, and the question before it is sent. */
const representativeStep = (id, button) => async (page) => {
  await admin(`/identity/kyc/cases/${id}`)(page);
  const start = page.getByRole("button", { name: button, exact: true });
  check(await start.isDisabled(), "no command without a reason");
  await page.getByLabel("دلیل").fill("بررسی نمونه");
  await start.click();
  await page.getByRole("button", { name: "انصراف" }).waitFor();
};
/** The registry did not confirm the person (D-344): no approval, one repeated inquiry, and its answer as it is. Every answer is SIMULATED. */
const identityInquiry = (stop) => async (page) => {
  await admin("/identity/kyc/cases/00000000-0000-4000-8000-000000000309")(page);
  const sent = [];
  await page.route("**/repeat-identity-inquiry", (r) => {
    sent.push(r.request().postDataJSON());
    return stop === "off" ? r.fulfill({ status: 503, json: { code: "PROVIDER_NOT_ENABLED", message: "synthetic" } }) : r.fulfill({ json: { result: "matched" } });
  });
  await page.getByText("نام نمونهٔ مرجع").waitFor();
  await page.getByText("تأیید ممکن نیست").waitFor();
  const repeat = page.getByRole("button", { name: "تکرار استعلام هویت", exact: true });
  check(await repeat.isDisabled(), "no inquiry without a reason");
  await page.getByLabel("دلیل").fill("بررسی نمونه");
  check(await page.getByRole("button", { name: "تأیید نهایی", exact: true }).isDisabled(), "no approval while the inquiry has not matched");
  check(await page.getByRole("button", { name: "رد نهایی", exact: true }).isEnabled(), "the other decisions stay open");
  await repeat.click();
  const go = page.getByRole("button", { name: "ارسال استعلام", exact: true });
  await go.waitFor();
  check(sent.length === 0, "nothing sent before the question is answered");
  if (stop === "question") return;
  await go.click();
  await page.getByText(stop === "off" ? "سرویس استعلام هویت فعال نیست" : "استعلام انجام شد: کد ملی و تاریخ تولد مطابق است").waitFor();
  check(JSON.stringify(sent) === JSON.stringify([{ reason: "بررسی نمونه" }]), "one inquiry with the reason");
  if (stop === "off") check((await page.getByLabel("دلیل").inputValue()) === "بررسی نمونه" && (await repeat.isEnabled()), "the reason kept and the page not held");
};
/** While a case of the company is rejected, no other video can be asked for. */
const noNewVideo = async (page) => {
  await admin("/identity/kyc/cases/00000000-0000-4000-8000-000000000308")(page);
  await page.getByText("مدیرعامل شرکت ردشدهٔ نمونه").first().waitFor();
  check(await page.getByRole("button", { name: "درخواست ویدئوی تازه", exact: true }).count() === 0, "no new video for a rejected company");
};
/** Approved cases appear only when that status is chosen. */
const queueApproved = async (page) => {
  await admin("/identity/kyc/queues")(page);
  check(await page.getByRole("link", { name: "نمایندهٔ فعال نمونه" }).count() === 0, "approved cases outside the open list");
  await page.getByRole("radio", { name: "تأیید شده" }).check();
  await page.getByRole("link", { name: "نمایندهٔ فعال نمونه" }).waitFor();
};
/** A choice filters at once; a wrong case number is refused in words before anything is asked. */
const queueFiltered = async (page) => {
  await admin("/identity/kyc/queues")(page);
  await page.getByRole("radio", { name: "نیاز به اصلاح" }).check();
  await page.getByRole("link", { name: "کاربر نمونه دو" }).waitFor({ state: "detached" });
  await page.getByRole("link", { name: "مدیرعامل نمونه" }).waitFor();
  await page.getByLabel("شناسهٔ پرونده").fill("0301");
  await page.getByRole("button", { name: "پیدا کردن" }).click();
  await page.getByText("شناسهٔ کامل پرونده را وارد کنید").waitFor();
};

const COMPETITION = "/marketplace/competitions/00000000-0000-4000-8000-000000000504";
/** D-192: status and time of an active competition, and nothing about who takes part. */
const competition = async (page) => {
  await admin("/marketplace/competitions")(page);
  await page.locator('nav[aria-label="بخش‌های پنل"] a[href="/marketplace/competitions"]').waitFor({ state: "attached" });
  await admin(COMPETITION)(page);
  await page.getByText("در جریان").waitFor();
  check(!/رتبه‌بندی|تخصیص|صورت‌حساب|ابطال/.test(await page.locator("main").innerText()), "no ranking, allocation, invoice or invalidation");
};
/** D-242: a paused competition says so in the list and in its record, takes no offers, and names no cause. */
const competitionPausedAdmin = async (page) => {
  await admin("/marketplace/competitions")(page);
  await page.locator("main table").getByText("متوقف موقت").waitFor();
  await admin(COMPETITION.replace(/4$/, "5"))(page);
  await page.getByText("این رقابت موقتاً متوقف است").waitFor();
  const text = await page.locator("main").innerText();
  check(text.includes("متوقف موقت") && text.includes("بسته است") && !text.includes("در جریان"), "paused and closed for offers");
  check(!/برگزارکننده|احراز/.test(text), "no cause of the pause");
};
/** D-323: one review of a result that nobody confirmed in time. A small server in memory, every answer SIMULATED. */
const REVIEW_CASE = "00000000-0000-4000-8000-0000000009e9";
const reviewCase = (stop) => async (page) => {
  const sent = [];
  let extension = stop === "locked" ? { extendedAt: at(-1), hours: 5, endsAt: at(4), operatorId: "synthetic-operator" } : null;
  const steps = [{ step: "opened", actorId: "system", note: null, detail: { reason: "both_not_confirmed", limit_at: at(30) }, recordedAt: at(-18) }];
  const extend = (hours, note) => {
    extension = { extendedAt: at(0), hours, endsAt: at(hours), operatorId: "synthetic-operator" };
    steps.push({ step: "extended", actorId: "synthetic-operator", note, detail: { hours, ends_at: at(hours), previous_deadline: at(-18) }, recordedAt: at(0) });
  };
  const body = () => ({
    allocationId: REVIEW_CASE, opportunityId: "00000000-0000-4000-8000-000000000501", state: extension ? "extended" : "in_review", openingReason: "both_not_confirmed", openedAt: at(-18), limitAt: at(30),
    limitPassedAt: null, remainingSeconds: 30 * 3600, participantConfirmedAt: null, organizerConfirmedAt: null, confirmDeadline: extension?.endsAt ?? null, extension,
    establishedAt: null, releasedAt: null, releaseReason: null, serverTime: at(0), steps,
  });
  await page.route(`**/api/marketplace/result-confirmations/${REVIEW_CASE}**`, (r) => {
    if (r.request().method() === "GET") return r.fulfill({ json: body() });
    const step = new URL(r.request().url()).pathname.split("/").pop();
    const input = r.request().postDataJSON();
    sent.push([step, input]);
    if (step === "notes") { steps.push({ step: "noted", actorId: "synthetic-operator", note: input.note, detail: null, recordedAt: at(0) }); return r.fulfill({ json: body() }); }
    if (stop === "hours") return r.fulfill({ status: 400, json: { code: "EXTENSION_HOURS_INVALID", details: { maxHours: 2 } } });
    if (stop === "unknown") return r.fulfill({ status: 504, json: { code: "COMMAND_OUTCOME_UNKNOWN" } });
    if (stop === "overtaken") { extend(2, "دلیل همکار (نمونه)"); return r.fulfill({ status: 409, json: { code: "REVIEW_ALREADY_EXTENDED" } }); }
    extend(input.hours, input.reason);
    return r.fulfill({ json: body() });
  });
  const route = `/marketplace/result-confirmations/${REVIEW_CASE}`;
  await admin(stop === "locked" ? `${route}?tab=extension` : route)(page);
  const main = page.locator("main");
  const tab = (name) => main.getByRole("tab", { name });
  const state = (name) => main.locator(`[data-review-state="${name}"]`).waitFor();
  if (stop === "locked") {
    await state("extended");
    check((await tab(/^سابقه/).getAttribute("aria-selected")) === "true" && (await tab(/^تمدید مهلت/).getAttribute("aria-disabled")) === "true", "a second extension closed, also by its address");
    check((await main.locator("#extension-hours").count()) === 0, "no form for a second extension");
    return;
  }
  await state("in_review");
  await tab(/^یادداشت/).click();
  await main.getByRole("button", { name: "ثبت یادداشت", exact: true }).click();
  await main.getByText("یادداشت را بنویسید").waitFor();
  await main.locator("#review-note").fill(TYPED);
  await tab(/^سابقه/).click();
  await tab(/^یادداشت/).click();
  check((await main.locator("#review-note").inputValue()) === TYPED, "the typed note kept while the tab was changed");
  await main.getByRole("button", { name: "ثبت یادداشت", exact: true }).dblclick();
  await main.getByText("یادداشت ثبت شد.").waitFor();
  check((await main.locator("#review-note").inputValue()) === "", "the note form empty after it was recorded");
  if (stop === "note") return check(JSON.stringify(sent) === JSON.stringify([["notes", { note: TYPED }]]), `one note, got ${JSON.stringify(sent)}`);
  await tab(/^تمدید مهلت/).click();
  const ask = main.getByRole("button", { name: "تمدید مهلت", exact: true });
  await ask.click();
  await main.getByText("تعداد ساعت را انتخاب کنید.").waitFor();
  await main.getByText("دلیل تمدید را بنویسید").waitFor();
  await main.locator("#extension-hours").selectOption("5");
  await main.locator("#extension-reason").fill(TYPED);
  await ask.click();
  await page.waitForFunction(() => document.activeElement?.tagName === "P" && document.activeElement.textContent.includes("۵ ساعت پس از ثبت"));
  check(sent.length === 1, "nothing sent before the question");
  if (stop === "question") return;
  await main.getByRole("button", { name: "تمدید شود", exact: true }).dblclick();
  if (stop === "unknown") await page.getByText(/نتیجه.* مشخص نیست/).first().waitFor();
  else if (stop === "hours") await main.getByText("مدت کوتاه‌تری انتخاب کنید").waitFor();
  else await state("extended");
  if (stop === "sent") await main.getByText("مهلت تأیید تمدید شد.").waitFor();
  if (stop === "overtaken") await main.getByText("تمدید دوم ثبت نشد").waitFor();
  if (stop === "unknown" || stop === "hours") check((await main.locator("#extension-reason").inputValue()) === TYPED && (await main.getByText("یادداشت ثبت شد.").count()) === 0, "the typed reason kept, and no success of an earlier step beside it");
  else check((await main.locator("#extension-hours").count()) === 0 && (await tab(/^سابقه/).getAttribute("aria-selected")) === "true", "no second extension offered");
  check(JSON.stringify(sent) === JSON.stringify([["notes", { note: TYPED }], ["extension", { hours: 5, reason: TYPED }]]), `each command sent once, got ${JSON.stringify(sent)}`);
};
/** Nothing in the list or in a case past its limit says who takes part, and closing is not offered. */
const reviewLimit = async (page) => {
  await admin("/marketplace/result-confirmations")(page);
  await page.locator("main table a").nth(1).click();
  await page.locator('main [data-review-state="in_review"]').waitFor();
  await page.locator("main").getByText("سقف زمان بررسی گذشته است و مهلت تمدید نمی‌شود").waitFor();
  check((await page.locator("main").getByRole("button", { name: /بستن|لغو/ }).count()) === 0, "closing a case not offered");
};
/** D-352: the Super Admin sets one or two approvers. Every answer is SIMULATED. */
const APPROVAL_MODE = "**/api/identity/kyc/approval-mode";
const approvalMode = (stop) => async (page) => {
  let approvers = 1;
  let refused = false;
  const sent = [];
  await page.route(APPROVAL_MODE, (r) => {
    if (r.request().method() === "GET") return r.fulfill({ json: { modes: [{ process: "company_approval", approvers, isDefault: approvers === 1, history: approvers === 1 ? [] : [{ approvers, reason: TYPED, changedBy: "synthetic-operator", changedAt: at(0) }] }] } });
    sent.push(r.request().postDataJSON());
    if (stop === "unknown") return r.fulfill({ status: 504, json: { code: "COMMAND_OUTCOME_UNKNOWN" } });
    approvers = 2;
    if (stop === "unchanged") { refused = true; return r.fulfill({ status: 409, json: { code: "APPROVAL_MODE_UNCHANGED" } }); }
    return r.fulfill({ json: { process: "company_approval", approvers } });
  });
  await admin("/security/approvals")(page);
  const main = page.locator("main");
  await main.locator('[data-approvers="1"]').waitFor();
  await main.getByRole("button", { name: "تغییر به «دو نفر»" }).click();
  await main.getByText("دلیل تغییر را بنویسید.").waitFor();
  await main.getByLabel("دلیل تغییر").fill(TYPED);
  await main.getByRole("button", { name: "تغییر به «دو نفر»" }).click();
  await page.waitForFunction(() => document.activeElement?.tagName === "P" && document.activeElement.textContent.includes("هیچ مورد منتظری را تأیید یا رد نمی‌کند"));
  check(sent.length === 0, "nothing sent before the question");
  if (stop === "question") return;
  await main.getByRole("button", { name: "تغییر داده شود" }).dblclick();
  if (stop === "unknown") await page.getByText(/نتیجه.* مشخص نیست/).first().waitFor();
  else await main.locator('[data-approvers="2"]').waitFor();
  if (refused) await main.getByText(/همین مقدار از پیش ثبت شده است/).waitFor();
  check((await main.getByLabel("دلیل تغییر").inputValue()) === (stop === "sent" ? "" : TYPED), "the typed reason kept unless the change was recorded");
  check(JSON.stringify(sent) === JSON.stringify([{ process: "company_approval", approvers: 2, reason: TYPED }]), `one command, got ${JSON.stringify(sent)}`);
};
/** An answer that cannot be read for certain never shows a number of approvers. */
const approvalModeUnread = async (page) => {
  await page.route(APPROVAL_MODE, (r) => r.fulfill({ json: { modes: [{ process: "company_approval", approvers: 3, isDefault: false, history: [] }] } }));
  await admin("/security/approvals")(page);
  await page.getByText("وضعیت تازه خوانده نشد.").waitFor();
  check((await page.locator("[data-approvers]").count()) === 0, "no number of approvers");
};
/**
 * D-347: the legal documents. A small server in memory; every answer is SIMULATED and every text invented.
 * `lost`: a save is stored and its answer lost. `overtaken`: somebody else saves first.
 */
const PRIVACY_PAGE = "/identity/privacy-requests";
const PRIVACY_ID = "00000000-0000-4000-8000-0000000009f1";
/** One request from its arrival to its answer (D-350): a small server in memory, every answer SIMULATED. */
const adminPrivacy = (stop) => async (page) => {
  const endSessionWith = await endsWithCommand(page);
  let status = "received";
  const sent = [];
  const event = (state, answer = null, authorityCheck = null) => ({ status: state, operatorId: "synthetic-operator", answer, authorityCheck, at: at(0) });
  let events = [];
  await page.route(`**/api/privacy-requests/${PRIVACY_ID}**`, (r) => {
    if (r.request().method() === "GET") return r.fulfill({ json: { id: PRIVACY_ID, reference: "PR-SYNTHETIC1", type: "deletion", status, createdAt: at(-5), description: TYPED, userAccountId: "synthetic-person", events } });
    const step = new URL(r.request().url()).pathname.split("/").pop();
    const body = r.request().postDataJSON();
    sent.push([step, body]);
    if (step === "take") { status = "in_review"; events = [event("in_review")]; return r.fulfill({ json: { id: PRIVACY_ID, status } }); }
    if (stop === "signed-out") return endSessionWith(r);
    if (stop === "changed") { status = "declined"; events = [...events, event("declined", "پاسخ همکار (نمونه)")]; return r.fulfill({ status: 409, json: { code: "PRIVACY_REQUEST_CHANGED" } }); }
    if (stop === "unknown") return r.fulfill({ status: 504, json: { code: "COMMAND_OUTCOME_UNKNOWN" } });
    status = step === "answer" ? "answered" : "declined";
    events = [...events, event(status, body.answer, body.authorityCheck ?? null)];
    return r.fulfill({ json: { id: PRIVACY_ID, status } });
  });
  await admin(`${PRIVACY_PAGE}/${PRIVACY_ID}`)(page);
  const main = page.locator("main");
  const state = (name) => main.locator(`[data-privacy-status="${name}"]`).waitFor();
  await state("received");
  if (stop === "received") return;
  await main.getByRole("button", { name: "شروع بررسی", exact: true }).dblclick();
  await state("in_review");
  await main.getByRole("button", { name: "ثبت پاسخ", exact: true }).click();
  await main.getByText("نتیجه را انتخاب کنید.").waitFor();
  const refusal = stop === "declined";
  await main.locator("select").selectOption(refusal ? "decline" : "answer");
  const fields = main.locator("textarea");
  check((await fields.count()) === (refusal ? 1 : 2), "the check of the identity is asked for an answer only");
  await fields.first().fill(TYPED);
  if (!refusal) {
    await main.getByRole("button", { name: "ثبت پاسخ", exact: true }).click();
    await main.getByText("بنویسید هویت درخواست‌کننده چگونه بررسی شد.").waitFor();
    await fields.nth(1).fill(TYPED);
  }
  await main.getByRole("button", { name: "ثبت پاسخ", exact: true }).click();
  await page.waitForFunction(() => document.activeElement?.tagName === "P" && document.activeElement.textContent.includes("اطلاعاتی را نمی‌فرستد"));
  check(sent.length === 1, "nothing but the first step before the question");
  if (stop === "question") return;
  await main.getByRole("button", { name: "ثبت شود", exact: true }).dblclick();
  if (stop === "signed-out") return heldWithoutRecords(page, fields.first());
  if (stop === "unknown") await page.getByText(/نتیجه.* مشخص نیست/).first().waitFor();
  else await state(stop === "answered" ? "answered" : "declined");
  if (stop === "unknown") check((await fields.first().inputValue()) === TYPED && (await main.getByText("بررسی شروع شد.").count()) === 0, "the typed answer kept, and no success of an earlier step beside it");
  if (stop === "answered") await main.getByText("پاسخ ثبت شد").waitFor();
  if (stop === "changed") await main.getByText(/در این میان عوض شده و چیزی ثبت نشد/).waitFor();
  const wanted = refusal ? ["decline", { answer: TYPED }] : ["answer", { answer: TYPED, authorityCheck: TYPED }];
  check(JSON.stringify(sent) === JSON.stringify([["take", {}], wanted]), `each step sent once, got ${JSON.stringify(sent)}`);
};
/** Without the authority, and with a state this page does not know, no request is shown. */
const adminPrivacyUnread = async (page) => {
  await page.route("**/api/privacy-requests", (r) => r.fulfill({ json: { total: 1, requests: [{ id: PRIVACY_ID, reference: "PR-SYNTHETIC1", type: "deletion", status: "later", createdAt: at(-5) }] } }));
  await admin(PRIVACY_PAGE)(page);
  await page.getByText("اطلاعات تازه خوانده نشد.").waitFor();
  check((await page.locator("main table").count()) === 0, "no list");
};
const CATEGORY_PAGE = "/identity/category-corrections";
const CATEGORY_ID = "00000000-0000-4000-8000-0000000009c1";
/** One request to correct the account type (D-348): a small server in memory, every answer SIMULATED. */
const adminCategory = (stop) => async (page) => {
  const endSessionWith = await endsWithCommand(page);
  const sent = [];
  let status = "received";
  let moved = false;
  const event = (state, answer = null, evidenceCheck = null) => ({ status: state, operatorId: "synthetic-operator", answer, evidenceCheck, at: at(0) });
  let events = [];
  await page.route(`**/api/category-corrections/${CATEGORY_ID}**`, (r) => {
    if (r.request().method() === "GET") {
      return r.fulfill({ json: {
        id: CATEGORY_ID, reference: "CC-SYNTHETIC1", status, currentCategory: "iranian_individual", targetCategory: "non_iranian_individual", createdAt: at(-5), userAccountId: "synthetic-person",
        reason: TYPED, evidence: TYPED, details: { nationality: "DE" }, party: { restrictions: ["IDENTITY_REVOKED"], feeDebt: "FEE_DEBT_UNKNOWN" },
        cases: [{ id: "synthetic-case", caseKind: "iranian_individual_kyc", status: status === "approved" ? "closed" : "under_review" }], events,
        changes: moved ? [{ from: "iranian_individual", to: "non_iranian_individual", byRequest: false, at: at(0) }] : [],
      } });
    }
    const step = new URL(r.request().url()).pathname.split("/").pop();
    const body = r.request().postDataJSON();
    sent.push([step, body]);
    if (step === "take") { status = "in_review"; events = [event("in_review")]; return r.fulfill({ json: { id: CATEGORY_ID, status } }); }
    if (stop === "signed-out") return endSessionWith(r);
    if (stop === "moved") { moved = true; return r.fulfill({ status: 409, json: { code: "CATEGORY_CHANGED" } }); }
    if (stop === "iranian") return r.fulfill({ status: 409, json: { code: "IRANIAN_PATH_REQUIRED" } });
    if (stop === "changed") { status = "declined"; events = [...events, event("declined", "پاسخ همکار (نمونه)")]; return r.fulfill({ status: 409, json: { code: "CATEGORY_REQUEST_CHANGED" } }); }
    if (stop === "unknown") return r.fulfill({ status: 504, json: { code: "COMMAND_OUTCOME_UNKNOWN" } });
    status = step === "approve" ? "approved" : "declined";
    events = [...events, event(status, body.answer, body.evidenceCheck ?? null)];
    return r.fulfill({ json: { id: CATEGORY_ID, status } });
  });
  await admin(`${CATEGORY_PAGE}/${CATEGORY_ID}`)(page);
  const main = page.locator("main");
  const state = (name) => main.locator(`[data-category-status="${name}"]`).waitFor();
  const button = (name) => main.getByRole("button", { name, exact: true });
  await state("received");
  await main.getByText("وضعیت کارمزد خوانده نشد").waitFor();
  if (stop === "received") return;
  await button("شروع بررسی").dblclick();
  await state("in_review");
  await button("ثبت تصمیم").click();
  await main.getByText("نتیجه را انتخاب کنید.").waitFor();
  const refusal = stop === "declined";
  await main.locator("select").selectOption(refusal ? "decline" : "approve");
  const fields = main.locator("textarea");
  check((await fields.count()) === (refusal ? 1 : 2), "the check of the evidence is asked for an approval only");
  await fields.first().fill(TYPED);
  if (!refusal) {
    await button("ثبت تصمیم").click();
    await main.getByText("بنویسید کدام مدرک و چگونه بررسی شد.").waitFor();
    await fields.nth(1).fill(TYPED);
  }
  await button("ثبت تصمیم").click();
  const asked = refusal ? "نوع حساب عوض نمی‌شود" : "احراز هویت از ابتدا شروع می‌شود";
  await page.waitForFunction((text) => document.activeElement?.tagName === "P" && document.activeElement.textContent.includes(text), asked);
  check(sent.length === 1, "nothing but the first step before the question");
  if (stop === "question") return;
  await button(refusal ? "پذیرفته نشود" : "نوع حساب عوض شود").dblclick();
  if (stop === "signed-out") return heldWithoutRecords(page, fields.first());
  if (stop === "unknown") await page.getByText(/نتیجه.* مشخص نیست/).first().waitFor();
  else if (stop === "iranian") await main.getByText(/حساب او ایرانی می‌ماند/).waitFor();
  else if (stop === "moved") {
    // The account changed elsewhere: the page shows it at once, and the open request keeps its form.
    await main.getByText(/تأیید دوباره هم پذیرفته نمی‌شود/).waitFor();
    await main.getByText("تغییرهای قبلی نوع حساب").waitFor();
    await state("in_review");
  }
  else await state(stop === "approved" ? "approved" : "declined");
  if (stop === "unknown" || stop === "iranian" || stop === "moved") check((await fields.first().inputValue()) === TYPED, "the typed answer kept");
  if (stop === "unknown") check((await main.getByText("بررسی شروع شد.").count()) === 0, "no success of an earlier step beside an unknown outcome");
  if (stop === "approved") await main.getByText("نوع حساب عوض شد.").waitFor();
  if (stop === "changed") await main.getByText(/در این میان عوض شده و چیزی ثبت نشد/).waitFor();
  const wanted = refusal ? ["decline", { answer: TYPED }] : ["approve", { answer: TYPED, evidenceCheck: TYPED }];
  check(JSON.stringify(sent) === JSON.stringify([["take", {}], wanted]), `each step sent once, got ${JSON.stringify(sent)}`);
};
const EVIDENCE_PAGE = "/identity/evidence-policies";
/** The evidence policy for foreign persons and companies (D-318, D-356): a small server in memory, every answer SIMULATED. */
const evidencePolicy = (stop) => async (page) => {
  const endSessionWith = await endsWithCommand(page);
  const sent = [];
  const operator = "00000000-0000-4000-8000-0000000000a1";
  const passport = { partyType: "natural_person", scheme: "passport", issuingCountry: "DE", jurisdiction: "", issuingAuthority: "", characters: "letters_digits", minLength: 9, maxLength: 9, canEstablishParty: true };
  const registration = { partyType: "legal_entity", scheme: "company_registration", issuingCountry: "DE", jurisdiction: "DE", issuingAuthority: "SYNTHETIC_REGISTRY", characters: "letters_digits", minLength: 4, maxLength: 20, canEstablishParty: true };
  const written = (version, more) => ({
    version, status: "draft", isAuthor: true, preparedBy: operator, preparedAt: at(-30), changeNote: "شرح ساختگی این نسخه.", approvedBy: null, approvalReference: null, soleApproval: null,
    effectiveFrom: null, effectiveUntil: null, retiredBy: null, retireReason: null, rules: [passport, registration], ...more,
  });
  const inForce = { status: "approved", approvedBy: operator, approvalReference: "مرجع ساختگی", soleApproval: true, effectiveFrom: at(-20) };
  const onVersion = ["draft", "question", "approved", "second", "behind", "retired", "moved", "signed-out"].includes(stop);
  let versions = stop === "empty" || stop === "first" ? [] : [written(1, inForce)];
  if (onVersion && stop !== "retired") versions = [written(2), ...versions];
  if (stop === "behind") versions = [written(3), ...versions];
  const rights = { mayPrepare: true, mayApprove: true, approvesAlone: stop !== "second" };
  const head = ({ rules, ...entry }) => ({ ...entry, ruleCount: rules.length });
  await page.route(/\/api\/identity\/evidence-policies(\/|$)/, (r) => {
    const name = new URL(r.request().url()).pathname.split("/evidence-policies/")[1];
    if (r.request().method() === "GET") {
      if (name === undefined) return r.fulfill({ json: { ...rights, newest: versions[0]?.version ?? 0, inForce: versions.find((entry) => entry.status === "approved")?.version ?? null, versions: versions.map(head) } });
      const found = versions.find((entry) => String(entry.version) === name);
      return found ? r.fulfill({ json: { ...rights, ...head(found), rules: found.rules } }) : r.fulfill({ status: 404, json: { code: "EVIDENCE_POLICY_NOT_FOUND" } });
    }
    const body = r.request().postDataJSON();
    sent.push([name, body]);
    if (stop.endsWith("signed-out")) return endSessionWith(r);
    if (stop === "recorded") versions = [written(body.basedOn + 1, { rules: body.rules, changeNote: body.changeNote, preparedAt: at(0) }), ...versions];
    if (stop === "unknown" || stop === "recorded") return r.fulfill({ status: 504, json: { code: "COMMAND_OUTCOME_UNKNOWN" } });
    if ((stop === "overtaken" && sent.length === 1) || stop === "moved") {
      versions = [written((versions[0]?.version ?? 0) + 1, { isAuthor: false }), ...versions];
      return r.fulfill({ status: 409, json: { code: "EVIDENCE_POLICY_CHANGED" } });
    }
    const end = (why) => (entry) => (entry.status === "approved" ? { ...entry, status: "retired", effectiveUntil: at(0), retiredBy: operator, retireReason: why } : entry);
    if (name === "prepare") versions = [written(body.basedOn + 1, { rules: body.rules, changeNote: body.changeNote, preparedAt: at(0) }), ...versions];
    else if (name === "retire") versions = versions.map(end(body.reason));
    else versions = versions.map(end(`Replaced by version ${body.version}`)).map((entry) => (entry.version === body.version ? { ...entry, ...inForce, approvalReference: body.approvalReference, effectiveFrom: at(0) } : entry));
    return r.fulfill({ json: { version: versions[0].version, status: versions[0].status } });
  });
  const main = page.locator("main");
  const button = (name) => main.getByRole("button", { name, exact: true });
  const asked = (text) => page.waitForFunction((words) => document.activeElement?.tagName === "P" && document.activeElement.textContent.includes(words), text);
  const sentOnly = (...wanted) => check(JSON.stringify(sent) === JSON.stringify(wanted), `exactly these commands, got ${JSON.stringify(sent)}`);
  const typed = main.locator("textarea:visible");

  if (onVersion) {
    const retire = stop === "retired";
    await admin(`${EVIDENCE_PAGE}/${retire ? 1 : 2}`)(page);
    const state = (name) => main.locator(`[data-evidence-state="${name}"]`).waitFor();
    await state(retire ? "in-force" : stop === "behind" ? "overtaken" : "draft");
    if (stop === "second" || stop === "behind") {
      await main.getByText(stop === "second" ? /تأیید آن با شخص دیگری است/ : /این نسخه دیگر تأیید نمی‌شود/).waitFor();
      check((await typed.count()) === 0, "no form for a decision that is not open to this operator");
      return;
    }
    await button(retire ? "پایان دادن به این نسخه" : "تأیید این نسخه").click();
    await main.getByText(retire ? "دلیل را بنویسید." : "مرجع تأیید را بنویسید.").waitFor();
    if (stop === "draft") return;
    await typed.fill(TYPED);
    await button(retire ? "پایان دادن به این نسخه" : "تأیید این نسخه").click();
    await asked(retire ? "اجرای این نسخه پایان یابد؟" : "این نسخه تأیید و اجرا شود؟");
    check(sent.length === 0, "nothing sent before the question");
    if (stop === "question") return;
    await button(retire ? "پایان داده شود" : "تأیید و اجرا شود").dblclick();
    if (stop === "signed-out") return heldWithoutRecords(page, typed);
    await main.getByText(stop === "moved" ? /نسخهٔ دیگری تهیه شده است و چیزی ثبت نشد/ : retire ? "اجرای این نسخه پایان یافت." : "نسخه تأیید شد و اکنون در حال اجراست.").waitFor();
    await state(retire ? "ended" : stop === "moved" ? "overtaken" : "in-force");
    return sentOnly(retire ? ["retire", { version: 1, reason: TYPED }] : ["approve", { version: 2, approvalReference: TYPED }]);
  }

  if (stop === "empty") {
    await admin(EVIDENCE_PAGE)(page);
    await main.getByText("هنوز نسخه‌ای تهیه نشده است.").waitFor();
    return main.locator('[data-in-force="none"]').waitFor();
  }
  await admin(`${EVIDENCE_PAGE}?tab=prepare`)(page);
  const draft = main.locator("[data-evidence-draft]");
  await draft.waitFor();
  check((await button("ثبت نسخه").count()) === 1, "the draft can be sent");
  if (stop === "first") {
    await button("ثبت نسخه").click();
    await main.getByText("نسخه دست‌کم یک قاعده می‌خواهد.").waitFor();
  }
  await button("افزودن قاعده").click();
  const form = main.locator("[data-evidence-rule]");
  await form.getByRole("heading", { name: "قاعدهٔ تازه" }).waitFor();
  check(await button("ثبت نسخه").isDisabled(), "a version is not sent beside an open rule");
  await button("گذاشتن در پیش‌نویس").click();
  await form.getByText("کشور صادرکننده را انتخاب کنید.").waitFor();
  const party = form.locator("select").nth(0);
  await party.selectOption("legal_entity");
  await form.locator("select").nth(2).selectOption("FR");
  const [jurisdiction, authority, least, most] = [0, 1, 2, 3].map((n) => form.locator('input:not([type="checkbox"])').nth(n));
  await jurisdiction.fill("DE");
  await authority.fill("synthetic_registry");
  await form.locator("select").nth(3).selectOption("digits");
  await least.fill("۹");
  await most.fill("۸");
  await button("گذاشتن در پیش‌نویس").click();
  await form.getByText(/با کد همین کشور شروع شود/).waitFor();
  await form.getByText("از کمترین طول کوچک‌تر است.").waitFor();
  if (stop === "rule") return;
  await jurisdiction.fill("fr");
  await most.fill("۹");
  await button("گذاشتن در پیش‌نویس").click();
  await form.waitFor({ state: "detached" });
  const added = { ...registration, issuingCountry: "FR", jurisdiction: "FR", characters: "digits", minLength: 9, maxLength: 9, canEstablishParty: false };
  let rules = stop === "first" ? [added] : [added, passport, registration];
  if (stop !== "first") {
    await asked("اکنون ۳ قاعده دارد");
    await button("حذف گذرنامه، آلمان").click();
    await asked("اکنون ۲ قاعده دارد");
    rules = [added, registration];
  }
  await button("ثبت نسخه").click();
  await main.getByText("بنویسید این نسخه چه چیزی را و چرا عوض می‌کند.").waitFor();
  await typed.fill(TYPED);
  await button("ثبت نسخه").click();
  await asked(stop === "first" ? "نسخهٔ ۱ با ۱ قاعده ثبت شود؟" : "نسخهٔ ۲ با ۲ قاعده ثبت شود؟");
  check(sent.length === 0, "nothing sent before the question");
  if (stop === "prepare") return;
  await button("نسخه ثبت شود").dblclick();
  const first = ["prepare", { basedOn: stop === "first" ? 0 : 1, rules, changeNote: TYPED }];
  if (stop === "prepare-signed-out") return heldWithoutRecords(page, typed);
  if (stop === "unknown" || stop === "recorded") {
    await page.getByText(/نتیجه.* مشخص نیست/).first().waitFor();
    check((await typed.inputValue()) === TYPED, "the typed text kept");
    if (stop === "recorded") {
      // It was recorded after all: the operator's own version is not called somebody else's changes.
      await main.getByText(/نسخهٔ ۲ به نام خودتان ثبت شده است/).waitFor();
      check((await main.getByText(/تغییرهای آن در پیش‌نویس شما نیست/).count()) === 0, "no missing changes of somebody else");
    }
    return sentOnly(first);
  }
  if (stop === "overtaken") {
    // Somebody else's version is never passed over silently: sending waits for a choice.
    await main.getByText(/تغییرهای آن در پیش‌نویس شما نیست/).waitFor();
    check((await typed.inputValue()) === TYPED && (await button("ثبت نسخه").isDisabled()), "the draft kept, and not sent again by itself");
    sentOnly(first);
    await button("ادامه با پیش‌نویس خودم").click();
    // Going on does not bring the other version's changes in: the true start and the warning stay.
    await asked("این پیش‌نویس از قاعده‌های نسخهٔ ۱ شروع شده است.");
    await main.getByText("پس از شروع این پیش‌نویس، نسخهٔ ۲ تهیه شده است. تغییرهای آن در پیش‌نویس شما نیست.").waitFor();
    check((await button("ادامه با پیش‌نویس خودم").count()) === 0, "the choice made once");
    await button("ثبت نسخه").click();
    await asked("نسخهٔ ۳ با ۲ قاعده ثبت شود؟");
    await main.getByText(/تغییرهای نسخهٔ ۲ در آن نیست/).waitFor();
    return sentOnly(first);
  }
  await main.getByText(/به‌صورت پیش‌نویس ثبت شد/).waitFor();
  await main.locator("table:visible").getByText("پیش‌نویس", { exact: true }).waitFor();
  check(!page.url().includes("tab=prepare"), "the list is open again");
  sentOnly(first);
};
const evidenceNotAllowed = async (page) => {
  let reads = 0;
  await page.route(/\/api\/identity\/evidence-policies/, (r) => { reads += 1; return r.fulfill({ status: 403, json: { code: "FORBIDDEN" } }); });
  await page.route("**/api/auth/me", async (r) => { const me = await (await r.fetch()).json(); return r.fulfill({ json: { ...me, permissions: me.permissions.filter((key) => !key.startsWith("kyc:evidence_policy:")) } }); });
  await admin(EVIDENCE_PAGE)(page);
  await page.locator("main").getByText("مجوز دیدن این بخش برای حساب شما ثبت نشده است.").first().waitFor();
  check(reads === 0 && (await page.locator(RECORDS).count()) === 0, "no list and no request for it");
};
const TEST_PAGE = "/identity/test-accounts";
const TEST_ENTRY = "00000000-0000-4000-8000-0000000009e9";
/** The list of test accounts (D-362): a small server in memory, every answer SIMULATED. */
const testAccounts = (stop) => async (page) => {
  const endSessionWith = await endsWithCommand(page);
  const sent = [];
  const operator = "00000000-0000-4000-8000-0000000000a1";
  const fresh = (id, reason) => ({
    id, userAccountId: "00000000-0000-4000-8000-000000000101", reason, current: true, addedBy: operator, addedAt: at(-2), endsAt: at(166),
    testVerifiedBy: null, testVerifiedAt: null, testVerifyReason: null, endedBy: null, endedAt: null, endReason: null,
  });
  const adds = ["empty", "add", "added", "refused", "add-signed-out"].includes(stop);
  let entries = adds ? [] : [fresh(TEST_ENTRY, "شرکت‌کنندهٔ ساختگی.")];
  await page.route(/\/api\/identity\/test-accounts(\/|$)/, (r) => {
    if (r.request().method() === "GET") return r.fulfill({ json: { open: stop !== "closed", maxDays: 30, entries } });
    const step = new URL(r.request().url()).pathname.split("/test-accounts")[1];
    const body = r.request().postDataJSON();
    sent.push([step, body]);
    if (stop.endsWith("signed-out")) return endSessionWith(r);
    if (stop === "refused") return r.fulfill({ status: 409, json: { code: "TEST_ACCOUNT_REFUSED" } });
    if (stop === "unknown") return r.fulfill({ status: 504, json: { code: "COMMAND_OUTCOME_UNKNOWN" } });
    const ending = { endedBy: operator, endedAt: at(0), endReason: body.reason, current: false };
    if (stop === "changed") { entries = [{ ...entries[0], ...ending }]; return r.fulfill({ status: 409, json: { code: "TEST_ACCOUNT_ENDED" } }); }
    if (step === "") entries = [fresh(TEST_ENTRY, body.reason)];
    else entries = [{ ...entries[0], ...(step.endsWith("/verify") ? { testVerifiedBy: operator, testVerifiedAt: at(0), testVerifyReason: body.reason } : ending) }];
    return r.fulfill({ json: entries[0] });
  });
  const main = page.locator("main");
  const button = (name) => main.getByRole("button", { name, exact: true });
  const asked = (text) => page.waitForFunction((words) => document.activeElement?.tagName === "P" && document.activeElement.textContent.includes(words), text);
  if (adds) {
    await admin(stop === "empty" ? TEST_PAGE : `${TEST_PAGE}?tab=add`)(page);
    if (stop === "empty") return main.getByText("حساب آزمایشی جاری وجود ندارد.").waitFor();
    await button("افزودن حساب").click();
    await main.getByText("شناسهٔ کامل حساب را وارد کنید؛ ۳۶ نویسه با خط تیره.").waitFor();
    const account = "00000000-0000-4000-8000-000000000101";
    await main.locator('[role="tabpanel"]:visible input').fill(account);
    await main.locator('[role="tabpanel"]:visible textarea').fill(TYPED);
    await button("افزودن حساب").click();
    await asked("برای ۷ روز آزمایشی شود؟");
    check(sent.length === 0, "nothing sent before the question");
    if (stop === "add") return;
    await button("آزمایشی شود").dblclick();
    if (stop === "add-signed-out") {
      const typed = main.locator('[role="tabpanel"]:visible textarea');
      await page.locator('[data-command-hold="signed_out"]').waitFor();
      await recordsHidden(page);
      check((await typed.inputValue()) === TYPED, "the typed reason kept");
      return;
    }
    if (stop === "refused") {
      await main.getByText(/ایمیل‌های آزمایشی این سرور نیست، یا/).waitFor();
      check((await main.locator('[role="tabpanel"]:visible textarea').inputValue()) === TYPED, "the typed reason kept");
    } else {
      await main.getByText(/به فهرست آزمایشی اضافه شد/).waitFor();
      await main.locator("table").waitFor();
      check(!page.url().includes("tab=add"), "the list is open again");
    }
    check(JSON.stringify(sent) === JSON.stringify([["", { userAccountId: account, days: 7, reason: TYPED }]]), `sent once, got ${JSON.stringify(sent)}`);
    return;
  }
  await admin(`${TEST_PAGE}/${TEST_ENTRY}`)(page);
  const state = (name) => main.locator(`[data-test-account="${name}"]`).waitFor();
  await state("listed");
  if (stop === "closed") {
    await main.getByText(/روی این سرور بسته است/).waitFor();
    check((await button("ثبت تأیید آزمایشی").count()) === 0 && (await button("پایان دادن به این مورد").count()) === 1, "on a closed server an entry can only be ended");
    return;
  }
  if (stop === "listed") return;
  const end = stop === "ended";
  const sheet = main.locator("section", { has: page.getByRole("heading", { name: end ? "پایان دادن" : "تأیید آزمایشی", exact: true }) });
  await sheet.locator("textarea").fill(TYPED);
  await button(end ? "پایان دادن به این مورد" : "ثبت تأیید آزمایشی").click();
  await asked(end ? "پایان داده شود؟" : "تأیید آزمایشی این حساب ثبت شود؟");
  check(sent.length === 0, "nothing sent before the question");
  if (stop === "question") return;
  await button(end ? "پایان داده شود" : "تأیید آزمایشی ثبت شود").dblclick();
  if (stop === "signed-out") return heldWithoutRecords(page, sheet.locator("textarea"));
  if (stop === "unknown") {
    await page.getByText(/نتیجه.* مشخص نیست/).first().waitFor();
    check((await sheet.locator("textarea").inputValue()) === TYPED, "the typed reason kept");
  } else await state(stop === "verified" ? "verified" : "ended");
  if (stop === "changed") await main.getByText(/پیش‌تر پایان یافته است/).waitFor();
  check(JSON.stringify(sent) === JSON.stringify([[`/${TEST_ENTRY}/${end ? "end" : "verify"}`, { reason: TYPED }]]), `sent once, got ${JSON.stringify(sent)}`);
};
/** Another operator who opens the address gets one sentence, and the list is not asked for. */
const testAccountsNotAllowed = async (page) => {
  let reads = 0;
  await page.route(/\/api\/identity\/test-accounts/, (r) => { reads += 1; return r.fulfill({ status: 403, json: { code: "SUPER_ADMIN_ONLY" } }); });
  await page.route("**/api/auth/me", async (r) => r.fulfill({ json: { ...(await (await r.fetch()).json()), isSuperAdmin: false } }));
  await admin(TEST_PAGE)(page);
  await page.locator("main").getByText("این بخش فقط برای مدیر ارشد است.").first().waitFor();
  check(reads === 0 && (await page.locator(RECORDS).count()) === 0, "no list and no request for it");
};
const IDENTITY_TEST_PAGE = "/identity/identity-tests";
/** The limited time for one person's identity check: a small server in memory, every answer SIMULATED. No provider is asked. */
const identityTests = (stop) => async (page) => {
  const endSessionWith = await endsWithCommand(page);
  const sent = [];
  const operator = "00000000-0000-4000-8000-0000000000a1";
  const account = "00000000-0000-4000-8000-000000000101";
  const id = "00000000-0000-4000-8000-0000000009f1";
  const fresh = (reason, costApproval) => ({
    id, userAccountId: account, reason, costApproval, current: true, openedBy: operator, openedAt: at(-1), endsAt: at(1), endedBy: null, endedAt: null, endReason: null, asked: [{ step: "mobile_match", at: at(-0.5) }],
  });
  const opens = ["empty", "open", "opened", "refused", "off", "open-signed-out", "open-unknown"].includes(stop);
  let entries = opens ? [] : [fresh("دلیل ساختگی.", "تأیید ساختگی")];
  const over = { current: false, endedBy: operator, endedAt: at(-1), endReason: "پایان ساختگی." };
  if (stop === "signed-out") entries.push({ ...entries[0], id: "00000000-0000-4000-8000-0000000009f2", ...over });
  // `expired`: nothing ends before the first look is over; then one answer names an end that is near, and the next is after it.
  let ends = null;
  await page.route(/\/api\/identity\/identity-tests(\/|$)/, (r) => {
    if (r.request().method() === "GET" && ends !== null) {
      entries = [{ ...entries[0], endsAt: new Date(ends || Date.now() + 1500).toISOString(), current: ends === 0 }];
      ends ||= Date.now() + 1500;
    }
    if (r.request().method() === "GET") return r.fulfill({ json: { open: !["off", "closed"].includes(stop), maxHours: 24, steps: ["mobile_match", "identity_video", "identity_inquiry"], entries } });
    const body = r.request().postDataJSON();
    const step = new URL(r.request().url()).pathname.split("/identity-tests")[1];
    sent.push([step, body]);
    if (stop.endsWith("signed-out")) return endSessionWith(r);
    if (stop === "refused") return r.fulfill({ status: 409, json: { code: "IDENTITY_TEST_NO_SMS" } });
    if (stop === "unknown") return r.fulfill({ status: 504, json: { code: "COMMAND_OUTCOME_UNKNOWN" } });
    if (step === "") entries = [{ ...fresh(body.reason, body.costApproval), asked: [] }];
    if (stop === "open-unknown") return r.fulfill({ status: 504, json: { code: "COMMAND_OUTCOME_UNKNOWN" } });
    if (step !== "") entries = [{ ...entries[0], current: false, endedBy: operator, endedAt: at(0), endReason: body.reason }];
    return stop === "changed" ? r.fulfill({ status: 409, json: { code: "IDENTITY_TEST_ENDED" } }) : r.fulfill({ json: entries[0] });
  });
  const main = page.locator("main");
  const panel = main.locator('[role="tabpanel"]:visible');
  const button = (name) => main.getByRole("button", { name, exact: true });
  const asked = (text) => page.waitForFunction((words) => document.activeElement?.tagName === "P" && document.activeElement.textContent.includes(words), text);
  const state = (name) => main.locator(`[data-identity-test="${name}"]`).waitFor();
  if (opens) {
    await admin(stop === "empty" ? IDENTITY_TEST_PAGE : `${IDENTITY_TEST_PAGE}?tab=open`)(page);
    await state("none");
    if (stop === "empty") return main.getByText("نوبتی باز نیست.").waitFor();
    if (stop === "off") {
      await panel.getByText(/نوبتی باز نمی‌شود/).waitFor();
      return check((await panel.locator("input, textarea").count()) === 0, "no form while it is switched off");
    }
    await button("باز کردن نوبت").click();
    await panel.getByText("محل تأیید هزینه را بنویسید.").waitFor();
    check(sent.length === 0, "nothing sent without its texts");
    await panel.locator("input").nth(0).fill(account);
    await panel.locator("input").nth(1).fill("تأیید ساختگی");
    await panel.locator("textarea").fill(TYPED);
    await button("باز کردن نوبت").click();
    await asked("برای ۲ ساعت باز شود؟");
    check(sent.length === 0, "nothing sent before the question");
    if (stop === "open") return;
    await button("باز شود").dblclick();
    if (stop === "open-signed-out") {
      await page.locator('[data-command-hold="signed_out"]').waitFor();
      await recordsHidden(page);
      return check((await panel.locator("textarea").inputValue()) === TYPED, "the typed reason kept");
    }
    if (stop === "open-unknown") {
      // It was recorded although no answer came: the form says so and leads to it, and offers no second opening.
      await panel.getByText(/برای همین حساب اکنون یک نوبت باز است/).waitFor();
      check((await panel.locator("textarea").inputValue()) === TYPED && (await button("باز کردن نوبت").count()) === 0, "the typed reason kept, and no second opening");
      await button("دیدن نوبت جاری").click();
      await panel.getByText("پرسیده نشده", { exact: true }).first().waitFor();
    } else if (stop === "refused") {
      await panel.getByText(/به آن پیامک نمی‌فرستد/).waitFor();
      check((await panel.locator("textarea").inputValue()) === TYPED, "the typed reason kept");
    } else {
      await main.getByText(/نوبت باز شد/).waitFor();
      await state("current");
      await panel.getByText("پرسیده نشده", { exact: true }).first().waitFor();
      check(!page.url().includes("tab=open") && (await panel.getByText("پرسیده نشده", { exact: true }).count()) === 3, "the new entry, with nothing asked");
    }
    return check(JSON.stringify(sent) === JSON.stringify([["", { userAccountId: account, hours: 2, costApproval: "تأیید ساختگی", reason: TYPED }]]), `sent once, got ${JSON.stringify(sent)}`);
  }
  await admin(IDENTITY_TEST_PAGE)(page);
  await state("current");
  check((await panel.getByText(/^پرسیده شد، /).count()) === 1 && (await panel.getByText("پرسیده نشده", { exact: true }).count()) === 2, "which step was asked");
  await panel.getByText(/خوانده شده است/).waitFor();
  if (stop === "expired") {
    ends = 0;
    await button("خواندن وضعیت تازه").click();
    await state("none");
    return main.getByText("نوبتی باز نیست.").waitFor();
  }
  if (stop === "returned") {
    entries = [{ ...entries[0], asked: [...entries[0].asked, { step: "identity_video", at: at(0) }] }];
    await page.waitForFunction(() => {
      window.dispatchEvent(new Event("focus"));
      return [...document.querySelectorAll("main li")].filter((item) => item.textContent.includes("پرسیده شد،")).length === 2;
    }, undefined, { polling: 500 });
    return;
  }
  if (stop === "signed-out") check((await main.locator("details").count()) === 1, "an ended entry to hide");
  if (stop === "running") {
    await main.getByRole("tab", { name: /باز کردن نوبت/ }).click();
    await panel.getByText(/یک نوبت باز است/).waitFor();
    return check((await panel.locator("input, textarea").count()) === 0, "no second entry beside an open one");
  }
  if (stop === "closed") await main.getByText(/روی این سرور خاموش است/).first().waitFor();
  await panel.locator("textarea").fill(TYPED);
  await button("بستن این نوبت").click();
  await asked("این نوبت بسته شود؟");
  check(sent.length === 0, "nothing sent before the question");
  if (stop === "question" || stop === "closed") return;
  await button("بسته شود").dblclick();
  if (stop === "signed-out") return heldWithoutRecords(page, panel.locator("textarea"));
  if (stop === "unknown") {
    await page.getByText(/نتیجه.* مشخص نیست/).first().waitFor();
    check((await panel.locator("textarea").inputValue()) === TYPED, "the typed reason kept");
  } else {
    await state("none");
    await main.getByText(stop === "changed" ? /پیش‌تر پایان یافته است/ : "نوبت بسته شد.").waitFor();
  }
  check(JSON.stringify(sent) === JSON.stringify([[`/${id}/end`, { reason: TYPED }]]), `sent once, got ${JSON.stringify(sent)}`);
};
const identityTestsEnded = async (page) => {
  await admin(`${IDENTITY_TEST_PAGE}?tab=ended`)(page);
  const entry = page.locator("main details:visible").first();
  await entry.locator("summary").click();
  await entry.getByText("پایان آزمون ساختگی.").waitFor();
  check((await page.locator("main details:visible").count()) === 2, "both ended entries");
};
/** Another operator who opens the address gets one sentence, and the list is not asked for. */
const identityTestsNotAllowed = async (page) => {
  let reads = 0;
  await page.route(/\/api\/identity\/identity-tests/, (r) => { reads += 1; return r.fulfill({ status: 403, json: { code: "SUPER_ADMIN_ONLY" } }); });
  await page.route("**/api/auth/me", async (r) => r.fulfill({ json: { ...(await (await r.fetch()).json()), isSuperAdmin: false } }));
  await admin(IDENTITY_TEST_PAGE)(page);
  await page.locator("main").getByText("این بخش فقط برای مدیر ارشد است.").first().waitFor();
  check(reads === 0 && (await page.locator(RECORDS).count()) === 0, "no list and no request for it");
};
const DEAD_PAGE = "/system/dead-letters";
/** Events that a service could not apply, and one applied again in two steps: a small server in memory, every answer SIMULATED. */
const deadLetters = (stop) => async (page) => {
  const endSessionWith = await endsWithCommand(page);
  const sent = [];
  let queueReads = 0;
  const event = { eventId: "00000000-0000-4000-8000-0000000009d1", eventType: "competition.closed_no_winner", aggregateId: OPPORTUNITY, eventTime: at(-5), sha256: "a".repeat(64) };
  const letter = { ...event, deadAt: at(-4), deadReason: "delivery_limit", copies: 1, refusal: stop === "not-checked" ? "DEAD_LETTER_NOT_CHECKED" : null };
  const financial = { ...letter, eventId: "00000000-0000-4000-8000-0000000009d2", eventType: "payment.confirmed", sha256: "b".repeat(64), refusal: "DEAD_LETTER_FINANCIAL" };
  const id = "00000000-0000-4000-8000-0000000009b1";
  const request = (reason) => ({
    ...event, commandId: id, reason, requestedBy: "00000000-0000-4000-8000-0000000000a1", requestedAt: at(0), confirmBy: at(0.25), confirmedAt: null, state: "requested", endedAt: null, removed: false,
  });
  let letters = stop === "empty" ? [] : [letter, financial];
  // `again`: an earlier run of the same event has no known end.
  let commands = stop === "again" ? [{ ...request("دلیل پیشین ساختگی."), commandId: "00000000-0000-4000-8000-0000000009b2", requestedAt: at(-1), confirmBy: at(-0.75), confirmedAt: at(-0.9), state: "unknown" }] : [];
  let waitingReads = 0;
  const ended = (state, removed) => { commands = [{ ...commands[0], confirmedAt: at(0), endedAt: state === "unknown" ? null : at(0), state, removed }]; if (removed) letters = [financial]; };
  const refusedWith = (r, status, code) => r.fulfill({ status, json: { code } });
  await page.route(/\/api\/marketplace\/dead-letters(\/|\?|$)/, (r) => {
    const url = new URL(r.request().url());
    const step = url.pathname.split("/dead-letters")[1];
    check(url.searchParams.get("service") === "opportunity", "the service named in every call");
    if (r.request().method() === "GET") {
      if (step === "/commands") {
        // `deadline`: only the page's own reading at the deadline can be the second one of the waiting request.
        if (stop === "deadline" && commands.length > 0 && (waitingReads += 1) === 2) commands = [{ ...commands[0], state: "expired" }];
        return r.fulfill({ json: { open: stop !== "closed", commands } });
      }
      queueReads += 1;
      if (stop === "unknown-busy" && sent.length > 1) return refusedWith(r, 409, "DEAD_LETTERS_BUSY");
      return stop === "busy" && queueReads === 1 ? refusedWith(r, 409, "DEAD_LETTERS_BUSY") : r.fulfill({ json: { queue: "synthetic", readAt: at(0), letters } });
    }
    const body = r.request().postDataJSON();
    sent.push([step, body]);
    if (step === "/commands") {
      if (stop === "signed-out") return endSessionWith(r);
      if (stop === "changed") { letters = [financial]; return refusedWith(r, 409, "DEAD_LETTER_CHANGED"); }
      commands = [{ ...request(body.reason), ...(stop === "deadline" ? { confirmBy: new Date(Date.now() + 1000).toISOString() } : {}) }, ...commands];
      return stop === "request-unknown" ? refusedWith(r, 504, "COMMAND_OUTCOME_UNKNOWN") : r.fulfill({ json: commands[0] });
    }
    if (stop === "confirm-signed-out") return endSessionWith(r);
    if (stop === "expired") { commands = [{ ...commands[0], state: "expired" }]; return refusedWith(r, 409, "DEAD_LETTER_COMMAND_EXPIRED"); }
    if (stop === "not-applied") { ended("refused", false); return refusedWith(r, 409, "DEAD_LETTER_NOT_APPLIED"); }
    if (stop === "of-another") return refusedWith(r, 409, "DEAD_LETTER_COMMAND_OF_ANOTHER");
    if (stop === "unknown-busy") { ended("unknown", false); return refusedWith(r, 504, "COMMAND_OUTCOME_UNKNOWN"); }
    if (stop === "unknown") { ended("unknown", false); return refusedWith(r, 503, "DEAD_LETTER_OUTCOME_UNKNOWN"); }
    ended({ already: "already_applied", "no-effect": "no_effect" }[stop] ?? "applied", stop !== "stays");
    return r.fulfill({ json: commands[0] });
  });
  const main = page.locator("main");
  const panel = main.locator('[role="tabpanel"]:visible');
  const button = (name) => main.getByRole("button", { name, exact: true });
  await admin(DEAD_PAGE)(page);
  await main.locator(`[data-replay="${stop === "closed" ? "closed" : "open"}"]`).waitFor();
  if (stop === "closed") {
    await main.getByText(/روی این سرور خاموش است/).first().waitFor();
    return check(queueReads === 0 && (await panel.locator("details, textarea").count()) === 0, "a closed server's queue is not read");
  }
  if (stop === "empty") return main.getByText("رویداد ناموفقی در صف نیست.").waitFor();
  if (stop === "busy") {
    await main.getByText(/همین حالا مشغول است و خوانده نشد/).waitFor();
    return check(queueReads === 1, "a busy queue is not asked again by itself");
  }
  const entries = panel.locator("details");
  await entries.nth(1).locator("summary").click();
  await entries.nth(1).getByText("رویداد مالی هرگز دوباره اجرا نمی‌شود.").waitFor();
  check((await entries.nth(1).getByRole("button").count()) === 0, "no way to apply a financial event again");
  await entries.nth(0).locator("summary").click();
  if (stop === "not-checked") {
    await entries.nth(0).getByText(/اکنون نمی‌توان بررسی کرد/).waitFor();
    return check((await entries.nth(0).getByRole("button").count()) === 0, "nothing to choose while it could not be checked");
  }
  await button("انتخاب این رویداد").click();
  await page.waitForFunction(() => document.activeElement?.tagName === "P" && document.activeElement.textContent.includes("پایان رقابت بدون برنده"));
  await panel.locator("textarea").fill("کوتاه");
  await button("ثبت درخواست").click();
  await panel.getByText("دلیل را در ۱۰ تا ۲۰۰۰ نویسه بنویسید.").waitFor();
  check(sent.length === 0, "nothing sent with a short reason");
  await panel.locator("textarea").fill(TYPED);
  if (stop === "form") return;
  await button("ثبت درخواست").dblclick();
  const first = ["/commands", { eventId: event.eventId, sha256: event.sha256, reason: TYPED }];
  if (stop === "signed-out") return heldWithoutRecords(page, panel.locator("textarea"));
  if (stop === "changed") {
    await main.getByText(/دیگر به شکلی که دیده بودید در صف نیست/).waitFor();
    await panel.getByText(/دیگر به همان شکل در صف نیست/).waitFor();
    check((await panel.locator("textarea").inputValue()) === TYPED && (await button("ثبت درخواست").count()) === 0, "the typed reason kept, and nothing to send");
    return check(JSON.stringify(sent) === JSON.stringify([first]), `sent once, got ${JSON.stringify(sent)}`);
  }
  if (stop === "request-unknown") {
    // It was recorded although no answer came: the form says so, leads to it and offers no second one.
    await panel.getByText(/یک درخواست منتظر تأیید است/).waitFor();
    check((await panel.locator("textarea").inputValue()) === TYPED && (await button("ثبت درخواست").count()) === 0, "the typed reason kept, and no second request");
    return check(JSON.stringify(sent) === JSON.stringify([first]), `sent once, got ${JSON.stringify(sent)}`);
  }
  if (stop === "deadline") {
    // Nobody does anything: the page reads the requests once more when the time to confirm is over.
    await panel.locator("summary").getByText("مهلت تأیید گذشت", { exact: true }).waitFor();
    return check(waitingReads === 2 && queueReads === 1 && (await button("تأیید و اجرا").count()) === 0, "one reading at the deadline, and none of the queue");
  }
  await button("تأیید و اجرا").waitFor();
  await main.getByText(/هنوز چیزی اجرا نشده است/).first().waitFor();
  check(page.url().includes("tab=requests") && sent.length === 1, "the request waits for its confirmation");
  if (stop === "again") await panel.getByText(/نتیجهٔ اجرای پیشین این رویداد روشن نیست/).first().waitFor();
  if (stop === "asked" || stop === "again") return;
  await button("تأیید و اجرا").dblclick();
  if (stop === "confirm-signed-out") {
    await page.locator('[data-command-hold="signed_out"]').waitFor();
    await recordsHidden(page);
  } else if (stop === "of-another") {
    await panel.getByText(/فقط همان کسی که درخواست را ثبت کرده/).waitFor();
  } else if (stop === "unknown-busy") {
    // The answer was lost and the service may still be at work: a busy queue is no proof that nothing was applied.
    await panel.locator("summary").getByText("نتیجه نامشخص", { exact: true }).waitFor();
    await main.getByRole("tab", { name: /^رویدادها/ }).click();
    await panel.getByText(/همین حالا مشغول است و خوانده نشد/).waitFor();
    await panel.getByText(/نتیجهٔ اجرای پیشین این رویداد روشن نیست/).first().waitFor();
    // The line under the title says what the page lists («… اجرا نکرده است»), so only a sentence about a run counts here.
    check(!/چیزی (را )?(اجرا|عوض) (نشد|نکرد)|رویداد (دوباره )?اجرا نشد|چیزی در \S+ عوض نشد/.test(await main.innerText()), "no word that nothing was applied");
  } else {
    const state = { applied: "اجرا شد", stays: "اجرا شد", already: "پیش‌تر اجرا شده بود", "no-effect": "بی‌اثر بود", "not-applied": "اجرا نشد", expired: "مهلت تأیید گذشت", unknown: "نتیجه نامشخص" }[stop];
    await panel.locator("summary").getByText(state, { exact: true }).waitFor();
    if (stop === "unknown") await page.getByText(/نتیجه.* مشخص نیست/).first().waitFor();
    await panel.locator("summary").click();
    await panel.getByText({
      applied: /پیام از صف برداشته شد/, stays: /پیام هنوز در صف است/, already: /رویداد دوباره اجرا نشد/, "no-effect": /چیزی در فرصت عوض نشد/, "not-applied": /پیام در صف مانده است/, expired: /درخواست تازه‌ای لازم است/, unknown: /وضعیت فرصت را ببینید/,
    }[stop]).waitFor();
    check((await button("تأیید و اجرا").count()) === 0, "it cannot be confirmed again");
    if (stop === "unknown") {
      // The queue answers as before: the event looks as if it could be applied again, and the page still says where to look first.
      check(queueReads > 1, "the queue read again after the unknown result");
      await main.getByRole("tab", { name: /^رویدادها/ }).click();
      await entries.nth(0).locator("summary").getByText("نتیجه نامشخص", { exact: true }).waitFor();
      await panel.getByText(/نتیجهٔ اجرای پیشین این رویداد روشن نیست/).first().waitFor();
      check((await entries.nth(0).getByRole("link", { name: "وضعیت فرصت" }).getAttribute("href")).endsWith(OPPORTUNITY), "the way to the opportunity");
    }
  }
  check(JSON.stringify(sent) === JSON.stringify([first, [`/commands/${id}/confirm`, {}]]), `each step sent once, got ${JSON.stringify(sent)}`);
};
/** Another operator who opens the address gets one sentence, and nothing is asked for. */
const deadLettersNotAllowed = async (page) => {
  let reads = 0;
  await page.route(/\/api\/marketplace\/dead-letters/, (r) => { reads += 1; return r.fulfill({ status: 403, json: { code: "SUPER_ADMIN_ONLY" } }); });
  await page.route("**/api/auth/me", async (r) => r.fulfill({ json: { ...(await (await r.fetch()).json()), isSuperAdmin: false } }));
  await admin(DEAD_PAGE)(page);
  await page.locator("main").getByText("این بخش فقط برای مدیر ارشد است.").first().waitFor();
  check(reads === 0 && (await page.locator(RECORDS).count()) === 0, "no list and no request for it");
};
/** The other service: read only when it is chosen, and every command goes to it. Typed text keeps the choice closed. */
const deadLettersCompetition = async (page) => {
  const reads = [];
  const sent = [];
  await page.route(/\/api\/marketplace\/dead-letters(\/|\?|$)/, (r) => {
    const url = new URL(r.request().url());
    if (r.request().method() === "GET") { reads.push(url.searchParams.get("service")); return r.fallback(); }
    sent.push([url.pathname.split("/dead-letters")[1], url.searchParams.get("service")]);
    return r.fulfill({ status: 409, json: { code: "DEAD_LETTERS_BUSY" } });
  });
  await admin(DEAD_PAGE)(page);
  const main = page.locator("main");
  const entries = main.locator("details:visible");
  await entries.nth(5).waitFor();
  check(!reads.includes("competition"), "the other service not read before it is chosen");
  await main.locator("select").selectOption("competition");
  await entries.locator("summary").filter({ hasText: "لغو فرصت" }).waitFor();
  check((await entries.count()) === 3 && page.url().includes("group=competition"), "the events of the chosen service, kept in the address");
  for (const [entry, text] of [[1, /باید پیش از این اجرا شود/], [2, /معنا داشت گذشته است/]]) {
    await entries.nth(entry).locator("summary").click();
    await entries.nth(entry).getByText(text).waitFor();
    check((await entries.nth(entry).getByRole("button").count()) === 0, "no button beside a refusal");
  }
  await entries.nth(0).locator("summary").click();
  check((await entries.nth(0).getByRole("link").getAttribute("href")) === `/marketplace/competitions/${OPPORTUNITY}`, "the way to the competition");
  await main.getByRole("button", { name: "انتخاب این رویداد", exact: true }).click();
  await main.locator("textarea").fill(TYPED);
  await main.locator("select:disabled").waitFor(); // the choice is closed while text is typed
  await main.getByRole("button", { name: "ثبت درخواست", exact: true }).click();
  await main.getByText(/این تلاش چیزی را اجرا نکرد/).waitFor();
  check(JSON.stringify(sent) === JSON.stringify([["/commands", "competition"]]) && (await main.locator("textarea").inputValue()) === TYPED, `sent once to the chosen service, got ${JSON.stringify(sent)}`);
};
/** Neither the menu entry of the page nor Back changes the service while text is typed or a command is on its way. */
const deadLettersServiceKept = async (page) => {
  const sent = [];
  let answer;
  const answered = new Promise((go) => { answer = go; });
  await page.route(/\/api\/marketplace\/dead-letters\/commands/, async (r) => {
    if (r.request().method() === "GET") return r.fallback();
    sent.push(new URL(r.request().url()).searchParams.get("service"));
    await answered;
    return r.fulfill({ status: 504, json: { code: "COMMAND_OUTCOME_UNKNOWN" } });
  });
  await admin(DEAD_PAGE)(page);
  const main = page.locator("main");
  const entries = main.locator("details:visible");
  await entries.nth(5).waitFor();
  // The address changes before the page does: each step waits for what the page shows.
  const shownTab = (name) => main.getByRole("tab", { name, selected: true }).waitFor();
  // Three entries in the history: the first service, then the two tabs of the other one.
  await main.getByRole("tab", { name: /^درخواست‌ها/ }).click();
  await shownTab(/^درخواست‌ها/);
  await main.locator("select").selectOption("competition");
  await main.getByText("هنوز درخواستی ثبت نشده است.").waitFor();
  await main.getByRole("tab", { name: /^رویدادها/ }).click();
  await shownTab(/^رویدادها/);
  await entries.locator("summary").filter({ hasText: "لغو فرصت" }).click();
  await main.getByRole("button", { name: "انتخاب این رویداد", exact: true }).click();
  await main.locator("textarea").fill(TYPED);
  await main.locator("select:disabled").waitFor();
  const kept = async (when) => check((await main.locator("select").inputValue()) === "competition" && (await main.locator("textarea").inputValue()) === TYPED, `the service and the typed text kept ${when}`);
  const menuEntry = async () => {
    const before = await page.evaluate(() => window.history.length);
    await page.locator(`nav a[href="${DEAD_PAGE}"]`).first().evaluate((link) => link.click());
    await page.waitForFunction((length) => window.history.length > length && window.location.search.includes("group=competition"), before);
  };
  await menuEntry();
  await kept("after the menu entry");
  await main.getByRole("button", { name: "ثبت درخواست", exact: true }).click();
  await main.locator('button[aria-busy="true"]').waitFor();
  await menuEntry();
  await kept("while the command is on its way");
  answer();
  await page.getByText(/نتیجه.* مشخص نیست/).first().waitFor();
  await kept("with an unknown result");
  await page.evaluate(() => window.history.go(-3)); // past both menu entries, to the requests of this service
  await shownTab(/^درخواست‌ها/);
  await page.evaluate(() => window.history.back()); // the entry of the first service
  await shownTab(/^رویدادها/);
  await page.waitForFunction(() => window.location.search === "?group=competition");
  await kept("after Back");
  check(JSON.stringify(sent) === JSON.stringify(["competition"]), `sent once, got ${JSON.stringify(sent)}`);
};
/** Two choices in one moment, before the page shows the first: the tab at `tab`, and `value` in the first list of the page. */
const quickChoices = async (page, order, tab, value, search) => {
  await page.evaluate(([first, at, wanted]) => {
    const choose = { tab: () => document.querySelectorAll('main [role="tab"]')[at].click(), list: () => {
      const select = document.querySelector("main select");
      select.value = wanted;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    } };
    choose[first]();
    choose[first === "tab" ? "list" : "tab"]();
  }, [order, tab, value]);
  await page.waitForFunction(([at, chosen, wanted]) => document.querySelectorAll('main [role="tab"]')[at]?.getAttribute("aria-selected") === "true" && document.querySelector("main select")?.value === chosen
    && [...new URLSearchParams(window.location.search)].map((pair) => pair.join("=")).sort().join("&") === wanted, [tab, value, search]);
};
/** Only the tab first: a chosen service starts the page anew at once, without tabs until it is read. */
const deadLettersQuickChoices = async (page) => {
  await admin(DEAD_PAGE)(page);
  await page.locator("main details:visible").nth(5).waitFor();
  await quickChoices(page, "tab", 1, "competition", "group=competition&tab=requests");
};
/** A second Back right after the first overtakes the putting back of the address: the service stays, and can be chosen again once it is free. */
const deadLettersQuickBack = async (page) => {
  await admin(DEAD_PAGE)(page);
  const main = page.locator("main");
  const entries = main.locator("details:visible");
  await entries.nth(5).waitFor();
  // Two entries of the first service, then one of the other.
  await main.getByRole("tab", { name: /^درخواست‌ها/ }).click();
  await main.getByRole("tab", { name: /^درخواست‌ها/, selected: true }).waitFor();
  await main.getByRole("tab", { name: /^رویدادها/ }).click();
  await main.getByRole("tab", { name: /^رویدادها/, selected: true }).waitFor();
  await main.locator("select").selectOption("competition");
  await entries.locator("summary").filter({ hasText: "لغو فرصت" }).click();
  await main.getByRole("button", { name: "انتخاب این رویداد", exact: true }).click();
  await main.locator("textarea").fill(TYPED);
  await main.locator("select:disabled").waitFor();
  await page.evaluate(() => {
    window.backs = 0;
    window.addEventListener("popstate", () => { if ((window.backs += 1) === 1) window.history.back(); });
    window.history.back();
  });
  await page.waitForFunction(() => window.backs === 2 && window.location.search === "?group=competition");
  await main.getByRole("tab", { name: /^رویدادها/, selected: true }).waitFor();
  check((await main.locator("select").inputValue()) === "competition" && (await main.locator("textarea").inputValue()) === TYPED, "the service and the typed text kept");
  await main.locator("textarea").fill("");
  await main.locator("select:enabled").selectOption("opportunity");
  await entries.nth(5).waitFor();
  await page.waitForFunction(() => window.location.search === "" && document.querySelector("main select").value === "opportunity");
};
/** Each service has its own setting: one that is switched off says so, and its queue is not read. */
const deadLettersCompetitionClosed = async (page) => {
  let queueReads = 0;
  await page.route(/\/api\/marketplace\/dead-letters(\/|\?|$)/, (r) => {
    const url = new URL(r.request().url());
    if (url.searchParams.get("service") !== "competition") return r.fallback();
    if (url.pathname.endsWith("/commands")) return r.fulfill({ json: { open: false, commands: [] } });
    queueReads += 1;
    return r.fallback();
  });
  await admin(DEAD_PAGE)(page);
  const main = page.locator("main");
  await main.locator('[data-replay="open"]').waitFor();
  await main.locator("select").selectOption("competition");
  await main.locator('[data-replay="closed"]').waitFor();
  check(queueReads === 0 && (await main.locator("details:visible").count()) === 0, "the queue of the closed service is not read, and nothing of the other one stays");
};
/** A publication that waits for its confirmation there: the opportunity itself is to be looked at first. */
const deadLetterPublication = async (page) => {
  const sent = [];
  let end = {};
  await page.route(/\/api\/marketplace\/dead-letters\/commands/, (r) => {
    const url = new URL(r.request().url());
    const command = { ...waiting, ...end };
    if (r.request().method() === "GET") return r.fulfill({ json: { open: true, commands: [command] } });
    sent.push([url.pathname.split("/dead-letters")[1], url.searchParams.get("service")]);
    end = { state: "applied", confirmedAt: at(0), endedAt: at(0), removed: true };
    return r.fulfill({ json: { ...waiting, ...end } });
  });
  const waiting = {
    commandId: "00000000-0000-4000-8000-0000000009b1", eventId: "00000000-0000-4000-8000-0000000009c2", eventType: "opportunity.published", aggregateId: OPPORTUNITY, eventTime: at(-5), sha256: "b".repeat(64),
    reason: "دلیل ساختگی.", requestedBy: "00000000-0000-4000-8000-0000000000a1", requestedAt: at(0), confirmBy: at(0.25), confirmedAt: null, state: "requested", endedAt: null, removed: false,
  };
  await admin(`${DEAD_PAGE}?group=competition&tab=requests`)(page);
  const main = page.locator("main");
  await main.getByText(/اگر فرصت لغو شده است، این رویداد را اجرا نکنید/).waitFor();
  check((await main.getByRole("link", { name: "صفحهٔ فرصت", exact: true }).getAttribute("href")) === `/marketplace/opportunities/${OPPORTUNITY}`, "the way to the opportunity");
  await main.getByRole("button", { name: "تأیید و اجرا", exact: true }).dblclick();
  await main.locator("summary:visible").getByText("اجرا شد", { exact: true }).waitFor();
  check(JSON.stringify(sent) === JSON.stringify([[`/commands/${waiting.commandId}/confirm`, "competition"]]), `confirmed once at the chosen service, got ${JSON.stringify(sent)}`);
};
/** The requests alone: the queue is not read for them. */
const deadLetterRequests = async (page) => {
  let queueReads = 0;
  await page.route(/\/api\/marketplace\/dead-letters(\?|$)/, (r) => { queueReads += 1; return r.fallback(); });
  await admin(`${DEAD_PAGE}?tab=requests`)(page);
  await page.locator("main details:visible").nth(5).waitFor();
  await page.locator("main summary:visible").nth(3).click();
  check(queueReads === 0, "the queue is not read for the requests");
};

const RECEIPTS_PAGE = "/finance/receipts";
const RECEIPT_INVOICE = "00000000-0000-4000-8000-000000000b09";
const paymentState = ({ invoice = {}, ...over } = {}) => ({
  invoiceId: RECEIPT_INVOICE, invoice: { number: "INV-1405-000009", status: "debt_posted", amount: "186000000", currency: "IRR", syntheticTest: true, dueAt: at(40), ...invoice },
  confirmations: over.confirmationInForce ? [{ position: 1, paidAt: at(-4), confirmedAt: at(-1), amount: "186000000", currency: "IRR", eventPublished: over.state !== "confirmation_not_applied", withdrawnAt: null, withdrawalEventPublished: null }] : [],
  confirmationInForce: false, state: "consistent", ...over,
});
/** What the invoice service and the confirmations say together. An invoice that cannot be read is never called consistent. */
const paymentStatus = (stop) => async (page) => {
  await page.route("**/api/finance/invoices/*/payment-state", (r) => (stop === "unread"
    ? r.fulfill({ status: 503, json: { code: "INVOICE_SOURCE_UNAVAILABLE" } })
    : r.fulfill({ json: stop === "waiting" ? paymentState({ confirmationInForce: true, state: "confirmation_not_applied" }) : paymentState({ invoice: { status: "settled", dueAt: null }, state: "settled_without_confirmation" }) })));
  await admin(`${RECEIPTS_PAGE}/${RECEIPT_INVOICE}?tab=payment`)(page);
  const main = page.locator("main");
  await main.getByText({ unread: /مبلغ و وضعیت آن معلوم نیست/, waiting: /سرویس مالی هنوز این صورتحساب را تسویه‌شده نشان نمی‌دهد/, mismatch: /هیچ تأیید پرداختی برای آن ثبت نشده است/ }[stop]).waitFor();
  const text = await main.innerText();
  check(!/با هم می‌خوانند/.test(text), "no agreement claimed");
  check(text.includes("INV-1405-000009") === (stop !== "unread") && /۱۸۶٬۰۰۰٬۰۰۰/.test(text) === (stop !== "unread"), "the number and amount only where they were read");
  await main.getByRole("tab", { name: /تأیید پرداخت/ }).click();
  if (stop !== "unread") check((await main.getByRole("button", { name: "تأیید پرداخت", exact: true }).count()) === 0, "no confirmation offered");
  if (stop === "mismatch") {
    await main.getByText(/نمی‌توان در این صفحه تأیید کرد/).waitFor();
    check((await main.locator('[data-tone="good"]').filter({ hasText: "تسویه" }).count()) === 0, "no mark of success beside a difference");
  }
};
/** Receipts of payers and the confirmation of a payment: a small server in memory, every answer SIMULATED. */
const receiptReview = (stop) => async (page) => {
  const endSessionWith = await endsWithCommand(page);
  const payment = { reads: 0, answer: paymentState(), gates: [], broken: false };
  // `confirm-sending`: the list of receipts fails after the first time, and the confirmation waits for its answer.
  let lists = 0;
  let answer;
  const answered = new Promise((go) => { answer = go; });
  /** The next reading of the payment state waits until the scene lets it go. */
  const gate = () => {
    let open;
    payment.gates.push(new Promise((go) => { open = go; }));
    return open;
  };
  const sent = [];
  const id = "00000000-0000-4000-8000-000000000b19";
  const confirms = stop.startsWith("confirm");
  let receipt = {
    receiptId: id, invoiceId: RECEIPT_INVOICE, transactionReference: "TRX-SYN-9", reviewStatus: stop === "taken" || stop === "confirm-overtaken" || stop === "confirm-sending" ? "uploaded" : confirms ? "accepted_for_confirmation" : "under_review", uploadedAt: at(-5),
    rejectionReason: null, uploaderPartyId: "00000000-0000-4000-8000-000000000109", contentType: "image/png", sizeBytes: 90_000, sameReferenceCount: 0, reviews: [],
  };
  const move = (to, note = null, rejectionReason = null) => {
    receipt = { ...receipt, reviewStatus: to, rejectionReason, reviews: [...receipt.reviews, { from: receipt.reviewStatus, to, actorId: "reviewer.synthetic", note, reviewedAt: at(0) }] };
  };
  await page.route(/\/api\/finance\/(receipts|invoices)\//, async (r) => {
    const name = new URL(r.request().url()).pathname.split("/").at(-1);
    if (r.request().method() === "GET") {
      if (name === "content") return r.fulfill({ status: 503, json: { code: "RECEIPT_STORAGE_UNAVAILABLE" } });
      if (name === "payment-state") {
        const json = payment.answer;
        await payment.gates.shift();
        if (payment.broken || (stop === "confirm-unread" && payment.reads++ > 0)) return r.fulfill({ status: 503, json: { code: "INVOICE_SOURCE_UNAVAILABLE" } });
        return r.fulfill({ json });
      }
      if (stop === "confirm-sending" && (lists += 1) > 1) return r.fulfill({ status: 503, json: { code: "SYNTHETIC" } });
      return r.fulfill({ json: { invoiceId: RECEIPT_INVOICE, receipts: [receipt] } });
    }
    const body = r.request().postDataJSON();
    sent.push([name, body]);
    if (stop === "confirm-sending" && name === "confirmation") await answered;
    if (stop.endsWith("signed-out")) return endSessionWith(r);
    if (stop === "unknown" || (stop === "confirm-repeated" && sent.length === 1)) return r.fulfill({ status: 504, json: { code: "COMMAND_OUTCOME_UNKNOWN" } });
    if (stop === "confirm-refused") return r.fulfill({ status: 403, json: { code: "SYNTHETIC_ACCOUNT_REQUIRED" } });
    if (stop === "changed") { move("accepted_for_confirmation"); return r.fulfill({ status: 409, json: { code: "RECEIPT_REVIEW_CHANGED" } }); }
    if (name === "confirmation") payment.answer = paymentState({ invoice: { status: "settled", dueAt: null }, confirmationInForce: true });
    if (name === "confirmation") return r.fulfill({ json: { paymentConfirmationId: id, invoiceId: RECEIPT_INVOICE, confirmedAt: at(0), replayed: false } });
    move(body.to, body.note ?? null, body.reasonCode ?? null);
    return r.fulfill({ json: { receiptId: id, reviewStatus: body.to } });
  });
  await admin(`${RECEIPTS_PAGE}/${RECEIPT_INVOICE}${confirms ? "?tab=confirm" : ""}`)(page);
  const main = page.locator("main");
  const panel = main.locator('[role="tabpanel"]:visible');
  const button = (name) => main.getByRole("button", { name, exact: true });
  const asked = (text) => page.waitForFunction((words) => document.activeElement?.tagName === "P" && document.activeElement.textContent.includes(words), text);
  const state = (name) => main.locator(`[data-receipt="${name}"]`).waitFor();
  const unknown = () => page.getByText(/نتیجه.* مشخص نیست/).first().waitFor();
  if (confirms) {
    await button("تأیید پرداخت").click();
    await main.getByText("نشانی مدرک بانکی را بنویسید.").waitFor();
    check((await panel.locator("input").evaluateAll((fields) => fields.map((field) => field.value).join(""))) === "", "nothing filled in beforehand");
    if (stop === "confirm-missing") return;
    const [day, time, evidence] = [0, 1, 2].map((at) => panel.locator("input").nth(at));
    // Key by key: the 2nd is a whole date on the way to the 29th and must not be rewritten before the 9.
    await day.pressSequentially("1405/09/29");
    await time.fill("۹:۱۵");
    await evidence.focus();
    check((await day.inputValue()) === "۱۴۰۵/۰۹/۲۹" && (await time.inputValue()) === "۰۹:۱۵", `the day and the time in Persian digits, got ${await day.inputValue()} ${await time.inputValue()}`);
    if (stop === "confirm-calendar") {
      // A failure names what holds the focus instead: nothing, the calendar that opened again, or another element.
      const focused = (name) => page.waitForFunction((label) => document.activeElement?.getAttribute("aria-label") === label, name).catch(async (cause) => {
        const now = await page.evaluate(() => `${document.activeElement?.outerHTML.slice(0, 200)}; calendars open: ${document.querySelectorAll('[role="dialog"]').length}`);
        throw new Error(`the focus is not on "${name}" but on ${now}; the day is ${await day.inputValue()}`, { cause });
      });
      await button("باز کردن تقویم").click();
      await focused("۲۹ آذر ۱۴۰۵");
      await page.keyboard.press("ArrowRight");
      await focused("۲۸ آذر ۱۴۰۵");
      await page.keyboard.press("Enter");
      await focused("باز کردن تقویم");
      check((await day.inputValue()) === "۱۴۰۵/۰۹/۲۸", "the day chosen with the keyboard");
      await button("باز کردن تقویم").click();
      await page.keyboard.press("Escape");
      await focused("باز کردن تقویم");
      check((await page.getByRole("dialog").count()) === 0, "closed with Escape");
      await day.fill("1405/12/30");
      await time.fill("25:00");
      await button("تأیید پرداخت").click();
      await main.getByText(/این تاریخ در تقویم شمسی وجود ندارد/).waitFor();
      await main.getByText(/ساعت و دقیقهٔ واریز را وارد کنید/).waitFor();
      // With dashes the same kind of day looks like an ISO day; it must be refused too, without a question.
      await time.fill("09:15");
      await evidence.fill("SYNTHETIC-STATEMENT-9");
      for (const text of ["1405-12-30", "1405-07-31"]) {
        await day.fill(text);
        await button("تأیید پرداخت").click();
        await main.getByText(/این تاریخ در تقویم شمسی وجود ندارد/).waitFor();
        check((await page.getByText("پرداخت کامل این صورتحساب تأیید شود؟").count()) === 0 && sent.length === 0, `${text} is refused`);
      }
      await day.fill("1405/09/29");
      await button("باز کردن تقویم").click();
      return focused("۲۹ آذر ۱۴۰۵");
    }
    await evidence.fill("SYNTHETIC-STATEMENT-9");
    await panel.locator("textarea").fill(TYPED);
    const send = async () => {
      await button("تأیید پرداخت").click();
      await asked("پرداخت کامل این صورتحساب تأیید شود؟");
    };
    if (stop === "confirm-unread") {
      await button("تأیید پرداخت").click();
      await main.getByText(/وضعیت تازهٔ صورتحساب خوانده نشد و چیزی فرستاده نشد/).waitFor();
      check((await page.getByText("پرداخت کامل این صورتحساب تأیید شود؟").count()) === 0 && sent.length === 0, "nothing asked and nothing sent");
      check((await evidence.inputValue()) === "SYNTHETIC-STATEMENT-9", "the typed reference kept");
      // The first reading agreed. Since a later one failed that is no longer said, also while and after it is tried again.
      await main.getByRole("tab", { name: /وضعیت پرداخت/ }).click();
      const unknownNow = async (when) => {
        await panel.getByText("وضعیت پرداخت این صورتحساب اکنون معلوم نیست.").waitFor();
        check(!/با هم می‌خوانند/.test(await main.innerText()), `no agreement claimed ${when}`);
      };
      await unknownNow("after a failed reading");
      const go = gate();
      await button("خواندن دوباره").click();
      await button("خواندن دوباره").waitFor({ state: "detached" }); // the reading has started and waits
      await unknownNow("while it is read again");
      go();
      await button("خواندن دوباره").waitFor();
      return unknownNow("after the second failure");
    }
    if (stop === "confirm-overtaken") {
      // A review begins while the question waits for its reading, so a newer reading starts. The older answer must not open the question.
      const [first, second] = [gate(), gate()];
      const answered = page.waitForResponse((r) => r.url().endsWith("/payment-state"));
      await button("تأیید پرداخت").click();
      await panel.locator("textarea:disabled").waitFor();
      payment.answer = paymentState({ invoice: { amount: "187000000" } });
      await main.getByRole("tab", { name: /^رسیدها/ }).click();
      await button("شروع بررسی").click();
      await main.getByText("بررسی رسید شروع شد.").waitFor();
      await main.getByRole("tab", { name: /تأیید پرداخت/ }).click();
      first();
      await (await answered).finished();
      await page.waitForTimeout(300);
      check((await page.getByText("پرداخت کامل این صورتحساب تأیید شود؟").count()) === 0, "nothing asked with the older answer");
      second();
      await asked("پرداخت کامل این صورتحساب تأیید شود؟");
      return check(/۱۸۷٬۰۰۰٬۰۰۰ ریال/.test(await panel.innerText()), "the newer amount in the question");
    }
    if (stop === "confirm-sending") {
      // A reading that fails while the confirmation is on its way takes neither the question nor the closed fields.
      await main.getByRole("tab", { name: /^رسیدها/ }).click();
      await button("شروع بررسی").click();
      await button("خواندن دوباره").waitFor();
      await main.getByRole("tab", { name: /تأیید پرداخت/ }).click();
      await send();
      await button("پرداخت تأیید شود").click();
      await panel.locator('button[aria-busy="true"]').waitFor();
      payment.broken = true;
      await button("خواندن دوباره").click();
      await main.getByText(/شماره و مبلغ از خواندن پیشین است/).waitFor();
      check(/پرداخت کامل این صورتحساب تأیید شود؟.*۱۸۶٬۰۰۰٬۰۰۰ ریال/.test(await panel.innerText()) && (await panel.locator("textarea").isDisabled()), "the question and the closed fields stay");
      answer();
      await main.getByText(/تأیید پرداخت ثبت شد/).waitFor();
      return check(sent.filter(([name]) => name === "confirmation").length === 1, "confirmed once");
    }
    await send();
    check(/آزمایشی است.*۱۸۶٬۰۰۰٬۰۰۰ ریال/.test(await panel.innerText()), "the amount and the test mark in the question");
    check(sent.length === 0, "nothing sent before the question");
    if (stop === "confirm") return;
    await button("پرداخت تأیید شود").dblclick();
    if (stop === "confirm-signed-out") {
      await page.locator('[data-command-hold="signed_out"]').waitFor();
      await recordsHidden(page);
      check((await panel.locator("textarea").inputValue()) === TYPED, "the typed text kept");
      return;
    }
    if (stop === "confirm-refused") {
      await main.getByText(/طرف این صورتحساب یکی از آن‌ها نیست/).waitFor();
      check((await evidence.inputValue()) === "SYNTHETIC-STATEMENT-9", "the typed reference kept");
    } else {
      if (stop === "confirm-repeated") {
        await unknown();
        await main.getByText(/تأیید دومی ثبت نمی‌شود/).waitFor();
        await page.getByRole("button", { name: "بررسی کردم", exact: true }).click();
        await send();
        await button("پرداخت تأیید شود").click();
      }
      await main.getByText(/تأیید پرداخت ثبت شد/).waitFor();
      check((await button("تأیید پرداخت").count()) === 0, "no second confirmation offered");
    }
    const requestId = sent[0][1].requestId;
    check(/^[0-9a-f-]{36}$/.test(requestId), "an identifier of the confirmation");
    const wanted = ["confirmation", { requestId, paidAt: "2026-12-20T09:15:00+03:30", evidenceReference: "SYNTHETIC-STATEMENT-9", justification: TYPED }];
    check(JSON.stringify(sent) === JSON.stringify(stop === "confirm-repeated" ? [wanted, wanted] : [wanted]), `the same confirmation each time, got ${JSON.stringify(sent)}`);
    return;
  }
  if (stop === "taken") {
    await state("uploaded");
    await button("شروع بررسی").click();
    await state("under_review");
    await main.getByText("بررسی رسید شروع شد.").waitFor();
    check(JSON.stringify(sent) === JSON.stringify([["decision", { to: "under_review", expectedStatus: "uploaded" }]]), `one step sent, got ${JSON.stringify(sent)}`);
    return;
  }
  await state("under_review");
  if (stop === "file") {
    await button("دریافت فایل رسید").click();
    await main.getByText(/محل نگهداری فایل‌ها در دسترس نیست/).waitFor();
    return;
  }
  const accepts = stop === "accepted";
  await panel.locator("select").first().selectOption(accepts ? "accepted_for_confirmation" : "rejected");
  if (!accepts) {
    await button("ثبت نتیجه").click();
    await main.getByText("برای رد رسید، یادداشت داخلی لازم است.").waitFor();
    await panel.locator("select").nth(1).selectOption("unreadable");
    if (stop === "missing") return;
    await panel.locator("textarea").fill(TYPED);
  }
  await button("ثبت نتیجه").click();
  await asked(accepts ? "این کار پرداخت را تأیید نمی‌کند" : "رسید خوانا نیست.");
  check(sent.length === 0, "nothing sent before the question");
  if (stop === "question") return;
  await button(accepts ? "رسید پذیرفته شود" : "رسید رد شود").dblclick();
  if (stop === "signed-out") return heldWithoutRecords(page, panel.locator("textarea"));
  if (stop === "unknown") {
    await unknown();
    check((await panel.locator("textarea").inputValue()) === TYPED, "the typed note kept");
  } else await state(stop === "rejected" ? "rejected" : "accepted_for_confirmation");
  if (stop === "changed") await main.getByText(/در این میان عوض شده و چیزی ثبت نشد/).waitFor();
  if (accepts) await main.getByText(/خود پرداخت هنوز تأیید نشده است/).waitFor();
  const wanted = accepts ? { to: "accepted_for_confirmation", expectedStatus: "under_review" } : { to: "rejected", expectedStatus: "under_review", note: TYPED, reasonCode: "unreadable" };
  check(JSON.stringify(sent) === JSON.stringify([["decision", wanted]]), `sent once, got ${JSON.stringify(sent)}`);
};
/** What was typed for one receipt is still there after a look at another one, and the choice is in the address. */
/** Both orders, on a page that stays as it is when another receipt is chosen. */
const receiptQuickChoices = async (page) => {
  const [first, second] = ["b11", "b12"].map((end) => `00000000-0000-4000-8000-000000000${end}`);
  await admin(`${RECEIPTS_PAGE}/00000000-0000-4000-8000-000000000b01?group=${second}`)(page);
  await page.locator('main [data-receipt="under_review"]:visible').waitFor();
  await quickChoices(page, "list", 1, first, "tab=payment");
  await quickChoices(page, "tab", 0, second, `group=${second}`);
};
const receiptChoice = async (page) => {
  await admin(`${RECEIPTS_PAGE}/00000000-0000-4000-8000-000000000b01?group=00000000-0000-4000-8000-000000000b12`)(page);
  const main = page.locator("main");
  const note = main.locator("textarea:visible");
  await note.fill(TYPED);
  const choice = main.locator("select:visible").first();
  await choice.selectOption({ index: 0 });
  await main.locator('[data-receipt="rejected"]').waitFor();
  check((await note.count()) === 0, "a decided receipt without a form");
  await choice.selectOption({ index: 1 });
  await main.locator('[data-receipt="under_review"]').waitFor();
  check((await note.inputValue()) === TYPED && page.url().includes("group="), "the typed note kept and the receipt in the address");
};
const receiptQueue = (status) => async (page) => {
  await admin(`${RECEIPTS_PAGE}${status ? `?tab=${status}` : ""}`)(page);
  await page.locator("main table:visible").waitFor();
};
/** Closed on this server: one sentence, no list. */
const receiptsClosed = async (page) => {
  await page.route("**/api/finance/receipts*", (r) => r.fulfill({ status: 503, json: { code: "FINANCIAL_COMMAND_DISABLED" } }));
  await admin(RECEIPTS_PAGE)(page);
  await page.locator("main").getByText(/هنوز راه‌اندازی نشده است/).waitFor();
  check((await page.locator(RECORDS).count()) === 0, "no list");
};
/** With the reading key alone the receipts are shown and nothing can be decided; without it nothing is asked for. */
const receiptsWith = (...keys) => async (page) => {
  let reads = 0;
  await page.route("**/api/finance/**", (r) => { reads += 1; return r.fallback(); });
  await page.route("**/api/auth/me", async (r) => {
    const me = await (await r.fetch()).json();
    return r.fulfill({ json: { ...me, isSuperAdmin: false, permissions: [...me.permissions.filter((key) => !["invoice:view", "payment:confirm"].includes(key)), ...keys] } });
  });
  await admin(keys.length ? `${RECEIPTS_PAGE}/00000000-0000-4000-8000-000000000b02?tab=confirm` : RECEIPTS_PAGE)(page);
  const main = page.locator("main");
  if (keys.length === 0) {
    await main.getByText(/مجوز جداگانه‌ای می‌خواهد/).first().waitFor();
    check(reads === 0 && (await page.locator(RECORDS).count()) === 0, "no list and no request for it");
    return;
  }
  await main.locator('[data-receipt="uploaded"]').waitFor();
  check((await main.getByRole("button", { name: /شروع بررسی|ثبت نتیجه|^تأیید پرداخت$/ }).count()) === 0, "nothing to decide");
  check((await main.getByRole("tab", { name: /تأیید پرداخت/ }).getAttribute("aria-disabled")) === "true", "the confirmation closed, with its reason");
};
const LEGAL_PAGE = "/system/legal-documents";
/** `text`: the kind with the draft. `tests`: also the two texts of Test/Stage, "running" or "waiting" for the second one. `refuse`: the code that answers a publication. */
const legalServer = async (page, { status = "draft", author = false, alone = false, lost = false, overtaken = false, text = "terms", tests = null, refuse = null } = {}) => {
  let ended = false;
  const id = "00000000-0000-4000-8000-00000000a001";
  const words = { fa: [{ title: "عنوان نمونه", paragraphs: ["بند نمونه."] }], en: [{ title: "Sample heading", paragraphs: ["Sample paragraph."] }] };
  let draft = status && { status, revision: 2, content: words, validFrom: "2027-01-10", requiresAcceptance: true, changeNote: "یادداشت نمونه" };
  let published = false;
  const sent = [];
  await page.route(/\/api\/legal-documents(\/|\?|$)/, (r) => {
    const url = new URL(r.request().url());
    const name = url.pathname.split("/api/legal-documents")[1].replace(/^\//, "");
    if (r.request().method() === "POST") {
      const body = r.request().postDataJSON();
      sent.push([name, body]);
      if (name === "end-test-texts") {
        if (lost) return r.fulfill({ status: 504, json: { code: "COMMAND_OUTCOME_UNKNOWN" } });
        ended = true;
        return r.fulfill({ json: { ended: true } });
      }
      if (name === "publish" && refuse) return r.fulfill({ status: 403, json: { code: refuse } });
      if (name === "publish") { published = true; draft = null; return r.fulfill({ json: { draftId: id, revision: body.revision, status: "published", version: "1", validFrom: "2027-01-10" } }); }
      if (name === "submit" || name === "return") draft = { ...draft, status: name === "submit" ? "submitted" : "returned" };
      if (name === "save") {
        if (overtaken) { overtaken = false; draft = { ...draft, revision: draft.revision + 1, changeNote: "نوشتهٔ همکار (نمونه)" }; }
        if (body.baseRevision !== (draft?.revision ?? 0) || body.draftId !== (draft ? id : undefined)) return r.fulfill({ status: 409, json: { code: "DRAFT_CHANGED" } });
        draft = { ...body, status: "draft", revision: body.baseRevision + 1 };
        if (lost) return r.fulfill({ status: 504, json: { code: "COMMAND_OUTCOME_UNKNOWN" } });
      }
      return r.fulfill({ json: { draftId: id, revision: draft.revision, status: draft.status } });
    }
    const first = { version: "1", validFrom: "2027-01-10" };
    if (name === "") return r.fulfill({ json: { mayWrite: true, mayPublish: true, approvesAlone: alone, documents: ["privacy", "terms", "identity_video", "passport", "company_documents", ...(tests ? ["test_terms", "test_privacy"] : [])].map((kind) => ({
      kind, next: published && kind === text ? first : null,
      ...(kind === "test_terms" || (kind === "test_privacy" && tests === "running") ? { current: { version: "1", validFrom: "2026-12-01" }, inEffect: tests === "running" && !ended, ended } : { current: null, inEffect: false }),
      draft: draft && kind === text ? { draftId: id, status: draft.status, revision: draft.revision, updatedAt: at(-1), isAuthor: author } : null,
    })) } });
    if (name === "text") return r.fulfill({ json: { kind: text, version: "1", content: words } });
    if (name === "versions") return r.fulfill({ json: { kind: text, versions: [] } });
    if (name === "acceptance-report") return r.fulfill({ json: { texts: [] } });
    if (!draft) return r.fulfill({ status: 404, json: { code: "LEGAL_DOCUMENT_NOT_FOUND" } });
    return r.fulfill({ json: {
      draftId: id, kind: text, status: draft.status, revision: draft.revision, isAuthor: author,
      shown: { revision: draft.revision, content: draft.content, validFrom: draft.validFrom, requiresAcceptance: draft.requiresAcceptance, complete: true },
      revisions: [{ revision: draft.revision, changeNote: draft.changeNote, writtenBy: "synthetic-operator", writtenAt: at(-1) }], events: [],
    } });
  });
  return sent;
};
const legalShown = (page, text) => page.locator("main").getByText(text).locator("visible=true").first().waitFor();
/** Types into the draft, then: sent, the answer lost, or somebody else was first. Typed text outlives another tab. */
const legalEdit = (stop) => async (page) => {
  const sent = await legalServer(page, { lost: stop === "lost", overtaken: stop === "overtaken" });
  await admin(`${LEGAL_PAGE}/terms`)(page);
  const main = page.locator("main");
  await main.getByRole("button", { name: "ویرایش پیش‌نویس" }).click();
  await main.locator("summary").locator("visible=true").first().click();
  await main.getByLabel("نوشتهٔ بخش").locator("visible=true").fill(`${TYPED}\n\nبند دوم نمونه`);
  await main.getByRole("tab", { name: "ارسال و انتشار" }).click();
  await legalShown(page, /تغییر ذخیره‌نشده دارید/);
  check(await main.getByRole("button", { name: "ارسال برای تصمیم" }).isDisabled(), "unsaved text is not submitted");
  await main.getByRole("tab", { name: /^متن/ }).click();
  check((await main.getByLabel("نوشتهٔ بخش").locator("visible=true").inputValue()).startsWith(TYPED), "typed text kept behind another tab");
  await main.getByRole("button", { name: "ذخیرهٔ پیش‌نویس" }).click();
  await legalShown(page, "بنویسید چه چیزی را تغییر داده‌اید.");
  check(sent.length === 0, "nothing sent without a note");
  if (stop === "typed") return;
  await page.locator("#legal-note").fill("تغییر نمونه");
  if (stop === "saved") {
    await main.getByLabel("روز شروع").fill("1405-12-30");
    await main.getByRole("button", { name: "ذخیرهٔ پیش‌نویس" }).click();
    await legalShown(page, /این تاریخ در تقویم شمسی وجود ندارد/);
    check(sent.length === 0, "a day that does not exist is not saved");
    await main.getByLabel("روز شروع").fill("۱۴۰۵/۱۰/۲۵");
  }
  await main.getByRole("button", { name: "ذخیرهٔ پیش‌نویس" }).click();
  if (stop === "overtaken") {
    await legalShown(page, /پیش‌نویس در این میان تغییر کرده و اکنون ویرایش/);
    check(await main.getByRole("button", { name: "ذخیرهٔ پیش‌نویس" }).isDisabled(), "no saving before the choice");
    await main.getByRole("button", { name: "نوشتهٔ خودم را نگه می‌دارم" }).click();
    await main.getByRole("button", { name: "ذخیرهٔ پیش‌نویس" }).click();
  }
  await legalShown(page, stop === "lost" ? "پیش‌نویس ذخیره شده است." : "پیش‌نویس ذخیره شد.");
  await legalShown(page, TYPED);
  const bases = sent.map(([name, body]) => `${name} ${body.baseRevision}`).join();
  check(bases === (stop === "overtaken" ? "save 2,save 3" : "save 2"), `each save once, got ${bases}`);
  const { content } = sent.at(-1)[1];
  check(JSON.stringify(content.fa) === JSON.stringify([{ title: "عنوان نمونه", paragraphs: [TYPED, "بند دوم نمونه"] }]) && content.en.length === 1, "the text as typed");
  check(sent.at(-1)[1].validFrom === (stop === "saved" ? "2027-01-15" : "2027-01-10"), `the first day as an ISO day, got ${sent.at(-1)[1].validFrom}`);
};
/** Nothing written yet: a first draft in one language can be started and says what is missing. */
const legalFirst = async (page) => {
  await legalServer(page, { status: null });
  await admin(`${LEGAL_PAGE}/terms`)(page);
  const main = page.locator("main");
  await main.getByRole("button", { name: "نوشتن پیش‌نویس" }).click();
  await main.getByRole("button", { name: "افزودن بخش فارسی" }).click();
  await main.getByLabel("عنوان بخش").locator("visible=true").fill("عنوان نمونه");
  await legalShown(page, "ناقص");
  check((await main.getByRole("checkbox").count()) === 0, "a first version is accepted by everybody, so it is no choice");
};
/** Publishing needs both references and an answer to a second question. An author without that right gets no button. */
const legalPublish = (stop) => async (page) => {
  const test = stop === "test-refused";
  const sent = await legalServer(page, { status: "submitted", author: stop === "author", ...(test ? { text: "test_terms", tests: "waiting", refuse: "SUPER_ADMIN_ONLY" } : {}) });
  await admin(`${LEGAL_PAGE}/${test ? "test_terms" : "terms"}?tab=decision`)(page);
  const main = page.locator("main");
  if (stop === "author") {
    await legalShown(page, /شخص دیگری باید آن را منتشر کند/);
    check((await main.getByRole("button", { name: "انتشار متن" }).count()) === 0, "no publish button for the author");
    await main.locator("summary").locator("visible=true").first().click();
    return;
  }
  await main.getByRole("button", { name: "انتشار متن" }).click();
  check((await main.getByText("این مورد لازم است.").count()) === 2, "both references are needed");
  await main.getByLabel("شماره یا نشانی تأیید مالک").fill("SAMPLE-1");
  await main.getByLabel("شماره یا نشانی بررسی حقوقی").fill("SAMPLE-2");
  await main.getByRole("button", { name: "انتشار متن" }).click();
  await page.waitForFunction(() => document.activeElement?.tagName === "P" && document.activeElement.textContent.includes("قابل تغییر یا بازگشت نیست"));
  check(sent.length === 0, "nothing sent before the question");
  if (stop === "question") return;
  await main.getByRole("button", { name: "منتشر شود" }).dblclick();
  if (test) {
    await legalShown(page, /متن آزمایشی را فقط مدیر ارشد منتشر می‌کند/);
    check(sent.length === 1 && (await main.getByLabel("شماره یا نشانی تأیید مالک").inputValue()) === "SAMPLE-1", `sent once and the references kept, got ${sent.length}`);
    return;
  }
  await legalShown(page, /منتشر شد و از .* شروع می‌شود/);
  check(sent.length === 1 && sent[0][1].approvalReference === "SAMPLE-1" && sent[0][1].legalReviewReference === "SAMPLE-2" && sent[0][1].revision === 2, `one publication, got ${JSON.stringify(sent)}`);
  // Leaving now loses nothing, so nothing is asked.
  let asked = false;
  page.on("dialog", (dialog) => { asked = true; return dialog.accept(); });
  await main.getByRole("tab", { name: "نسخه‌های منتشرشده" }).click();
  await page.goto(BASE + LEGAL_PAGE, { waitUntil: "networkidle" });
  check(!asked, "no question about typed text after the publication");
};
/** The test texts of Test/Stage (D-362): a table of their own, and ending registration with a reason and a question. */
const legalTests = (stop) => async (page) => {
  const sent = await legalServer(page, { status: null, tests: stop === "waiting" ? "waiting" : "running", lost: stop === "unknown" });
  await admin(LEGAL_PAGE)(page);
  const main = page.locator("main");
  const table = main.getByRole("table", { name: "متن‌های آزمایشی" });
  await table.waitFor();
  const end = main.locator("summary", { hasText: "بستن ثبت‌نام آزمایشی" });
  if (stop === "waiting") {
    await legalShown(page, /تا هر دو متن آزمایشی منتشر و شروع نشوند/);
    return check((await end.count()) === 0, "nothing to end while registration is closed");
  }
  check((await main.getByText(/تا هر دو متن آزمایشی|تا شرایط استفاده و سیاست حریم خصوصی هر دو منتشر/).count()) === 0, "the unpublished real texts do not close the test registration");
  if (stop === "list") return;
  await end.click();
  await main.getByRole("button", { name: "بستن ثبت‌نام", exact: true }).click();
  await legalShown(page, "این مورد لازم است.");
  await main.locator("textarea").fill(TYPED);
  await main.getByRole("button", { name: "بستن ثبت‌نام", exact: true }).click();
  await page.waitForFunction(() => document.activeElement?.tagName === "P" && document.activeElement.textContent.includes("همین حالا بسته شود؟"));
  check(sent.length === 0, "nothing sent before the question");
  if (stop === "question") return;
  await main.getByRole("button", { name: "بسته شود", exact: true }).dblclick();
  if (stop === "unknown") await page.getByText(/نتیجه.* مشخص نیست/).first().waitFor();
  else {
    await legalShown(page, /ثبت‌نام آزمایشی بسته شد/);
    await table.getByText("پایان‌یافته").first().waitFor();
    check((await table.getByText("پایان‌یافته").count()) === 2 && (await end.count()) === 0, "both texts ended and nothing left to end");
  }
  check(JSON.stringify(sent) === JSON.stringify([["end-test-texts", { reason: TYPED }]]), `sent once, got ${JSON.stringify(sent)}`);
};
const legalRefused = async (page) => {
  await page.route(/\/api\/legal-documents(\/|\?|$)/, (r) => r.fulfill({ status: 403, json: { code: "FORBIDDEN" } }));
  await admin(`${LEGAL_PAGE}/terms`)(page);
  await legalShown(page, /مجوز «دیدن متن‌های حقوقی» را ندارد/);
  check((await page.locator("main").getByRole("tab").count()) === 0, "no part of the text");
};
const SETTINGS_PAGE = "/finance/invoice-settings";
/** Invoice issuance, the fee account text and the rejection reason texts: a small server in memory, every answer SIMULATED. */
const invoiceSettings = (tab, stop) => async (page) => {
  const endSessionWith = await endsWithCommand(page);
  const sent = [];
  const by = { enteredBy: "reviewer.synthetic", enteredAt: at(-30) };
  const issuance = { state: { enabled: stop === "off", changedAt: null, changedBy: null }, history: [], enableAvailable: stop !== "unavailable", testInvoicesOnly: true };
  const OLD = "متن ساختگی پیشین\nحساب آزمایشی";
  const NEW = stop === "signed-out" ? TYPED : "متن ساختگی تازه\nحساب آزمایشی دوم";
  const account = { inForce: stop === "empty" ? null : { versionNo: 1, text: OLD, testContent: true, ...by }, versions: [], testContentOnly: stop !== "real" };
  if (stop === "real") account.inForce.testContent = false;
  if (account.inForce) account.versions = [account.inForce];
  const reasons = ["unreadable", "wrong_invoice", "amount_mismatch", "payment_not_found", "duplicate", "other"].map((code) => ({ code, inForce: null, versions: [] }));
  const enter = (item, version) => { item.inForce = { versionNo: (item.inForce?.versionNo ?? 0) + 1, ...version, enteredBy: "operator.two", enteredAt: at(0) }; item.versions = [item.inForce, ...item.versions]; };
  await page.route(/\/api\/finance\/(invoice-issuance|fee-account-text|rejection-reason-texts)/, (r) => {
    const name = new URL(r.request().url()).pathname.split("/api/finance/")[1];
    if (stop === "closed") return r.fulfill({ status: 503, json: { code: "FINANCIAL_COMMAND_DISABLED" } });
    if (r.request().method() === "GET") return r.fulfill({ json: name === "invoice-issuance" ? issuance : name === "fee-account-text" ? account : { items: reasons } });
    const body = r.request().postDataJSON();
    sent.push([name, body]);
    if (stop === "signed-out") return endSessionWith(r);
    if (stop === "unknown") return r.fulfill({ status: 504, json: { code: "COMMAND_OUTCOME_UNKNOWN" } });
    if (stop === "changed") { enter(account, { text: "متن ساختگی همکار", testContent: true }); return r.fulfill({ status: 409, json: { code: "FEE_ACCOUNT_TEXT_CHANGED" } }); }
    if (name === "invoice-issuance") {
      issuance.history = [{ changeId: "00000000-0000-4000-8000-000000000c09", enabled: body.enabled, previousEnabled: !body.enabled, actorId: "reviewer.synthetic", changedAt: at(0) }];
      issuance.state = { enabled: body.enabled, changedAt: at(0), changedBy: "reviewer.synthetic" };
      return r.fulfill({ json: { changed: true, state: issuance.state } });
    }
    if (name === "fee-account-text") { enter(account, { text: body.text, testContent: body.testContent }); return r.fulfill({ json: account.inForce }); }
    const item = reasons.find((reason) => name.endsWith(`/${reason.code}`));
    if (body.expectedVersionNo !== (item.inForce?.versionNo ?? null)) return r.fulfill({ status: 409, json: { code: "REASON_TEXT_CHANGED" } });
    enter(item, { fa: body.fa, en: body.en });
    return r.fulfill({ json: item.inForce });
  });
  await admin(`${SETTINGS_PAGE}${tab === "issuance" ? "" : `?tab=${tab}`}`)(page);
  const main = page.locator("main");
  const panel = main.locator('[role="tabpanel"]:visible');
  const button = (name) => panel.getByRole("button", { name, exact: true });
  const asked = (text) => page.waitForFunction((words) => document.activeElement?.tagName === "P" && document.activeElement.textContent.includes(words), text);
  const sentOnce = (name, body) => check(JSON.stringify(sent) === JSON.stringify([[name, body]]), `sent once, got ${JSON.stringify(sent)}`);
  if (stop === "closed") {
    await panel.getByText(/هنوز راه‌اندازی نشده است/).waitFor();
    check((await panel.getByRole("button").count()) === 1 && (await page.locator(RECORDS).count()) === 0, "only the button that reads again");
    return;
  }
  if (tab === "issuance") {
    await panel.locator(`[data-issuance="${stop === "off" ? "on" : "off"}"]`).waitFor();
    if (stop === "unavailable") {
      await panel.getByText(/پیش‌نیازهای آن کامل نشده است/).waitFor();
      check((await panel.getByRole("button").count()) === 0, "no command where issuance cannot be enabled");
      return;
    }
    const on = stop !== "off";
    await button(on ? "روشن کردن" : "خاموش کردن").click();
    await asked(on ? "صدور صورتحساب روشن شود؟" : "صدور صورتحساب خاموش شود؟");
    check(sent.length === 0, "nothing sent before the question");
    if (stop === "question") return;
    await button(on ? "روشن شود" : "خاموش شود").dblclick();
    await panel.locator(`[data-issuance="${on ? "on" : "off"}"]`).waitFor();
    await panel.getByText(on ? "صدور صورتحساب روشن است." : "صدور صورتحساب خاموش است.").waitFor();
    return sentOnce("invoice-issuance", { enabled: on });
  }
  if (tab === "account") {
    await panel.locator(`[data-account="${stop === "empty" ? "none" : "text"}"]`).waitFor();
    if (stop === "empty") return panel.getByText(/روی صورتحساب حسابی نمی‌بیند/).waitFor();
    if (stop === "real") {
      await panel.getByText(/متن حساب واقعی از این صفحه ثبت یا عوض نمی‌شود/).waitFor();
      check((await panel.locator("textarea, button").count()) === 0, "a real text is only shown");
      return;
    }
    if (stop === "removed") {
      await button("برداشتن متن").click();
      await asked("متن فعلی برداشته شود؟");
      await button("متن برداشته شود").dblclick();
      await panel.locator('[data-account="none"]').waitFor();
      return sentOnce("fee-account-text", { text: null, testContent: true, expectedVersionNo: 1 });
    }
    const field = panel.locator("textarea");
    await field.fill(stop === "hidden" ? `12\u202e34` : NEW);
    await button("ثبت متن").click();
    await panel.getByText(/تا تأیید نکنید که متن ساختگی است/).waitFor();
    if (stop === "hidden") return panel.getByText(/نویسهٔ نامرئی دارد/).waitFor();
    await panel.locator('input[type="checkbox"]').check();
    await button("ثبت متن").click();
    await asked("این متن جای متن فعلی را بگیرد؟");
    check(sent.length === 0, "nothing sent before the question");
    if (stop === "question") return;
    await button("متن ثبت شود").dblclick();
    if (stop === "signed-out") {
      await heldWithoutRecords(page, field);
      check((await main.getByText("متن ساختگی پیشین").count()) === 0, "the text in force hidden");
      return;
    }
    if (stop === "unknown") await page.getByText(/نتیجه.* مشخص نیست/).first().waitFor();
    else if (stop === "changed") {
      await panel.getByText(/متن دیگری ثبت شده و متن شما ثبت نشد/).waitFor();
      await panel.getByText("متن ساختگی همکار").first().waitFor();
    } else {
      await panel.getByText("متن آزمایشی ثبت شد.").waitFor();
      await panel.locator("p", { hasText: "حساب آزمایشی دوم" }).waitFor();
    }
    check((await field.inputValue()) === NEW, "the written text in its field");
    return sentOnce("fee-account-text", { text: NEW, testContent: true, expectedVersionNo: 1 });
  }
  const chosen = panel.locator("select");
  const typed = panel.locator("textarea:visible").first();
  await panel.locator('[data-reason="own"]:visible').waitFor();
  await typed.fill("تصویر رسید واضح نیست.");
  await chosen.selectOption("duplicate");
  await page.waitForURL(/group=duplicate/);
  await panel.locator('[data-code="duplicate"]:visible').waitFor();
  check((await typed.inputValue()) === "", "a field of its own for each reason");
  if (stop === "overtaken") {
    // A colleague writes the first reason; saving the second one reads that, and the draft still knows what it began with.
    enter(reasons[0], { fa: "متن ساختگی همکار", en: null });
    await typed.fill("این رسید تکراری است.");
    await button("ثبت متن").click();
    await asked("این رسید تکراری است.");
    await button("متن ثبت شود").click();
    await panel.locator('[data-code="duplicate"] [data-reason="entered"]').waitFor();
  }
  await chosen.selectOption("unreadable");
  await panel.locator('[data-code="unreadable"]:visible').waitFor();
  check((await typed.inputValue()) === "تصویر رسید واضح نیست.", "the typed text kept");
  await button("ثبت متن").click();
  await asked("The receipt is not readable.");
  check(sent.length === (stop === "overtaken" ? 1 : 0), "nothing of this reason sent before the question");
  if (stop === "question") return;
  if (stop === "overtaken") {
    const first = panel.locator('[data-code="unreadable"]');
    await first.getByText("متن ساختگی همکار").first().waitFor();
    await button("متن ثبت شود").click();
    await first.getByText(/متن دیگری ثبت شده و متن شما ثبت نشد/).waitFor();
    check((await typed.inputValue()) === "تصویر رسید واضح نیست.", "the typed text kept beside the colleague's");
    await button("ثبت متن").click();
    await asked("تصویر رسید واضح نیست.");
    await button("متن ثبت شود").click();
    await first.getByText("متن این دلیل ثبت شد.").waitFor();
    const versions = JSON.stringify(sent.map(([name, body]) => [name.split("/").at(-1), body.expectedVersionNo]));
    return check(versions === '[["duplicate",null],["unreadable",null],["unreadable",1]]', `the version of each draft, got ${versions}`);
  }
  await button("متن ثبت شود").dblclick();
  await panel.locator('[data-reason="entered"]:visible').waitFor();
  return sentOnce("rejection-reason-texts/unreadable", { fa: "تصویر رسید واضح نیست.", en: null, expectedVersionNo: null });
};
/** Another operator who opens the address gets one sentence, and none of the settings is asked for. */
const invoiceSettingsNotAllowed = async (page) => {
  let reads = 0;
  await page.route(/\/api\/finance\//, (r) => { reads += 1; return r.fulfill({ status: 403, json: { code: "SUPER_ADMIN_ONLY" } }); });
  await page.route("**/api/auth/me", async (r) => r.fulfill({ json: { ...(await (await r.fetch()).json()), isSuperAdmin: false } }));
  await admin(SETTINGS_PAGE)(page);
  await page.locator("main").getByText("این بخش فقط برای مدیر ارشد است.").first().waitFor();
  check(reads === 0 && (await page.locator("main").getByRole("tab").count()) === 0, "no tab and no request");
};
const RELEASED_PAGE = "/finance/released-allocations";
/** Beside a long state the name keeps at least half of its row, at every width. */
const releasedList = async (page) => {
  await admin(`${RELEASED_PAGE}?view=all`)(page);
  await page.locator("main summary").first().waitFor();
  const shares = await page.locator("main summary").evaluateAll((rows) => rows.map((row) => row.firstElementChild.getBoundingClientRect().width / row.getBoundingClientRect().width));
  check(shares.length > 0 && shares.every((share) => share >= 0.5), `names of at least half the row, got ${shares.map((share) => share.toFixed(2))}`);
};
/** D-337: the items held under the earlier rule are a view with its own address. Each says why it is marked, and nothing on the page is payable. */
const releasedEarlier = async (page) => {
  await admin(RELEASED_PAGE)(page);
  await page.getByRole("tab", { name: "قاعدهٔ پیشین", exact: true }).click();
  await page.waitForURL(/view=earlier/);
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(() => document.querySelectorAll("main summary").length === 2);
  const notes = [];
  for (const row of [0, 1]) {
    await page.locator("main summary").nth(row).click();
    notes.push(await page.locator("main details[open]").nth(row).getByText(/طبق قاعدهٔ پیشین/).innerText());
  }
  check(notes[0] !== notes[1] && notes.every((note) => /کارمزدی نمی‌پردازد/.test(note)), `two different reasons, both without a fee: ${notes}`);
  await page.locator("main summary").nth(1).click();
};
/** D-281: opens the first released allocation and fills its form. Every answer is SIMULATED. */
const releaseForm = async (page, cause) => {
  await admin(RELEASED_PAGE)(page);
  await page.locator("main summary").first().click();
  const box = page.locator("main details[open]");
  await box.getByLabel("علت آزادشدن").selectOption(cause);
  await box.getByLabel("دلیل این تشخیص").fill(TYPED);
  return box;
};
const releaseMissing = async (page) => {
  const box = await releaseForm(page, "platform");
  await box.getByRole("button", { name: "ادامه" }).click();
  await box.getByText("برای این علت، نشانی مدرک لازم است.").waitFor();
};
/** A cause that closes the fee is asked twice and is sent once, with the cause that was on the screen. */
const releaseFinal = (send) => async (page) => {
  const sent = [];
  page.on("request", (r) => { if (r.method() === "POST" && r.url().includes("/cause")) sent.push(r.postDataJSON()); });
  const box = await releaseForm(page, "platform");
  await box.getByLabel("نشانی مدرک").fill("INCIDENT-SYN-9");
  await box.getByRole("button", { name: "ادامه" }).click();
  await page.waitForFunction(() => document.activeElement?.tagName === "H3" && /برای همیشه/.test(document.activeElement.textContent));
  check(sent.length === 0, "nothing sent before the second question");
  if (!send) return;
  await box.getByRole("button", { name: "ثبت قطعی علت" }).click();
  await page.getByText(/علت ثبت شد: اختلال سامانه/).waitFor();
  check(JSON.stringify(sent) === JSON.stringify([{ cause: "platform", reason: TYPED, evidenceReference: "INCIDENT-SYN-9", expectedCauseId: null }]), `one command, got ${JSON.stringify(sent)}`);
};
/** Another operator decided meanwhile: refused, said so, and the typed text stays. */
const releaseChanged = async (page) => {
  await page.route("**/api/finance/released-allocations/*/cause", (r) => r.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ code: "RELEASE_CAUSE_CHANGED" }) }));
  const box = await releaseForm(page, "undetermined");
  await box.getByRole("button", { name: "ثبت علت" }).click();
  await box.getByText(/هم‌زمان علت دیگری/).waitFor();
  check((await box.getByLabel("دلیل این تشخیص").inputValue()) === TYPED, "the typed text to be kept");
};
const releaseDisabled = async (page) => {
  await page.route("**/api/finance/released-allocations*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ code: "FINANCIAL_COMMAND_DISABLED" }) }));
  await admin(RELEASED_PAGE)(page);
  await page.getByText(/هنوز راه‌اندازی نشده است/).waitFor();
};
const openDocument = async (page) => {
  await admin("/marketplace/opportunities/00000000-0000-4000-8000-000000000501")(page);
  await page.getByRole("tab", { name: /^اسناد پیوست.*سند تأییدنشده/ }).click();
  await page.waitForURL(/tab=documents/);
  await page.getByRole("tabpanel").locator("summary").first().click();
  await page.getByRole("button", { name: "رد سند" }).waitFor();
};
/** On a phone one step leads from the top of the record to the decision below it. */
const opportunityDecision = async (page) => {
  await admin("/marketplace/opportunities/00000000-0000-4000-8000-000000000501")(page);
  await page.getByRole("button", { name: "رفتن به تصمیم", exact: true }).click();
  const heading = page.getByRole("heading", { name: "تصمیم دربارهٔ این فرصت" });
  check(await heading.evaluate((el) => el === document.activeElement && el.getBoundingClientRect().top < window.innerHeight), "the focus and the view on the decision");
};
/**
 * Approve and reject, which are open on Test/Stage only (D-362): a question comes first, and each is sent once.
 * Every answer is SIMULATED.
 */
const opportunityReview = (stop) => async (page) => {
  const sent = [];
  const id = "00000000-0000-4000-8000-000000000501";
  const [name, question, confirm] = stop === "rejected" ? ["رد درخواست", "این درخواست رد شود؟", "رد شود"]
    : stop === "cancel" ? ["لغو مدیریتی فرصت", "این فرصت لغو شود؟", "لغو شود"] : ["تأیید انتشار", "انتشار این فرصت تأیید شود؟", "تأیید شود"];
  await page.route(`**/api/marketplace/opportunities/${id}/*`, (r) => {
    if (r.request().method() !== "POST") return r.fallback();
    sent.push([new URL(r.request().url()).pathname.split("/").pop(), r.request().postDataJSON()]);
    if (stop === "other-account") return r.fulfill({ status: 403, json: { code: "SYNTHETIC_ACCOUNT_REQUIRED" } });
    if (stop === "unread") return r.fulfill({ status: 503, json: { code: "SYNTHETIC_STANDING_UNAVAILABLE" } });
    return r.fulfill({ json: stop === "rejected" ? { state: "Draft" } : { state: "Pending approval", approvals: 1, requiredApprovals: stop === "first" ? 2 : 1 } });
  });
  await admin(`/marketplace/opportunities/${id}`)(page);
  const main = page.locator("main");
  const button = (text) => main.getByRole("button", { name: text, exact: true });
  const reason = page.getByLabel(/^دلیل رد یا لغو/); // the document cards of the other tab have a reason of their own
  if (stop === "rejected") {
    await button(name).click();
    await main.getByText("ثبت دلیل (۳ تا ۲۰۰۰ نویسه) الزامی است.").waitFor();
  }
  await reason.fill(TYPED);
  await button(name).click();
  const asked = () => page.waitForFunction((text) => document.activeElement?.tagName === "P" && document.activeElement.textContent.includes(text), question);
  await asked();
  check(sent.length === 0 && (await reason.isDisabled()), "nothing sent and nothing changed under the question");
  if (stop === "question" || stop === "cancel") {
    // Taking it back keeps the text and leaves the focus at the decision.
    await button("انصراف").click();
    await page.waitForFunction(() => document.activeElement?.textContent === "تصمیم دربارهٔ این فرصت");
    check((await reason.inputValue()) === TYPED, "the typed reason kept");
    await button(name).click();
    await asked();
    return;
  }
  await button(confirm).dblclick();
  const words = { approved: "تأیید ثبت شد.", first: /۱ تأیید از ۲ تأیید لازم/, rejected: "درخواست رد شد.", "other-account": /را حساب آزمایشی جاری نساخته است/, unread: /تصمیم ثبت نشد/ };
  await main.getByText(words[stop]).waitFor();
  check((await page.locator("[data-command-hold]").count()) === 0, "a known outcome does not hold the page");
  if (stop === "other-account" || stop === "unread") check((await reason.inputValue()) === TYPED, "the typed reason kept");
  check(JSON.stringify(sent) === JSON.stringify([stop === "rejected" ? ["reject", { reason: TYPED }] : ["approve", {}]]), `sent once, got ${JSON.stringify(sent)}`);
};
/** A reviewer who may only read is led to no decision. */
const opportunityReadOnly = async (page) => {
  await page.route("**/api/marketplace/capabilities", (r) => r.fulfill({ json: { commands: { "opportunity.review": { keyApproved: true, granted: true } } } }));
  await admin("/marketplace/opportunities/00000000-0000-4000-8000-000000000501")(page);
  await page.getByText("در این وضعیت و با مجوزهای شما، اقدامی در دسترس نیست.").waitFor();
  check((await page.getByRole("button", { name: "رفتن به تصمیم", exact: true }).count()) === 0, "no step to a decision that is not open");
};
/** The same step on an identity case. */
const kycDecision = async (page) => {
  await admin("/identity/kyc/cases/00000000-0000-4000-8000-000000000301")(page);
  await page.getByRole("button", { name: "رفتن به اقدام بازبین", exact: true }).click();
  const heading = page.getByRole("heading", { name: "اقدام بازبین", exact: true });
  check(await heading.evaluate((el) => el === document.activeElement && el.getBoundingClientRect().top < window.innerHeight), "the focus and the view on the decision");
};
/** The tab is in the address: it opens directly, survives a reload, and the keyboard moves between tabs. */
const opportunityRecords = async (page) => {
  await admin("/marketplace/opportunities/00000000-0000-4000-8000-000000000501?tab=records")(page);
  await page.reload({ waitUntil: "networkidle" });
  await page.locator('p[role="note"]').evaluateAll((els) => els.forEach((el) => { el.style.display = "none"; }));
  const selected = page.getByRole("tab", { selected: true });
  check((await selected.innerText()).includes("سوابق و شناسه‌ها"), "the tab of the address after a reload");
  await selected.focus();
  await page.keyboard.press("Home");
  await page.getByText("مرجع استاندارد").waitFor();
  await page.keyboard.press("ArrowRight"); // right to left: the row wraps to its last tab
  await page.getByRole("heading", { name: "تاریخچهٔ وضعیت" }).waitFor();
  check(await selected.evaluate((el) => el === document.activeElement), "the focus on the selected tab");
};
/** A new attribute opens by itself and takes the typed name into its line. */
/** The title of a notice text (e-mail and in-app); every answer SIMULATED, nothing is sent to anybody. */
const noticeTitle = (stop) => async (page) => {
  const OLD = "عنوان نمونهٔ پیشین", NOW_TITLE = "عنوان نمونهٔ کنونی", NEW = "عنوان نمونهٔ تازه", BODY = "همسو: متن نمونهٔ اعلان.";
  const text = (channel, more) => ({ templateKey: "config.sync_stale", channel, locale: "fa-IR", version: 2, status: "draft", subject: channel === "sms" ? null : NOW_TITLE, body: BODY, ownDraft: true, ...more });
  let email = text("email");
  const sent = [];
  await page.route("**/api/auth/me", async (r) => { const me = await (await r.fetch()).json(); return r.fulfill({ json: { ...me, permissions: [...me.permissions, "communications:view", "communications:templates_manage", "communications:templates_publish"] } }); });
  await page.route(/\/api\/communications\/service\/templates(\/|\?|$)/, (r) => {
    const path = new URL(r.request().url()).pathname;
    if (r.request().method() === "POST") {
      const body = r.request().postDataJSON();
      sent.push([path.split("/templates/")[1], body]);
      email = text("email", { version: 3, subject: body.subject, body: body.body });
      return r.fulfill({ json: { version: 3 } });
    }
    if (path.endsWith("/publication")) return r.fulfill({ json: { open: true, twoPerson: false, superAdmin: true, version: 1 } });
    if (path.endsWith("/history")) return r.fulfill({ json: [{ version: 2, status: "draft", subject: NOW_TITLE, body: BODY, createdAt: at(-1) }, { version: 1, status: "retired", subject: OLD, body: BODY, createdAt: at(-30) }] });
    return r.fulfill({ json: [text("sms"), email, text("in_app")] });
  });
  await admin(`/communications/message-templates?tab=${stop === "sms" ? "sms" : "email"}`)(page);
  const main = page.locator("main");
  const button = (name) => main.getByRole("button", { name, exact: true });
  const title = main.getByLabel("عنوان پیش‌نویس تازه"), words = main.getByLabel("متن پیش‌نویس تازه");
  await main.locator("summary").first().click();
  if (stop === "history") {
    await button("تاریخچه").click();
    const versions = main.getByRole("list", { name: "تاریخچهٔ متن" }).getByRole("listitem");
    await versions.nth(1).waitFor();
    check((await versions.nth(0).innerText()).includes(NOW_TITLE) && (await versions.nth(1).innerText()).includes(OLD), "each version with its own title");
    return;
  }
  await button("ویرایش در پیش‌نویس").click();
  await words.waitFor();
  const save = button("ذخیره پیش‌نویس");
  if (stop === "sms") {
    check((await title.count()) === 0 && (await save.isEnabled()), "no title for an SMS, and none asked for");
    return;
  }
  check((await title.inputValue()) === NOW_TITLE, "the title in force to start from");
  if (stop === "blank" || stop === "hidden") {
    await title.fill(stop === "blank" ? "   " : `عنوان\u202eنمونه`);
    if (stop === "hidden") await main.getByText(/این متن نویسهٔ نامرئی دارد/).waitFor();
    check(await save.isDisabled(), "no save with such a title");
    await title.fill(NEW);
    check((await save.isEnabled()) && (await main.getByText(/این متن نویسهٔ نامرئی دارد/).count()) === 0, "a right title to open the save again");
    await title.fill(stop === "blank" ? "   " : `عنوان\u202eنمونه`);
    return check(sent.length === 0, "nothing sent");
  }
  await title.fill(NEW);
  if (stop === "leave") {
    // Only the title differs: that alone is unsaved text, for a tab and for another page.
    let asked = 0;
    page.on("dialog", (dialog) => { asked += 1; return dialog.dismiss(); });
    await page.evaluate(() => { window.next.router.push("/").catch(() => {}); });
    await page.waitForFunction(() => location.pathname.endsWith("/message-templates"));
    await page.waitForTimeout(300);
    check(asked === 1 && page.url().includes("/message-templates"), "another page to ask first, and to stay when refused");
    await main.getByRole("tab", { name: "ایمیل" }).waitFor();
    await main.getByRole("tab", { name: "پیامک" }).click();
    const question = main.getByRole("alertdialog", { name: "حذف متن" });
    await question.waitFor();
    await question.getByRole("button", { name: "ادامهٔ ویرایش", exact: true }).click();
    check((await title.inputValue()) === NEW && sent.length === 0, "the typed title kept, nothing sent");
    await main.getByRole("tab", { name: "پیامک" }).click();
    return question.waitFor();
  }
  await save.click();
  await main.getByText("پیش‌نویس ذخیره شد.").waitFor();
  await main.locator("details[open] strong", { hasText: NEW }).waitFor();
  check(JSON.stringify(sent) === JSON.stringify([["config.sync_stale/email/draft", { locale: "fa-IR", body: BODY, expectedVersion: 2, subject: NEW }]]), `one save with the title, got ${JSON.stringify(sent)}`);
  if (stop === "saved") return;
  await button("انتشار").click();
  const question = main.getByRole("alertdialog", { name: "انتشار" });
  await question.waitFor();
  check((await question.innerText()).includes(NEW) && sent.length === 1, "the question to show the title, before anything is published");
};
const templateEditor = async (page) => {
  await admin("/marketplace/catalog/categories/00000000-0000-4000-8000-000000000601?tab=draft")(page);
  await page.getByRole("button", { name: "افزودن ویژگی" }).click();
  const added = page.locator("details[open]").last();
  await added.getByLabel("نام فارسی").fill("ویژگی تازهٔ نمونه");
  check((await added.locator("summary").innerText()).includes("ویژگی تازهٔ نمونه"), "the line names the new attribute");
  await page.getByRole("tab", { name: "قالب منتشرشده" }).click();
  await added.waitFor({ state: "hidden" });
  await page.getByRole("tab", { name: /^پیش‌نویس قالب.*ذخیره‌نشده/ }).click();
  check((await added.getByLabel("نام فارسی").inputValue()) === "ویژگی تازهٔ نمونه", "the typed name to survive a switch of tabs");
  await added.scrollIntoViewIfNeeded();
};
const catalogTab = (name) => async (page) => {
  await admin("/marketplace/catalog")(page);
  await page.getByRole("tab", { name }).click();
};
/** Both groups, every product of them, and nothing here that could change one. */
const catalogDuplicates = async (page) => {
  await catalogTab("محصول‌های تکراری")(page);
  await page.getByRole("region", { name: /^محصول‌های تکراری/ }).first().waitFor();
  check((await page.locator("main tbody tr").count()) === 4, "two groups of two products");
  check((await page.getByRole("tabpanel").getByRole("button").count()) === 0, "no command among the duplicates");
};
/** Opportunities that wait to be cancelled: the view is in the address and survives a reload. */
const pastEndOpportunities = async (page) => {
  await admin("/marketplace/opportunities")(page);
  await page.getByRole("tab", { name: "در انتظار لغو" }).click();
  await page.waitForURL(/attention=unactivated_past_end/);
  await page.reload({ waitUntil: "networkidle" });
  await page.locator('p[role="note"]').evaluateAll((els) => els.forEach((el) => { el.style.display = "none"; }));
  await page.getByRole("link", { name: "فرصت نمونه که زمانش گذشته است" }).waitFor();
  check((await page.locator("main tbody tr").count()) === 1, "only the opportunity that waits to be cancelled");
};
/** A failed connection check says so, names the status and code, and never carries the words of a success. */
const finnotechCheckFailed = async (page) => {
  await admin("/system/external-services/finnotech")(page);
  await page.locator("main select").filter({ has: page.locator('option[value="kyb:company-info:get"]') }).selectOption("kyb:company-info:get");
  await page.getByRole("button", { name: "بررسی اتصال", exact: true }).click();
  const banner = page.getByText("بررسی اتصال ناموفق بود.");
  await banner.waitFor();
  const text = await banner.innerText();
  check(text.includes("وضعیت HTTP: 400") && text.includes("SYNTHETIC_CODE"), "the failed check names the status and the provider's code");
  check(!/DONE|توکن صادر کرد/.test(text), "the failed check does not read as a success");
  await banner.scrollIntoViewIfNeeded();
};
const catalogEntry = async (page) => {
  await catalogTab("واحدها")(page);
  await page.locator("main summary").first().click();
  await page.getByRole("button", { name: "ذخیرهٔ نام‌ها" }).waitFor();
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

/** A company registers in three steps: each answers for its own fields, what was typed stays, and one request goes out at the end. SIMULATED. */
const companySteps = (lang, stop) => async (page) => {
  await open(lang === "en" ? "/en/auth/register" : "/auth/register")(page);
  const sent = [];
  await page.route("**/api/v1/auth/register/start", (r) => {
    sent.push(r.request().postDataJSON());
    return r.fulfill({ json: { registrationRequestId: "00000000-0000-4000-8000-0000000009c1", challengeId: "00000000-0000-4000-8000-0000000009c2" } });
  });
  await page.locator('[role="group"][aria-labelledby="reg-question"]').getByRole("button").nth(1).click();
  const next = page.locator('form button[type="submit"]');
  const back = page.locator('form button[type="submit"] + button');
  const titled = (n) => page.waitForFunction((d) => document.activeElement?.id === "reg-part" && document.activeElement.textContent.includes(d), lang === "fa" ? "۰۱۲۳"[n] : String(n));
  await page.locator("#reg-legal-name").fill("SYNTHETIC COMPANY");
  await page.locator("#reg-country").selectOption("IR");
  await page.locator("#reg-company-type").selectOption({ index: 1 });
  await page.locator("#reg-registration-number").fill("000001");
  await next.click();
  await titled(2);
  if (stop === "ceo") return check((await page.locator('form [aria-invalid="true"]').count()) === 0 && (await page.locator("#reg-email").count()) === 0, "the second step alone and without messages");
  await next.click();
  await page.waitForFunction(() => document.activeElement?.id === "reg-ceo-first-name");
  check((await page.locator('form [aria-invalid="true"]').count()) === 3, "a message for each empty field of this step only");
  await page.locator("#reg-ceo-first-name").fill("SYNTHETIC");
  await page.locator("#reg-ceo-last-name").fill("CEO");
  await page.locator("#reg-ceo-nationality").selectOption("IR");
  await next.click();
  await titled(3);
  await back.click();
  await titled(2);
  check((await page.locator("#reg-ceo-last-name").inputValue()) === "CEO", "what was typed kept on the way back");
  await next.click();
  await titled(3);
  await page.locator("#reg-email").fill("synthetic@example.test");
  check(sent.length === 0, "nothing sent before the last step");
  if (stop === "contact") return;
  await page.locator("#reg-terms").check();
  await next.click();
  await page.locator("#reg-otp, [id^='reg-otp']").first().waitFor();
  const [body] = sent;
  check(sent.length === 1 && body.legalName === "SYNTHETIC COMPANY" && body.ceoLastName === "CEO" && body.registrationNumber === "000001" && body.termsAccepted === true, "one request with all three steps");
};

/** What follows registration depends on the country of the company; without a country nothing is promised. */
const companyNote = (lang) => async (page) => {
  await open(lang === "en" ? "/en/auth/register" : "/auth/register")(page);
  await page.locator('[role="group"][aria-labelledby="reg-question"]').getByRole("button").nth(1).click();
  const [iran, abroad] = lang === "en"
    ? [/company national identifier/, /registered outside Iran is not available yet/]
    : [/شناسهٔ ملی شرکت/, /خارج از ایران هنوز در دسترس نیست/];
  const country = page.locator("#reg-country");
  const shown = async (expected) => {
    for (const note of [iran, abroad]) {
      await page.getByText(note).waitFor({ state: note === expected ? "visible" : "detached" });
    }
  };
  await shown(null);
  await country.selectOption("IR");
  await shown(iran);
  await country.selectOption("AF");
  await shown(abroad);
};

// ---- Main forms after the session ended. Every answer is SIMULATED; no identity service runs. ----
const OPPORTUNITY = "00000000-0000-4000-8000-0000000007c1";
const DRAFT_TITLE = "Sample title that must not be lost";
const words = {
  fa: { signIn: "ورود در برگهٔ تازه", resume: "وارد شدم، ادامه", confirm: "بررسی کردم", offer: "ثبت پیشنهاد" },
  en: { signIn: "Sign in in a new tab", resume: "I have signed in, continue", confirm: "I have checked it", offer: "Submit offer" },
};
const simulatedCompetition = (ruleVersion) => ({
  opportunityId: OPPORTUNITY, title: "Synthetic competition", priceUnit: "USD/t", quantityUnit: "t", mode: "auction", divisible: true,
  transactionCurrency: "USD", basePrice: "100", priceStep: "1", maxPriceStep: null, quantityCap: "500", minimumQuantity: "10", quantityStep: "10",
  priceWeight: "70", quantityWeight: "30", minAllocationQuantity: null, minTotalAllocation: null, maxWinnerCount: null, fullCompletionRequired: false,
  startTime: new Date(Date.now() - 3_600_000).toISOString(), endTime: new Date(Date.now() + 86_400_000).toISOString(), withdrawalDeadline: null,
  ruleVersion, status: "open", outcomeReason: null, activeOfferCount: 0, viewerIsOrganizer: false, viewerCanParticipate: true,
  complianceRequired: false, viewerComplianceComplete: null, serverTime: new Date().toISOString(),
});
const simulatedAccount = (id) => ({
  userAccountId: id, email: `${id}@example.test`, accountCategory: "non_iranian_individual", registrationLifecycle: "active_restricted",
  emailVerified: true, passwordSet: true, limitedDashboard: true, verificationRequired: true, participationBlocked: true,
  mobile: { recorded: false, e164Masked: null, ownershipMatchStatus: "not_checked", accessVerified: false, manuallyVerified: false, smsDeliverySupported: null, usableForRecovery: false },
  verificationCases: [], visualKyc: "not_submitted", passportRecorded: false, nextSteps: [],
  providers: { shahkar: true, smsOtp: true, visualKyc: true, corporateKyb: true }, companyIdentifiersRecorded: false,
});

const CONSENT_PATH = "/api/v1/auth/verification/identity-consent";
/** A notice as identity-service will serve it. The words are samples; the real ones come from the owner. */
const consentOf = (kind, number, acceptedAt) => ({ kind, acceptedAt, version: {
  id: `00000000-0000-4000-8000-0000000009c${number}`, number, privacyPolicy: { version: "sample-1" },
  textFa: `متن نمونهٔ اطلاع‌رسانی، نسخهٔ ${number}. این متن فقط چیدمان صفحه را نشان می‌دهد.\n\nبند دوم نمونه: داده‌های این مرحله ساختگی‌اند و جایی فرستاده نمی‌شوند.`,
  textEn: `Sample notice, version ${number}. This text only shows the layout of the page.\n\nSecond sample paragraph: the data of this step is synthetic and is sent nowhere.`,
  checkboxFa: "متن نمونه را خوانده‌ام و با آن موافقم.", checkboxEn: "I have read the sample text and agree to it.",
} });

async function mainForm(page, lang, route, reads = () => null, me = {}) {
  const server = { signedIn: true, account: "account-one", failReads: false, denied: false, answer: "accept", ruleVersion: "1", offer: null, commands: [] };
  await page.route("**/api/v1/**", async (r) => {
    const { pathname } = new URL(r.request().url());
    const json = (status, body) => r.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (pathname === "/api/v1/auth/logout") { server.signedIn = false; return json(200, {}); }
    if (!server.signedIn) return json(401, { code: "UNAUTHORIZED" });
    if (pathname === "/api/v1/auth/session/me") return json(200, { ...simulatedAccount(server.account), ...me });
    if (pathname === "/api/v1/auth/session") return json(200, { userAccountId: server.account, registrationLifecycle: "active_restricted", email: `${server.account}@example.test`, csrfToken: "synthetic", absoluteExpiresAt: new Date(Date.now() + 3_600_000).toISOString() });
    if (r.request().method() !== "GET") {
      const body = r.request().postDataJSON();
      server.commands.push({ ...body, key: r.request().headers()["idempotency-key"] });
      const refusal = server.refuse?.(pathname);
      if (refusal) return json(422, refusal);
      if (server.answer === "rules") return json(422, { code: "RULES_NOT_ACCEPTED", message: "synthetic", details: { ruleVersion: server.ruleVersion } });
      if (server.answer !== "lost") {
        server.offer = {
          versionId: "00000000-0000-4000-8000-0000000007d1", versionNo: 1, unitPrice: body.unitPrice, quantity: body.quantity, allOrNothing: false,
          minAcceptableQuantity: null, submissionTime: new Date().toISOString(), registrationNumber: "SYN-1", automatic: false, effective: true,
        };
      }
      if (server.answer !== "accept") return r.abort();
      return json(200, { status: "accepted", versionNo: 1, registrationNumber: "SYN-1", submissionTime: new Date().toISOString(), rank: 1 });
    }
    if (server.failReads) return json(503, { code: "UNAVAILABLE" });
    if (server.denied) return json(403, { code: "FORBIDDEN" });
    const read = reads(pathname);
    if (read === 404) return json(404, { code: "NOT_FOUND" });
    if (read) return json(200, read);
    if (pathname === CONSENT_PATH) return json(200, consentOf(new URL(r.request().url()).searchParams.get("kind"), 1, at(-1)));
    if (pathname === "/api/v1/opportunities/catalog") return json(200, { categories: [], products: [], units: [], packaging: [], deliveryBases: [] });
    if (pathname.endsWith("/ranking")) return json(200, { opportunityId: OPPORTUNITY, version: "1", serverTime: new Date().toISOString(), entries: [] });
    if (pathname.endsWith("/my-offer")) {
      const mine = server.offer && { offerId: "00000000-0000-4000-8000-0000000007e1", status: "active", alias: "P-1", rank: 1, exitReason: null, exitedAt: null, currentVersionId: server.offer.versionId };
      return json(200, { offer: mine, automaticBidding: null, versions: server.offer ? [server.offer] : [], rejections: [] });
    }
    if (pathname === `/api/v1/competitions/${OPPORTUNITY}`) return json(200, simulatedCompetition(server.ruleVersion));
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
/** Signing out from the held page itself drops the text, also for the next sign-in. */
const draftSignedOut = async (page) => {
  const f = await typedDraft(page, "fa");
  f.server.signedIn = false;
  await f.readSession();
  await f.held("ended", f.title, DRAFT_TITLE);
  await page.locator('[class*="accountButton"]').click();
  await page.locator('[class*="accountButton"] + div').getByRole("button", { name: "خروج", exact: true }).click();
  await page.waitForURL(/\/auth\/login\?logged_out=1/);
  f.server.signedIn = true;
  await page.goto(`${BASE}/opportunities/new`, { waitUntil: "load" });
  await page.waitForFunction(() => document.body.textContent.includes("account-one@example.test"));
  check((await f.title.inputValue()) === "" && (await page.locator("[data-session-hold]").count()) === 0, "no text and no hold after sign-out");
};
/** The step row at every phone and tablet width: no overflow, no overlap, whole numbers, full touch targets. */
const draftSteps = (lang) => async (page) => {
  await mainForm(page, lang, "/opportunities/new");
  const { height } = page.viewportSize();
  const { width: chosen } = page.viewportSize();
  for (const width of [320, 344, 360, 361, 375, 390, 412, 430, 480, 481, 540, 600, 767, 768, 900, 1024, 1180, 1181, 1440, chosen]) {
    await page.setViewportSize({ width, height });
    const steps = await page.locator('ol:has(button[aria-current="step"]) button').evaluateAll((els) => els.map((el) => {
      const box = (node) => { const r = node.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width, height: r.height }; };
      return { button: box(el), number: box(el.querySelector('span[aria-hidden="true"]')) };
    }));
    check(steps.length === 6, `six stages at ${width}`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `no sideways scrolling at ${width}`);
    for (const { button, number } of steps) {
      check(button.width >= 43.5 && button.height >= 43.5, `a full touch target at ${width}, got ${button.width}x${button.height}`);
      check(number.left >= button.left - 0.5 && number.right <= button.right + 0.5, `the number inside its stage at ${width}`);
      check(button.left >= 0 && button.right <= width, `the stage inside the page at ${width}`);
    }
    const row = steps.map((s) => s.button).sort((a, b) => a.left - b.left);
    check(row.every((b, i) => i === 0 || b.left >= row[i - 1].right), `stages that do not overlap at ${width}`);
  }
};
/** D-019: a returned draft opens in the form, with the reviewer's reason above it. */
const draftReturned = (lang) => async (page) => {
  const reason = lang === "fa" ? "قیمت پایه با برگهٔ محصول یکی نیست.\nمقدار کل را هم بازبینی کنید." : "The base price differs from the product sheet.\nPlease check the total quantity too.";
  const draft = listed(9, { opportunityId: OPPORTUNITY, state: "Draft", viewerIsOrganizer: true, rowVersion: "2", publishedAt: null, lastRejection: { reason, decidedAt: at(-2) } });
  const f = await mainForm(page, lang, `/opportunities/${OPPORTUNITY}?edit=1`, (pathname) =>
    pathname === `/api/v1/opportunities/${OPPORTUNITY}` ? draft : pathname.endsWith("/documents") ? { items: [] } : null);
  const notice = page.locator("main").getByText(reason.split("\n")[0]);
  await notice.waitFor();
  check((await notice.innerText()).trim() === reason, "the whole reason with its line break");
  check((await page.locator("main form").count()) === 1, "the form of the draft under the reason");
  check(f.server.commands.length === 0, "no command");
};
/** A schedule the server refuses at submission: the form returns to its stage and names the rule and the hours. */
const draftRefusedSchedule = (code, details, said) => (lang) => async (page) => {
  const category = "00000000-0000-4000-8000-0000000007f1";
  const label = (text) => ({ labelFa: text, labelEn: text });
  const draft = listed(9, {
    opportunityId: OPPORTUNITY, state: "Draft", viewerIsOrganizer: true, rowVersion: "2", publishedAt: null, categoryId: category,
    startTime: at(48), endTime: at(60), specifications: {}, documentRequirements: [],
  });
  const template = { templateVersionId: "t1", versionNo: 1, quantityUnits: [], priceUnits: [], packagingCodes: [], attributes: [], documentRequirements: [] };
  const catalog = {
    categories: [{ categoryId: category, parentCategoryId: null, code: "synthetic", descriptionFa: null, descriptionEn: null, template, ...label("Synthetic category") }],
    products: [], units: [{ code: "t", kind: "quantity", ...label("t") }, { code: "USD/t", kind: "price", ...label("USD/t") }], packaging: [], deliveryBases: [],
  };
  const f = await mainForm(page, lang, `/opportunities/${OPPORTUNITY}?edit=1&step=6`, (pathname) =>
    pathname === "/api/v1/opportunities/catalog" ? catalog : pathname === `/api/v1/opportunities/${OPPORTUNITY}` ? draft : pathname.endsWith("/documents") ? { items: [] } : null);
  f.server.refuse = (pathname) => (pathname.endsWith("/submit") ? { code, message: "synthetic", details } : null);
  await page.getByRole("button", { name: lang === "fa" ? "ارسال برای تأیید" : "Send for approval" }).click();
  const alert = page.locator("main form").getByText(said[lang][0]);
  await alert.waitFor();
  for (const part of said[lang]) check((await alert.innerText()).includes(part), `the refusal names ${part}`);
  check((await page.locator('ol button[aria-current="step"] span[aria-hidden="true"]').innerText()).trim() === (lang === "fa" ? "۵" : "5"), "the schedule stage");
  check(await alert.evaluate((el) => { const b = el.getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight; }), "the refusal in view");
  check(f.server.commands.length === 1, "one submission");
};
const outsideHours = draftRefusedSchedule(
  "OUTSIDE_OPERATING_HOURS",
  { reason: "ENDS_AFTER_CLOSING", field: "endTime", weekday: "saturday", open: "08:00", close: "20:00", timeZone: "Asia/Tehran" },
  { fa: ["ساعت‌های مجاز برگزاری", "شنبه", "۰۸:۰۰", "۲۰:۰۰"], en: ["operating hours", "Saturday", "08:00", "20:00"] },
);
const endsAfterDelivery = draftRefusedSchedule(
  "COMPETITION_ENDS_AFTER_DELIVERY_START",
  { field: "endTime", deliveryStart: "2026-12-24", latestEnd: "2026-12-23T20:30:00.000Z" },
  { fa: ["پیش از تاریخ شروع تحویل", "دیرترین زمان پایان مجاز"], en: ["before the delivery start date", "Latest permitted end", "24 Dec 2026"] },
);
const filledOffer = async (page, lang) => {
  const f = await mainForm(page, lang, `/market/${OPPORTUNITY}/compete`);
  const price = page.locator("#offer-price");
  await price.fill("123");
  await page.locator("#offer-quantity").fill("100");
  await page.locator("#offer-rules").check();
  return { ...f, price, send: page.getByRole("button", { name: words[lang].offer, exact: true }) };
};
/** The tabs of the workspace: a link opens the tab of its target, a typed offer outlives the way there, and leaving asks first. */
const workspaceTabs = (lang) => async (page) => {
  const f = await filledOffer(page, lang);
  const tab = (id) => page.locator(`#competition-tab-${id}`);
  await page.locator('form a[href="#conditions"]').click();
  await page.locator("#conditions").waitFor();
  await page.waitForURL(/\?tab=conditions$/);
  check((await page.evaluate(() => document.activeElement?.id)) === "competition-tab-conditions", "the focus on the opened tab");
  check((await tab("live").innerText()).includes(lang === "fa" ? "ارسال‌نشده" : "not sent"), "the tab with the typed offer to say so");
  check((await tab("autobid").getAttribute("aria-disabled")) === "true", "no automatic bidding before an offer");
  check((await page.locator("#my-offer").textContent()).includes(lang === "fa" ? "پس از ثبت نخستین پیشنهاد باز می‌شود" : "opens after your first offer"), "the reason for the closed tab in plain sight");
  await tab("autobid").click({ force: true });
  check((await tab("conditions").getAttribute("aria-selected")) === "true", "a closed tab not to open");
  let asked = 0;
  const stay = (dialog) => { asked += 1; return dialog.dismiss(); };
  page.on("dialog", stay);
  await page.locator(`main header a[href$="/market/${OPPORTUNITY}"]`).click();
  await page.waitForTimeout(300);
  check(asked === 1 && page.url().includes("/compete"), "the way out to ask first, and to stay when refused");
  page.off("dialog", stay);
  await tab("live").click();
  check((await f.price.inputValue()) === "123" && (await page.locator("#offer-rules").isChecked()), "the typed offer kept");
  await tab("conditions").click();
  await page.reload();
  await page.locator("#conditions").waitFor();
  check((await tab("conditions").getAttribute("aria-selected")) === "true" && f.server.commands.length === 0, "the same tab after a refresh, and no command");
};
/** D-242: the competition is paused while an offer is typed. The offer is refused, its text stays, every control but the stop of automatic bidding closes, and no cause is named. */
const competitionPaused = (lang) => async (page) => {
  const version = {
    versionId: "00000000-0000-4000-8000-0000000007d1", versionNo: 1, unitPrice: "120", quantity: "100", allOrNothing: false, minAcceptableQuantity: null,
    submissionTime: at(-0.5), registrationNumber: "SYN-1", automatic: false, effective: true,
  };
  const mine = {
    offer: { offerId: "00000000-0000-4000-8000-0000000007e1", status: "active", alias: "P-1", rank: 1, exitReason: null, exitedAt: null, currentVersionId: version.versionId },
    automaticBidding: { status: "active", limitPrice: "130", intervalSeconds: 60, nextCheckAt: at(0.02), stopReason: null, holdReason: null }, versions: [version], rejections: [],
  };
  let paused = {};
  const f = await mainForm(page, lang, `/market/${OPPORTUNITY}/compete`, (pathname) =>
    pathname === `/api/v1/competitions/${OPPORTUNITY}` ? { ...simulatedCompetition("1"), withdrawalDeadline: at(5), activeOfferCount: 1, ...paused }
      : pathname.endsWith("/my-offer") ? mine : null);
  const price = page.locator("#offer-price");
  await price.fill("124");
  await page.locator("#offer-rules").check();
  check(await page.locator("#withdraw button").isEnabled(), "a withdrawal possible while the field is absent");
  f.server.refuse = () => { paused = { paused: true }; return { code: "OFFER_REJECTED", reason: "COMPETITION_FROZEN", serverTime: at(0) }; };
  await page.locator('#my-offer button[type="submit"]').click();
  const notice = page.locator("#competition-paused");
  await notice.waitFor();
  check(!/برگزارکننده|هویت|organi[sz]er|identity/i.test(await notice.innerText()), "a notice that names no cause");
  check((await price.inputValue()) === "124" && (await price.isDisabled()), "the typed price kept, in a closed form");
  check(await page.locator('#my-offer button[type="submit"]').isDisabled() && await page.locator("#withdraw button").isDisabled(), "no offer and no withdrawal");
  check((await page.locator("[data-bottom-bar]").count()) === 0, "no bar that offers a revision");
  await page.locator("#competition-tab-autobid").click();
  await page.locator("#autobid-limit").waitFor();
  const closed = await page.locator("#autobid input, #autobid button").evaluateAll((els) => els.map((el) => el.matches(":disabled")));
  check(closed.join() === "true,true,true,false", `automatic bidding can only be stopped, got ${closed}`);
  await page.locator("#competition-tab-live").click();
  await price.waitFor();
  check(f.server.commands.length === 1, "one offer sent");
};
/** Paused before the first offer: automatic bidding waits for the resumption too, and the page says so. */
const competitionPausedFirst = (lang) => async (page) => {
  await mainForm(page, lang, `/market/${OPPORTUNITY}/compete`, (pathname) =>
    pathname === `/api/v1/competitions/${OPPORTUNITY}` ? { ...simulatedCompetition("1"), withdrawalDeadline: at(5), paused: true }
      : pathname.endsWith("/my-offer") ? { offer: null, automaticBidding: null, versions: [], rejections: [] } : null);
  await page.locator("#competition-paused").waitFor();
  const later = lang === "fa" ? "پس از ازسرگیری رقابت و ثبت نخستین پیشنهاد" : "after the competition resumes and you submit your first offer";
  await page.locator("#my-offer").getByText(later).waitFor(); // the offer arrives in an answer of its own, after the notice
  check((await page.locator("#competition-tab-autobid").getAttribute("title"))?.includes(later), "the same reason on the closed tab");
};
/** The page of an opportunity says that its competition is paused, and invites nobody to enter it. */
const opportunityPaused = (lang) => async (page) => {
  await mainForm(page, lang, `/market/${OPPORTUNITY}`, (pathname) =>
    pathname === `/api/v1/opportunities/${OPPORTUNITY}` ? listed(1, { opportunityId: OPPORTUNITY })
      : pathname.endsWith("/documents") ? { items: [] }
      : pathname === `/api/v1/competitions/${OPPORTUNITY}` ? { ...simulatedCompetition("1"), paused: true } : null);
  await page.locator("#opportunity-paused").waitFor();
  const text = await page.locator("main").first().innerText();
  check(!(lang === "fa" ? /ورود به رقابت|رقابت باز است/ : /Enter the competition|The competition is open/).test(text), "no invitation into a paused competition");
};
/** What a current test account with a test verification gets (D-362), SIMULATED. */
const TEST_ACCOUNT = () => ({ syntheticTest: { current: true, endsAt: at(100), testVerifiedAt: at(-5) } });
/** Such an account is named as one and is not told that nothing is accepted; a refusal does not point to verification. */
const marketTestAccount = (lang, reasons) => async (page) => {
  const [name, refused, wrong] = lang === "fa" ? ["حساب آزمایشی", "حساب شما اکنون نمی‌تواند در معامله شرکت کند.", /برای حساب شما فعال نیست|وضعیت احراز هویت را ببینید/]
    : ["Test account", "Your account cannot take part in transactions now.", /not active for your account|See your verification status/];
  await mainForm(page, lang, `/market/${OPPORTUNITY}/compete`, (pathname) =>
    pathname === `/api/v1/opportunities/${OPPORTUNITY}` ? listed(1, { opportunityId: OPPORTUNITY })
      : pathname.endsWith("/documents") ? { items: [] }
      : pathname === `/api/v1/competitions/${OPPORTUNITY}` ? { ...simulatedCompetition("1"), viewerCanParticipate: false, viewerParticipationReasons: reasons ?? ["RESTRICTED"] } : null, TEST_ACCOUNT());
  await page.locator("main").getByText(name, { exact: true }).waitFor();
  await page.locator("main").getByText(refused, { exact: true }).waitFor();
  const given = page.locator("main li", { hasText: lang === "fa" ? /منتظر پذیرش شماست|بدهی کارمزد سررسیدگذشته|اینجا نمایش داده نمی‌شود/ : /waiting for your acceptance|overdue fee debt|not shown here/ });
  check((await given.count()) === (reasons?.length ?? 1), "one sentence for each reason");
  check((await page.locator('main li a[href$="/account/legal"]').count()) === (reasons ? 1 : 0), "a way to the texts only when they are the reason");
  check(!wrong.test(await page.locator("main").first().innerText()), "no sentence against the notice");
};
/** The verification page names a test account and keeps the real status below. */
const verificationTestAccount = (lang) => async (page) => {
  await mainForm(page, lang, "/verification", () => null, TEST_ACCOUNT());
  await page.getByText(lang === "fa" ? "حساب آزمایشی: جاری، با تأیید آزمایشی" : "Test account: Current, with a test verification").waitFor();
  await page.locator("#journey-status-title").waitFor();
};
/** An account that may not act: every marketplace page says so first, and no sentence below blames the account or invites it. */
const marketNotActive = (lang) => async (page) => {
  const [title, closed, wrong] = lang === "fa"
    ? ["ثبت برای حساب شما فعال نیست", "شرکت در رقابت فعلاً ممکن نیست.", /رقابت باز است|وضعیت احراز هویت را ببینید/]
    : ["Submitting is not active for your account", "Taking part is not possible for now.", /The competition is open|See your verification status/];
  await mainForm(page, lang, `/market/${OPPORTUNITY}`, (pathname) =>
    pathname === `/api/v1/opportunities/${OPPORTUNITY}` ? listed(1, { opportunityId: OPPORTUNITY })
      : pathname.endsWith("/documents") ? { items: [] }
      : pathname === `/api/v1/competitions/${OPPORTUNITY}` ? { ...simulatedCompetition("1"), viewerCanParticipate: false } : null);
  const said = async () => {
    await page.locator("main").getByText(title, { exact: true }).waitFor();
    await page.locator("main").getByText(closed, { exact: true }).waitFor();
    check(!wrong.test(await page.locator("main").first().innerText()), "no sentence against the notice");
  };
  await said();
  await page.goto(`${page.url()}/compete`, { waitUntil: "load" });
  await said();
};
/** Of two running offers only the one in the paused competition says so. */
const offersPaused = (lang) => async (page) => {
  await mainForm(page, lang, "/offers", (pathname) =>
    pathname === "/api/v1/offers" ? { items: [offered(1, { paused: true }), offered(3)], nextCursor: null, serverTime: at(0) } : null);
  const cards = page.locator("#group-active article");
  await cards.nth(1).waitFor();
  const word = lang === "fa" ? "متوقف موقت" : "Paused";
  const said = (await cards.allInnerTexts()).map((text) => text.toLowerCase().includes(word.toLowerCase()));
  check(said.join() === "true,false", `the pause on its own card only, got ${said}`);
};
/** The right to see the competition was withdrawn meanwhile: the typed offer goes with it. */
const offerRevoked = async (page) => {
  const f = await filledOffer(page, "fa");
  f.server.signedIn = false;
  await f.send.click();
  await f.held("ended", f.price, "123");
  Object.assign(f.server, { signedIn: true, denied: true });
  await page.getByRole("button", { name: f.resume }).click();
  await f.price.waitFor({ state: "detached" });
  check(f.server.commands.length === 0, "no offer after the right was withdrawn");
};
/** The rules changed meanwhile: said as such, not as an offer that was judged and refused. */
const offerRulesChanged = (lang) => async (page) => {
  const f = await filledOffer(page, lang);
  Object.assign(f.server, { answer: "rules", ruleVersion: "2" });
  await f.send.click();
  await page.locator("form").getByRole("alert").getByText(lang === "fa" ? "قواعد رقابت تغییر کرده است." : "The competition rules changed.").waitFor();
  check((await f.price.inputValue()) === "123" && f.server.commands.length === 1, "the text kept and one command");
  // The page reads the new version by itself; the consent to the old one must not count for it.
  await page.waitForFunction(() => !document.querySelector("#offer-rules").checked);
  check((await f.price.inputValue()) === "123" && (await f.send.isDisabled()), "no offer before a consent to the new rules");
  await page.locator("#offer-rules").check();
  f.server.answer = "accept";
  await f.send.click();
  await page.waitForFunction(() => document.querySelector("#offer-price")?.value === "");
  const versions = f.server.commands.map((c) => c.acceptedRuleVersion);
  check(versions.join() === "1,2", `each offer to carry the version that was ticked, got ${versions}`);
};
/** No answer and nothing recorded: the state is read, the text stays, and a repeat carries the same key. */
const offerLost = async (page) => {
  const f = await filledOffer(page, "fa");
  f.server.answer = "lost";
  await f.send.dblclick();
  await page.locator('form [role="alert"]').waitFor();
  await page.waitForFunction(() => ![...document.querySelectorAll("form button[type=submit]")].some((b) => b.disabled));
  check((await f.price.inputValue()) === "123" && f.server.commands.length === 1, "the text kept and one command");
  await page.waitForTimeout(500);
  check(f.server.commands.length === 1, "no automatic repeat");
  f.server.answer = "accept";
  await f.send.click();
  await page.waitForFunction(() => document.querySelector("#offer-price")?.value === "");
  const keys = f.server.commands.map((c) => c.key);
  check(keys.length === 2 && keys[0] && keys[0] === keys[1], "a repeat by the user with the same idempotency key");
};
/** No answer, but the offer was recorded: the page shows it instead of inviting a second one. */
const offerLostRecorded = async (page) => {
  const f = await filledOffer(page, "fa");
  f.server.answer = "lost-recorded";
  await f.send.click();
  await page.waitForFunction(() => document.querySelector("#offer-price")?.value === "");
  await page.locator('[aria-labelledby="position-title"]').getByText(/[۱1][۲2][۳3]/).first().waitFor();
  check(f.server.commands.length === 1, "one command");
};
/** An offer refused by an ended session: sent once only, by the user, after the review. */
const offerHeld = (lang, finish) => async (page) => {
  const f = await filledOffer(page, lang);
  const { price, send } = f;
  f.server.signedIn = false;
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
  await send.dblclick();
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

/** The notice also comes before typed passport details (kyc-eligibility.md §14.3). Every answer is SIMULATED. */
const typedConsent = (lang, stop) => async (page) => {
  const asked = [];
  await mainForm(page, lang, "/verification");
  await page.route(`**${CONSENT_PATH}*`, (r) => {
    const kind = new URL(r.request().url()).searchParams.get("kind");
    asked.push(kind);
    return r.fulfill({ json: stop === "none" ? { kind, version: null, acceptedAt: null } : consentOf(kind, 1, null) });
  });
  await page.reload({ waitUntil: "load" });
  if (stop === "none") await page.getByText(lang === "fa" ? "این مرحله هنوز باز نشده است" : "This step is not open yet").first().waitFor();
  else await page.locator("#consent-passport").waitFor();
  check(asked.length > 0 && asked.every((kind) => kind === "passport"), `the notice of the passport: ${asked}`);
  check((await page.locator("#passport-number").count()) === 0, "no passport field before the acceptance");
};
/** The passport step (D-209): dates in the calendar of the passport on both pages, one request, an expired passport, and an empty form. Every answer is SIMULATED. */
const passport = (lang, stop) => async (page) => {
  await mainForm(page, lang, "/verification");
  const sent = [];
  await page.route("**/verification/non-iranian/passport", (r) => {
    sent.push(r.request().postDataJSON());
    return r.fulfill({ status: 400, json: stop === "iranian" ? { code: "IRANIAN_PATH_REQUIRED", message: "synthetic", field: "nationalities" } : { code: "PASSPORT_EXPIRED", message: "synthetic", field: "expiresOn" } });
  });
  const submit = page.getByRole("button", { name: lang === "fa" ? "ارسال برای بررسی" : "Submit for review", exact: true });
  if (stop === "empty") {
    await page.locator("#passport-expiry").fill("2031/01");
    await submit.click();
    await page.waitForFunction(() => document.activeElement?.id === "passport-name");
    const marked = await page.locator('form [aria-invalid="true"]').evaluateAll((fields) => fields.map((field) => field.id));
    check(marked.join() === "passport-name,passport-nationality,passport-birth-date,passport-country,passport-number,passport-expiry", `every empty field marked: ${marked}`);
    return check(sent.length === 0, "no request from an incomplete form");
  }
  await page.locator("#passport-name").fill("SYNTHETIC HOLDER");
  await page.locator("#passport-nationality").selectOption("DE");
  await page.locator("#passport-second-nationality").selectOption("TR");
  await page.locator("#passport-birth-date").fill("1990/05/20");
  await page.locator("#passport-country").selectOption("DE");
  check((await page.locator('#passport-country option[value="IR"], #passport-nationality option[value="IR"], #passport-second-nationality option[value="IR"]').count()) === 0, "neither an Iranian passport nor Iran as a nationality");
  await page.locator("#passport-number").fill("SYNTHETIC1");
  await page.locator("#passport-expiry").fill("2031/01/31");
  await submit.dblclick();
  if (stop === "iranian") {
    await page.locator("#passport-nationality[aria-invalid='true']").waitFor();
    const said = lang === "fa" ? "نوع آن فعلاً به‌صورت برخط تغییر نمی‌کند" : "its type cannot be changed online at the moment";
    return check((await page.getByText(said).count()) === 3, "the reason in the message, at the field and in its help");
  }
  await page.locator("#passport-expiry[aria-invalid='true']").waitFor();
  await page.waitForFunction(() => document.activeElement?.id === "passport-expiry");
  check(JSON.stringify(sent) === JSON.stringify([{
    countryOfIssuance: "DE", passportNumber: "SYNTHETIC1", legalName: "SYNTHETIC HOLDER", nationalities: ["DE", "TR"], birthDate: "1990-05-20", expiresOn: "2031-01-31",
  }]), "one request with what the passport says");
};

/** The notice before the identity video (OD-119): nothing to send before the acceptance is recorded, and typed values outlive a new version. Every answer is SIMULATED. */
const identityConsent = (lang, stop) => async (page) => {
  const words = lang === "fa"
    ? { go: "موافقم، ادامه", unchecked: "برای ادامه، کادر را علامت بزنید.", changed: "متن تازه‌ای منتشر شده است.", none: "این مرحله هنوز باز نشده است", given: "موافقت شما در", send: "ارسال برای بررسی" }
    : { go: "I agree, continue", unchecked: "Tick the box to continue.", changed: "A new text was published.", none: "This step is not open yet", given: "Your agreement was recorded on", send: "Submit for review" };
  let served = stop === "none" ? { kind: "identity_video", version: null, acceptedAt: null } : consentOf("identity_video", 1, stop === "required" ? at(-1) : null);
  const kase = (caseKind, status) => ({ caseKind, status, correctionReason: null, updatedAt: at(-3) });
  await mainForm(page, lang, "/verification", (pathname) => (pathname === CONSENT_PATH ? served : null), {
    accountCategory: "legal_entity_operator", companyIdentifiersRecorded: true, representative: { boardListingFinished: true, identityEvidenceRecorded: false },
    mobile: { recorded: true, e164Masked: null, ownershipMatchStatus: "matched", accessVerified: true, manuallyVerified: false, smsDeliverySupported: true, usableForRecovery: false },
    verificationCases: [kase("company_kyb", "under_review"), kase("ceo_kyc", "in_progress"), kase("authority", "under_review")],
  });
  const video = page.locator("#selfie-video");
  const box = page.locator("#consent-identity_video");
  const go = page.getByRole("button", { name: words.go, exact: true });
  if (stop === "none") {
    await page.getByText(words.none).first().waitFor();
    return check((await video.count()) === 0 && (await box.count()) === 0, "nothing to agree to and nothing to send");
  }
  const sent = [];
  await page.route(`**${CONSENT_PATH}`, (r) => {
    if (r.request().method() !== "POST") return r.fallback();
    sent.push(r.request().postDataJSON());
    if (stop === "changed") {
      served = consentOf("identity_video", 2, null);
      return r.fulfill({ status: 409, json: { code: "CONSENT_VERSION_CHANGED", message: "synthetic" } });
    }
    served = consentOf("identity_video", served.version.number, at(0));
    return r.fulfill({ status: 200, json: { kind: "identity_video", acceptedAt: served.acceptedAt } });
  });
  if (stop === "required") {
    let videos = 0;
    await page.route("**/verification/iranian/visual-kyc", (r) => {
      videos += 1;
      served = consentOf("identity_video", 2, null);
      return r.fulfill({ status: 409, json: { code: "CONSENT_REQUIRED", message: "synthetic" } });
    });
    // Key by key: the 1st is a whole date on the way to the 15th and must not be rewritten before the 5.
    await page.locator("#birth-date").pressSequentially(lang === "fa" ? "1370/01/15" : "1991/04/14");
    check(/^(۱۳۷۰\/۰۱\/۱۵|1370\/01\/15|1991\/04\/14)$/.test(await page.locator("#birth-date").inputValue()), "the date as it was typed");
    await page.locator("#card-serial").fill("SYNTHETIC9");
    await video.setInputFiles({ name: "sample.mp4", mimeType: "video/mp4", buffer: Buffer.from("synthetic") });
    // With dashes a day that does not exist looks like an ISO day; it must be refused and never sent.
    const birthDay = await page.locator("#birth-date").inputValue();
    await page.locator("#birth-date").fill(lang === "fa" ? "1370-07-31" : "1991-02-30");
    await page.getByRole("button", { name: words.send, exact: true }).click();
    await page.locator('#birth-date[aria-invalid="true"]').waitFor();
    check(videos === 0, "a day that does not exist is not sent");
    await page.locator("#birth-date").fill(birthDay);
    await page.getByRole("button", { name: words.send, exact: true }).click();
    await box.waitFor();
    check(videos === 1 && (await video.count()) === 0 && !(await box.isChecked()), "the form closed and an empty box after the refusal");
    await box.check();
    await go.click();
    await video.waitFor({ state: "attached" });
    return check((await page.locator("#card-serial").inputValue()) === "SYNTHETIC9" && videos === 1, "the typed values kept, and nothing sent again by itself");
  }
  await box.waitFor();
  check(!(await box.isChecked()) && (await video.count()) === 0, "an empty box and no form before the acceptance");
  await go.click();
  await page.getByText(words.unchecked).waitFor();
  check(sent.length === 0, "no request without the tick");
  if (stop === "ask") return;
  await box.check();
  await go.dblclick();
  if (stop === "changed") {
    await page.getByText(words.changed).waitFor();
    check(!(await box.isChecked()) && (await video.count()) === 0, "the new text with an empty box");
  } else {
    await page.getByText(words.given).waitFor();
    check(await video.count() === 1, "the form after the acceptance");
  }
  check(JSON.stringify(sent) === JSON.stringify([{ kind: "identity_video", versionId: "00000000-0000-4000-8000-0000000009c1", language: lang, accepted: true }]), "one acceptance of the text that was shown");
};

/** The provider refused the details, or is closed for the night: no rejection, the typed values stay, and unchanged details are not sent again. Every answer is SIMULATED. */
const videoAnswer = (lang, code) => async (page) => {
  const lost = code === "LOST"; // the CDN gave up first: a page of its own, and the video may have been sent on
  if (lost) await page.clock.install();
  const kase = (caseKind, status) => ({ caseKind, status, correctionReason: null, updatedAt: at(-3) });
  await mainForm(page, lang, "/verification", (pathname) => (pathname === CONSENT_PATH ? consentOf("identity_video", 1, at(-1)) : null), {
    accountCategory: "legal_entity_operator", companyIdentifiersRecorded: true, representative: { boardListingFinished: true, identityEvidenceRecorded: false },
    mobile: { recorded: true, e164Masked: null, ownershipMatchStatus: "matched", accessVerified: true, manuallyVerified: false, smsDeliverySupported: true, usableForRecovery: false },
    verificationCases: [kase("company_kyb", "under_review"), kase("ceo_kyc", "in_progress"), kase("authority", "under_review")],
  });
  let videos = 0;
  await page.route("**/verification/iranian/visual-kyc", (r) => {
    videos += 1;
    if (lost) return r.fulfill({ status: 504, contentType: "text/html", body: "<html><body><h1>504 Gateway Time-out</h1></body></html>" });
    return r.fulfill({ status: code === "VISUAL_KYC_NOT_COMPARED" ? 422 : 503, json: { code, message: "synthetic" } });
  });
  const answer = page.getByText(lost ? (lang === "fa" ? /پاسخ روشنی دریافت نشد و نتیجه معلوم نیست/ : /No clear answer was received and the result is not known/) : code === "VISUAL_KYC_NOT_COMPARED" ? (lang === "fa" ? /مقایسه‌ای انجام نداد/ : /made no comparison/) : lang === "fa" ? /حدوداً از ساعت ۲۳/ : /from about 23:00/);
  const send = page.getByRole("button", { name: lang === "fa" ? "ارسال برای بررسی" : "Submit for review", exact: true });
  await page.locator("#birth-date").fill(lang === "fa" ? "1370/01/15" : "1991/04/04");
  await page.locator("#card-serial").fill("SYNTHETIC9");
  await page.locator("#selfie-video").setInputFiles({ name: "sample.mp4", mimeType: "video/mp4", buffer: Buffer.from("synthetic") });
  await send.click();
  await answer.waitFor();
  check((await page.locator("#card-serial").inputValue()) === "SYNTHETIC9" && videos === 1, "typed values kept after one request");
  if (lost) {
    await page.getByText(lang === "fa" ? /ارسال دوباره تا حدود دو دقیقه بسته است/ : /sending again is closed for about two minutes/).waitFor();
    await page.getByRole("button", { name: lang === "fa" ? "ارسال برای بررسی" : "Submit for review", exact: true, disabled: true }).waitFor();
    const described = await page.getByRole("button", { name: lang === "fa" ? "ارسال برای بررسی" : "Submit for review", exact: true }).evaluate((button) => document.getElementById(button.getAttribute("aria-describedby"))?.textContent ?? "");
    check(/دو دقیقه بسته است|closed for about two minutes/.test(described), "the button says why it is closed");
    await page.locator("#card-serial").press("Enter");
    await page.clock.fastForward(121_000);
    await page.getByRole("status").filter({ hasText: lang === "fa" ? "زمان انتظار تمام شد." : "The waiting time is over." }).waitFor();
    await page.getByRole("button", { name: lang === "fa" ? "ارسال برای بررسی" : "Submit for review", exact: true, disabled: false }).waitFor();
    return check(videos === 1, `nothing sent while it was closed, nor by itself afterwards, got ${videos}`);
  }
  if (code !== "VISUAL_KYC_NOT_COMPARED") return;
  await send.click();
  await answer.waitFor();
  check(videos === 1, "unchanged details are not sent again");
  await page.locator("#card-serial").fill("SYNTHETIC8");
  await send.click();
  await page.waitForFunction(() => !document.querySelector("#card-serial").disabled);
  await answer.waitFor();
  check(videos === 2, `corrected details are sent, got ${videos}`);
};

/** The same notice before the mobile match and before the form of an Iranian company: closed, accepted, asked again for a new text, and never sent twice. Every answer is SIMULATED. */
const consentFirst = (lang, step, stop) => async (page) => {
  const kase = (caseKind, status) => ({ caseKind, status, correctionReason: null, updatedAt: at(-3) });
  // `person`: an individual, whose number is known from the registration; nothing is typed.
  const person = step === "person";
  const mobile = step === "mobile" || person;
  const kind = mobile ? "identity_video" : "company_documents";
  const typed = person ? [] : mobile ? [["#own-mobile", "09121234567"]] : [["#company-national-id", "00000000000"], ["#ceo-national-code", "0000000000"]];
  const send = mobile ? (lang === "fa" ? "بررسی مالکیت" : "Check ownership") : lang === "fa" ? "بررسی و ارسال برای کارشناس" : "Check and submit for review";
  let served = stop === "none" ? { kind, version: null, acceptedAt: null } : consentOf(kind, 1, null);
  const asked = new Set();
  await mainForm(page, lang, "/verification", () => null, person ? {
    accountCategory: "iranian_individual", verificationCases: [],
    mobile: { recorded: true, e164Masked: null, ownershipMatchStatus: "not_checked", accessVerified: false, manuallyVerified: false, smsDeliverySupported: true, usableForRecovery: false },
  } : {
    accountCategory: "legal_entity_operator", companyIdentifiersRecorded: mobile, representative: { boardListingFinished: mobile, identityEvidenceRecorded: false },
    verificationCases: mobile ? [kase("company_kyb", "under_review"), kase("ceo_kyc", "in_progress"), kase("authority", "under_review")] : [],
  });
  const accepted = [];
  await page.route(`**${CONSENT_PATH}*`, (r) => {
    if (r.request().method() === "GET") {
      asked.add(new URL(r.request().url()).searchParams.get("kind"));
      return r.fulfill({ json: served });
    }
    accepted.push(r.request().postDataJSON());
    served = consentOf(kind, served.version.number, at(0));
    return r.fulfill({ json: { kind, acceptedAt: served.acceptedAt } });
  });
  const bodies = [];
  await page.route(mobile ? "**/verification/mobile-ownership/start" : "**/verification/company/submit", (r) => {
    bodies.push(r.request().postDataJSON());
    served = consentOf(kind, 2, null);
    return r.fulfill({ status: 409, json: { code: "CONSENT_REQUIRED", message: "synthetic" } });
  });
  await page.reload({ waitUntil: "load" });
  const box = page.locator(`#consent-${kind}`);
  const button = page.getByRole("button", { name: send, exact: true });
  const first = person ? button : page.locator(typed[0][0]);
  if (stop === "none") await page.getByText(lang === "fa" ? "این مرحله هنوز باز نشده است" : "This step is not open yet").first().waitFor();
  else await box.waitFor();
  check([...asked].join() === kind, `the notice of this step only: ${[...asked]}`);
  check((await first.count()) === 0 && (await button.count()) === 0, "nothing to fill or send before the acceptance");
  if (stop !== "required") return;
  const go = page.getByRole("button", { name: lang === "fa" ? "موافقم، ادامه" : "I agree, continue", exact: true });
  await box.check();
  await go.click();
  for (const [field, value] of typed) await page.locator(field).fill(value);
  await button.click();
  await box.waitFor();
  check(bodies.length === 1 && !(await box.isChecked()) && (await first.count()) === 0, "closed again with an empty box after the refusal");
  await box.check();
  await go.click();
  await first.waitFor();
  for (const [field, value] of typed) check((await page.locator(field).inputValue()) === value, `${field} kept`);
  check(bodies.length === 1, "nothing sent again by itself");
  check(accepted.map((body) => `${body.kind} ${body.versionId.slice(-1)} ${body.language}`).join() === `${kind} 1 ${lang},${kind} 2 ${lang}`, "one acceptance for each text");
};

/** A company account after the company checks: the person named as CEO proves their identity (D-282). Every answer is SIMULATED. */
const representative = (lang, stop) => async (page) => {
  const kase = (caseKind, status) => ({ caseKind, status, correctionReason: null, updatedAt: at(-3) });
  const matched = { recorded: true, e164Masked: null, ownershipMatchStatus: "matched", accessVerified: true, manuallyVerified: false, smsDeliverySupported: true, usableForRecovery: false };
  await mainForm(page, lang, "/verification", () => null, {
    accountCategory: "legal_entity_operator", companyIdentifiersRecorded: true,
    representative: { boardListingFinished: true, identityEvidenceRecorded: false },
    verificationCases: [kase("company_kyb", "under_review"), kase("ceo_kyc", "in_progress"), kase("authority", "under_review")],
    ...(stop === "video" ? { mobile: matched } : {}),
  });
  if (stop === "video") return page.locator('input[type="file"]').waitFor({ state: "attached" });
  const field = page.locator("#own-mobile");
  await field.fill("0912");
  await page.getByRole("button", { name: lang === "fa" ? "بررسی مالکیت" : "Check ownership", exact: true }).click();
  await page.locator("#own-mobile[aria-invalid='true']").waitFor();
};

/** The selfie video recorded in the page, with the synthetic camera of the browser. The recording is read by the server's own check. */
const selfie = (lang, stop) => async (page) => {
  const words = lang === "fa"
    ? { open: "باز کردن دوربین", start: "شروع ضبط", stop: "پایان ضبط", again: "ضبط دوباره" }
    : { open: "Open the camera", start: "Start recording", stop: "Stop recording", again: "Record again" };
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.addInitScript((how) => {
    if (how === "file-only") delete window.MediaRecorder;
    const ask = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (wanted) => {
      window.askedFor = wanted;
      if (how === "denied") throw new DOMException("synthetic", "NotAllowedError");
      if (how !== "dark") return (window.cameraStream = await ask(wanted));
      const night = Object.assign(document.createElement("canvas"), { width: 640, height: 480 });
      setInterval(() => { const pen = night.getContext("2d"); pen.fillStyle = `rgb(${Date.now() % 9}, 4, 4)`; pen.fillRect(0, 0, 640, 480); }, 50);
      return (window.cameraStream = night.captureStream(15));
    };
  }, stop);
  await representative(lang, "video")(page);
  if (stop === "file-only") return check((await button(words.open).count()) === 0, "no camera button where the browser cannot record");
  check((await page.evaluate(() => window.askedFor)) === undefined, "the camera is not asked for before the person's own click");
  await button(words.open).click();
  if (stop === "denied") return page.getByRole("alert").filter({ hasText: lang === "fa" ? "مرورگر اجازه" : "did not allow" }).waitFor();
  await button(words.start).waitFor();
  check((await page.evaluate(() => window.askedFor.audio)) === false, "no microphone");
  await page.waitForFunction(() => document.querySelector("video")?.videoWidth > 0);
  if (stop === "live") return;
  if (stop === "hidden") {
    await page.getByRole("button", { name: lang === "fa" ? "بستن دوربین" : "Close the camera", exact: true }).click();
    await page.evaluate(() => {
      const ask = navigator.mediaDevices.getUserMedia;
      navigator.mediaDevices.getUserMedia = async (wanted) => {
        const opened = await ask(wanted);
        Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
        return opened;
      };
    });
    await button(words.open).click();
    await page.getByRole("alert").filter({ hasText: lang === "fa" ? "دوربین بسته شد" : "The camera was closed" }).waitFor();
    return check(await page.evaluate(() => window.cameraStream.getTracks().every((track) => track.readyState === "ended")), "no camera in a page that nobody sees");
  }
  if (stop === "chosen" || stop === "chosen-large") {
    const buffer = stop === "chosen" ? Buffer.from("synthetic") : Buffer.alloc(5 * 1024 * 1024 + 1);
    await page.locator("#selfie-video").setInputFiles({ name: "sample.mp4", mimeType: "video/mp4", buffer });
    await button(words.open).waitFor();
    return check(await page.evaluate(() => window.cameraStream.getTracks().every((track) => track.readyState === "ended")), "the camera goes off when a file is chosen instead, also one that is too large");
  }
  await button(words.start).dblclick();
  const cancel = button(lang === "fa" ? "لغو شروع" : "Cancel the start");
  await cancel.waitFor();
  if (stop === "counting") return;
  // For its first second the button ignores the second click of a double click.
  await page.waitForFunction(() => /[2۲]/.test(document.querySelector('[role="timer"]')?.textContent ?? ""));
  await cancel.click();
  await button(words.start).click();
  await page.waitForFunction(() => /^[3-9۳-۹]/.test(document.querySelector('[role="timer"]')?.textContent ?? ""));
  await button(words.stop).click();
  await button(words.again).waitFor();
  const advice = await page.getByText(lang === "fa" ? "تصویر تاریک به نظر می‌رسد" : "The picture looks dark").count();
  check(advice === (stop === "dark" ? 1 : 0), "advice for a dark picture only");
  if (stop === "dark") return;
  check(await page.evaluate(() => window.cameraStream.getTracks().every((track) => track.readyState === "ended")), "the camera is off after the recording");
  const recording = Buffer.from(await page.evaluate(async () => {
    const bytes = new Uint8Array(await (await fetch(document.querySelector("video[controls]").src)).arrayBuffer());
    let text = "";
    for (const byte of bytes) text += String.fromCharCode(byte);
    return btoa(text);
  }), "base64");
  const { readVideo } = await import("../../packages/shared/src/video-type.ts");
  const read = readVideo(recording);
  console.log(`selfie recording: ${recording.length} bytes, ${JSON.stringify(read)}`);
  check(read?.codecAllowed && read.durationMs > 1000 && read.durationMs < 60_000, `a recording that the server's check accepts: ${JSON.stringify(read)}`);
};

/** The image of a passport after its details: asked for once, refused by the scanner, arriving, or not taken yet. Every answer is SIMULATED. */
const passportImage = (lang, stop) => async (page) => {
  const words = lang === "fa"
    ? { send: "ارسال فایل", none: "یک فایل انتخاب کنید.", sent: "دریافت شد و اکنون بررسی امنیتی می‌شود", scanning: "در حال بررسی امنیتی است", refused: "در بررسی امنیتی رد شد", closed: "هنوز فعال نشده است" }
    : { send: "Send the file", none: "Choose a file.", sent: "was received and is now checked for security", scanning: "is being checked for security", refused: "did not pass the security check", closed: "is not active yet" };
  const account = {
    passportRecorded: true, uploadsOpen: !stop.endsWith("closed"), passportImage: stop.startsWith("refused") ? "infected" : stop === "scanning" ? "scanning" : "missing",
    verificationCases: [{ caseKind: "non_iranian_identity", status: "under_review", correctionReason: null, updatedAt: at(-3) }],
  };
  await mainForm(page, lang, "/verification", () => null, account);
  if (stop === "scanning" || stop.endsWith("closed")) {
    const rail = page.locator("#journey-rail button", { hasText: lang === "fa" ? "مشخصات گذرنامه" : "Passport details" });
    if (!(await rail.isVisible())) await page.locator('[aria-controls="journey-rail"]').click();
    await rail.click();
    await page.getByText(words[stop === "scanning" ? "scanning" : "closed"]).first().waitFor();
    if (stop === "refused-closed") check(await page.getByText(words.refused).isVisible(), "the refusal stays on the page while no file can be sent");
    return check((await page.locator("#file-passport").count()) === 0, "no file field while no file can be sent");
  }
  let requests = 0;
  await page.route("**/verification/non-iranian/passport/image", (r) => {
    requests += 1;
    check(r.request().headers()["content-type"].startsWith("multipart/form-data"), "the image goes as a file");
    account.passportImage = "scanning";
    return r.fulfill({ json: { scanStatus: "pending" } });
  });
  await page.locator("#file-passport").waitFor();
  check((await page.locator("#passport-number").count()) === 0, "the details are not asked for again");
  if (stop === "refused") return page.getByText(words.refused).waitFor();
  const send = page.getByRole("button", { name: words.send, exact: true });
  await send.click();
  await page.getByText(words.none).waitFor();
  check(requests === 0, "no request without a file");
  await page.waitForFunction(() => document.activeElement?.id === "file-passport");
  if (stop === "needed") return;
  await page.locator("#file-passport").setInputFiles({ name: "sample.png", mimeType: "image/png", buffer: Buffer.from("synthetic") });
  await send.dblclick();
  await page.getByText(words.sent).waitFor();
  check(requests === 1, `one request: ${requests}`);
  check((await page.locator("#file-passport").count()) === 0, "the form is gone after the image was taken");
};
/** A company registered outside Iran (D-209): the details, the passport with them in one request, and a file. Every answer is SIMULATED. */
const foreignCompany = (lang, stop) => async (page) => {
  const words = lang === "fa"
    ? { next: "ادامه: گذرنامهٔ مدیرعامل", send: "ارسال شرکت و گذرنامه برای بررسی", back: "رفتن به مشخصات شرکت", view: "مشاهده مرحله بعد", file: "ارسال فایل", none: "یک فایل انتخاب کنید.", needed: "فایل لازم است" }
    : { next: "Continue to the CEO's passport", send: "Submit company and passport for review", back: "Go to the company details", view: "View next step", file: "Send the file", none: "Choose a file.", needed: "File needed" };
  const kase = (caseKind) => ({ caseKind, status: "under_review", correctionReason: null, updatedAt: at(-3) });
  const files = { registration: stop === "file" ? "infected" : "missing", "ceo-passport": "scanning", "signing-authority": "clean" };
  const submitted = stop === "file" || stop === "waiting";
  await mainForm(page, lang, "/verification", () => null, {
    accountCategory: "legal_entity_operator", representative: { boardListingFinished: false, identityEvidenceRecorded: false },
    providers: { shahkar: false, smsOtp: false, visualKyc: false, corporateKyb: false },
    verificationCases: submitted ? ["company_kyb", "ceo_kyc", "authority"].map(kase) : [],
    foreignCompany: { ceoStepAvailable: stop !== "iranian-ceo", submitted, uploadsOpen: stop === "file", files },
  });
  if (stop === "waiting" || stop === "iranian-ceo") {
    await page.locator("#panel-title").waitFor();
    return check((await page.locator("form input").count()) === 0, "no form while there is nothing to enter");
  }
  if (stop === "file") {
    await page.locator("header", { has: page.locator("#panel-title") }).getByText(words.needed, { exact: true }).waitFor();
    await page.getByRole("button", { name: words.file, exact: true }).click();
    return page.getByText(words.none).waitFor();
  }
  const sent = [];
  await page.route("**/verification/company/foreign/submit", (r) => {
    sent.push(r.request().postDataJSON());
    return r.fulfill({ status: 400, json: { code: "PASSPORT_EXPIRED", message: "synthetic", field: "expiresOn" } });
  });
  const next = page.getByRole("button", { name: words.next, exact: true });
  await next.click();
  await page.waitForFunction(() => document.activeElement?.id === "foreign-registeredName");
  if (stop === "company") return check(sent.length === 0, "no request from an incomplete form");
  // The passport step first shows the way back.
  await page.getByRole("button", { name: words.view }).click();
  await page.getByRole("button", { name: words.back, exact: true }).click();
  await page.locator("#foreign-registeredName").fill("SYNTHETIC TRADING GMBH");
  await page.locator("#foreign-registrationNumber").fill("HRB 123");
  await page.locator("#foreign-registrationAuthority").fill("SYNTHETIC REGISTER");
  await next.click();
  await page.locator("#passport-name").fill("SYNTHETIC HOLDER");
  await page.locator("#passport-nationality").selectOption("DE");
  await page.locator("#passport-birth-date").fill("1990/05/20");
  await page.locator("#passport-country").selectOption("DE");
  await page.locator("#passport-number").fill("SYNTHETIC1");
  await page.locator("#passport-expiry").fill("2031/01/31");
  await page.getByRole("button", { name: words.send, exact: true }).dblclick();
  await page.locator("#passport-expiry[aria-invalid='true']").waitFor();
  check(JSON.stringify(sent) === JSON.stringify([{
    registeredName: "SYNTHETIC TRADING GMBH", registrationNumber: "HRB 123", registrationAuthority: "SYNTHETIC REGISTER",
    ceoPassport: { countryOfIssuance: "DE", passportNumber: "SYNTHETIC1", legalName: "SYNTHETIC HOLDER", nationalities: ["DE"], birthDate: "1990-05-20", expiresOn: "2031-01-31" },
  }]), "one request with the company and the passport");
  check((await page.locator("#passport-number").inputValue()) === "SYNTHETIC1", "a refused form keeps what was typed");
};

/** The texts to accept after a sign-in and those accepted before (OD-126). Every answer is SIMULATED. */
const accountLegal = (lang, stop) => async (page) => {
  const test = stop.startsWith("test-"); // the texts of a test account (D-362)
  const words = lang === "fa"
    ? { go: "ثبت پذیرش", unchecked: "برای ثبت پذیرش، کادر را علامت بزنید.", done: "ثبت شد", changed: "متن تازه‌ای منتشر شده است", unknown: "ثبت‌شده دیده نمی‌شود", none: "هنوز پذیرشی", due: "متن‌های حقوقی منتظر پذیرش شماست", link: "خواندن و پذیرش", show: "دیدن متن" }
    : { go: "Record my acceptance", unchecked: "Tick the box to record your acceptance.", done: "was recorded.", changed: "A new text was published", unknown: "does not show as recorded", none: "No acceptance of a published text", due: "Legal texts are waiting for your acceptance", link: "Read and accept", show: "Show the text" };
  const row = (kind, version) => ({ id: `00000000-0000-4000-8000-0000000009e${version}`, kind, version, test, language: "fa", acceptedAt: at(-24) });
  let due = stop === "empty" || stop.endsWith("accepted") ? [] : [{ kind: "privacy", version: "2", test }, { kind: "terms", version: "2", test }];
  let accepted = stop === "empty" ? [] : [row("privacy", "1")];
  await mainForm(page, lang, stop === "banner" ? "/dashboard" : "/account/legal", (pathname) => {
    if (pathname === "/api/v1/auth/legal-acceptance") return { due, accepted };
    if (pathname.endsWith("/identity-consent/accepted")) return { accepted: stop === "empty" ? [] : [{ kind: "passport", number: 1, language: "fa", acceptedAt: at(-12), text: "متن نمونهٔ رضایت.", checkbox: "متن نمونه را خوانده‌ام.", privacyPolicy: { version: "1" } }] };
    return null;
  });
  if (stop === "banner") {
    await page.getByText(words.due).waitFor();
    return check((await page.getByRole("link", { name: words.link }).getAttribute("href")).endsWith("/account/legal"), "a way to the page of the texts");
  }
  if (stop === "empty") return page.getByText(words.none).waitFor();
  const asked = [];
  await page.route(test ? "**/api/v1/auth/legal-acceptance/text*" : "**/api/v1/auth/legal-text*", (r) => {
    const { searchParams } = new URL(r.request().url());
    check(!test || searchParams.get("test") === "true", "a test text asked for as such");
    asked.push(`${searchParams.get("kind")} ${searchParams.get("version")}`);
    const section = (n, words) => ({ title: `${words} ${n}`, paragraphs: [`${words} ${n}. `.repeat(12)] });
    const all = (words) => [1, 2, 3, 4].map((n) => section(n, words));
    return r.fulfill({ json: { kind: searchParams.get("kind"), test, version: { version: searchParams.get("version"), validFrom: "2026-12-21", sections: { fa: all("متن نمونهٔ بخش"), en: all("Sample text of section") } } } });
  });
  const marks = page.getByText(lang === "fa" ? "متن آزمایشی" : "Test text", { exact: true });
  if (stop.endsWith("accepted")) {
    check((await marks.count()) === (test ? 1 : 0), "the mark on a test text only");
    await page.getByRole("button", { name: words.show }).nth(1).click();
    await page.getByRole("heading", { level: 3 }).first().waitFor();
    return check(asked.join() === "privacy 1", `the version that was accepted: ${asked}`);
  }
  await page.reload({ waitUntil: "load" });
  const box = page.locator("#accept-terms");
  await box.waitFor();
  await page.locator("#accept-privacy").waitFor();
  // The page is opened twice, and the first visit may still ask while the answers are set: what counts is that no other version is read.
  check(!(await box.isChecked()) && [...new Set(asked)].sort().join() === "privacy 2,terms 2", `an empty box beside the version that is due: ${asked}`);
  check((await marks.count()) === (test ? 3 : 0), "the mark on every test text and on no other");
  if (stop === "due" || stop === "test-due") return;
  if (stop === "partial") {
    await page.route("**/identity-consent/accepted", (r) => r.fulfill({ status: 503, json: { code: "UNAVAILABLE" } }));
    await page.reload({ waitUntil: "load" });
    await page.getByText(lang === "fa" ? "رضایت‌های ثبت‌شده برای احراز هویت خوانده نشد" : "The consents recorded for identity verification").waitFor();
    return box.waitFor();
  }
  const sent = [];
  await page.route("**/api/v1/auth/legal-acceptance", (r) => {
    if (r.request().method() !== "POST") return r.fallback();
    sent.push(r.request().postDataJSON());
    if (stop === "changed") {
      due = [due[0], { kind: "terms", version: "3", test }];
      return r.fulfill({ status: 409, json: { code: "LEGAL_TEXT_CHANGED", message: "synthetic" } });
    }
    if (stop === "lost") return r.abort();
    due = [due[0]];
    accepted = [row("terms", "2"), ...accepted];
    return r.fulfill({ json: { kind: "terms", version: "2", acceptedAt: at(0) } });
  });
  const go = page.locator("form", { has: box }).getByRole("button", { name: words.go });
  await go.click();
  await page.getByText(words.unchecked).waitFor();
  check(sent.length === 0, "no request without the tick");
  await box.check();
  await go.dblclick();
  await page.getByText(words[stop === "lost" ? "unknown" : stop === "changed" ? "changed" : "done"]).first().waitFor();
  check(JSON.stringify(sent) === JSON.stringify([{ kind: "terms", version: "2", language: lang, ...(test ? { test } : {}), accepted: true }]), "one request for the version and the language that were read");
  if (stop.endsWith("done")) return check((await box.count()) === 0 && (await page.locator("#accept-privacy").count()) === 1, "only the other text left to accept");
  await box.waitFor();
  check(!(await box.isChecked()), "an empty box again");
};
/** Requests about one's own data (OD-127): sent once, refused, answered or lost, and never sent again by themselves. Every answer is SIMULATED. */
const privacyRequests = (lang, stop) => async (page) => {
  const words = lang === "fa"
    ? { send: "ارسال درخواست", lead: "به معنای پذیرفته شدن آن نیست", none: "هنوز درخواستی ثبت نکرده‌اید", missing: "کدام اطلاعات نادرست است.", sent: "PR-SYNTHETIC2 ثبت شد", refused: "درخواستی از همین نوع باز است", lost: "دوباره نفرستید", show: /دیدن جزئیات/, answer: "پاسخ نمونه", texts: "متن‌ها و پذیرش‌ها", tab: "درخواست‌های شما" }
    : { send: "Send the request", lead: "does not mean that it is approved", none: "You have not sent a request yet", missing: "Say which data is wrong.", sent: "the reference PR-SYNTHETIC2", refused: "is open already", lost: "Do not send it again", show: /Show details/, answer: "Sample answer", texts: "Texts and acceptances", tab: "Your requests" };
  const row = (n, type, status, over = {}) => ({ id: `00000000-0000-4000-8000-0000000009f${n}`, reference: `PR-SYNTHETIC${n}`, type, status, createdAt: at(-n), description: lang === "fa" ? "توضیح نمونه" : "Sample description", answer: null, answeredAt: null, ...over });
  let held = stop === "list" ? [row(1, "copy", "in_review"), row(3, "access", "answered", { answer: words.answer, answeredAt: at(-2) })] : [];
  await mainForm(page, lang, "/account/legal?tab=requests", (pathname) => {
    if (pathname === "/api/v1/auth/privacy-requests") return { requests: held };
    if (pathname === "/api/v1/auth/legal-acceptance") return { due: [], accepted: [] };
    return pathname.endsWith("/identity-consent/accepted") ? { accepted: [] } : null;
  });
  await page.getByText(words.lead).waitFor();
  const type = page.locator("#privacy-type");
  if (stop === "list") {
    check(!(await type.locator("option").evaluateAll((all) => all.map((o) => o.value))).includes("copy"), "no second request of an open type");
    await page.getByRole("button", { name: words.show }).nth(1).click();
    return page.getByText(words.answer).waitFor();
  }
  await page.getByText(words.none).waitFor();
  if (stop === "empty") return;
  const sent = [];
  await page.route("**/api/v1/auth/privacy-requests", (r) => {
    if (r.request().method() !== "POST") return r.fallback();
    sent.push(r.request().postDataJSON());
    held = [row(2, "correction", "received")];
    if (stop === "open") return r.fulfill({ status: 409, json: { code: "PRIVACY_REQUEST_OPEN", message: "synthetic" } });
    if (stop === "lost") return r.abort();
    return r.fulfill({ status: 201, json: { id: held[0].id, reference: held[0].reference, type: "correction", status: "received", createdAt: held[0].createdAt } });
  });
  const send = page.getByRole("button", { name: words.send, exact: true });
  const text = page.locator("#privacy-description");
  await type.selectOption("correction");
  await send.click();
  check((await page.locator("#privacy-description-error").textContent()).includes(words.missing), "why nothing was sent");
  check(sent.length === 0, "no correction without a description");
  await text.fill("SYNTHETIC TEXT");
  await page.getByRole("tab", { name: words.texts }).click();
  await page.getByRole("tab", { name: words.tab }).click();
  check((await text.inputValue()) === "SYNTHETIC TEXT", "the typed text after a tab switch");
  await send.dblclick();
  await page.getByText(stop === "sent" ? words.sent : stop === "open" ? words.refused : words.lost).waitFor();
  check(JSON.stringify(sent) === JSON.stringify([{ type: "correction", description: "SYNTHETIC TEXT" }]), "one request with what was typed");
  check((await text.inputValue()) === (stop === "sent" ? "" : "SYNTHETIC TEXT"), "typed text goes only after a recorded request");
};
/** Correcting the account type (OD-125, D-348): alone with a code, or by a request. A small server in memory; every answer is SIMULATED. */
const accountCategory = (lang, stop) => async (page) => {
  const words = lang === "fa"
    ? { code: "ارسال کد به ایمیل", confirm: "تغییر نوع حساب", request: "ارسال درخواست", wrong: "کد نادرست است", changed: "نوع حساب شما اصلاح شد", held: "دوباره نفرستید", sent: "CC-SYNTHETIC1 ثبت شد", duplicate: "برای حساب دیگری ثبت شده است", elsewhere: "نوع حساب در این میان عوض شده است", confirmed: "تابعیت ایرانی شما پیش‌تر تأیید شده است", company: "نوع حساب شرکت اینجا عوض نمی‌شود" }
    : { code: "Send a code to my e-mail", confirm: "Change the account type", request: "Send the request", wrong: "The code is wrong", changed: "Your account type was corrected", held: "Do not send it again", sent: "the reference CC-SYNTHETIC1", duplicate: "registered for another account", elsewhere: "The account type changed meanwhile", confirmed: "Your Iranian citizenship was confirmed before", company: "The type of a company account is not changed here" };
  const iranian = "iranian_individual";
  const foreign = "non_iranian_individual";
  const self = stop.startsWith("self");
  const toIranian = stop === "self-iranian" || stop === "self-duplicate";
  let category = stop === "company" ? "legal_entity_operator" : toIranian ? foreign : iranian;
  const target = toIranian ? iranian : foreign;
  const asked = (status, answer = null) => ({ id: "00000000-0000-4000-8000-0000000009c1", reference: "CC-SYNTHETIC1", status, currentCategory: iranian, targetCategory: foreign, createdAt: at(-5), answer, answeredAt: answer && at(-1) });
  let open = stop === "open" ? asked("in_review") : null;
  const last = stop === "declined" ? asked("declined", lang === "fa" ? "پاسخ نمونه" : "Sample answer") : null;
  const sent = [];
  await mainForm(page, lang, "/account/category", (pathname) => pathname === "/api/v1/auth/category-correction"
    ? { category, path: stop === "company" ? "none" : self ? "self" : "request", reason: stop === "company" ? "COMPANY_ACCOUNT" : null, targets: stop === "company" ? [] : [category === iranian ? foreign : iranian], openRequest: open, lastAnswered: last }
    : null, { accountCategory: category });
  await page.route(/\/api\/v1\/auth\/category-correction(\/|$)/, (r) => {
    if (r.request().method() !== "POST") return r.fallback();
    const step = r.request().url().split("/category-correction")[1];
    const body = r.request().postDataJSON();
    sent.push([step, body]);
    if (step === "/code") return r.fulfill({ json: { challengeId: "00000000-0000-4000-8000-0000000009c2", expiresAt: at(1), resendAvailableAt: at(0.02) } });
    if (step === "/request") {
      open = asked("received");
      return stop === "request-lost" ? r.abort() : r.fulfill({ status: 201, json: open });
    }
    if (body.code === "000000") return r.fulfill({ status: 400, json: { code: "VALIDATION", message: "synthetic" } });
    if (stop === "self-duplicate") return r.fulfill({ status: 409, json: { code: "DUPLICATE_IDENTIFIER", message: "synthetic", field: "nationalId" } });
    if (stop === "self-elsewhere") { category = body.targetCategory; return r.fulfill({ status: 400, json: { code: "VALIDATION", message: "synthetic", field: "targetCategory" } }); }
    if (stop === "self-confirmed") return r.fulfill({ status: 409, json: { code: "IRANIAN_PATH_REQUIRED", message: "synthetic" } });
    category = body.targetCategory;
    return stop === "self-lost" ? r.abort() : r.fulfill({ json: { category } });
  });
  await page.locator("[data-category]").waitFor();
  if (stop === "company") return page.getByText(words.company).waitFor();
  if (stop === "open") {
    await page.getByText("CC-SYNTHETIC1").waitFor();
    return check((await page.locator("main form").count()) === 0, "no second request while one is open");
  }
  if (stop === "declined") return page.getByText("CC-SYNTHETIC1").waitFor();
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button(self ? words.code : words.request).click();
  check(sent.length === 0, "nothing sent while a field is empty");
  check(await page.evaluate(() => document.activeElement?.getAttribute("aria-invalid")) === "true", "the first empty field in focus");
  // The number has the form of a national ID and belongs to nobody; the form is empty again before the picture.
  const details = toIranian ? { firstName: "SYNTHETIC", lastName: "PERSON", nationalId: "0000000019", mobile: "09121234567" } : { nationality: "DE" };
  for (const [field, value] of Object.entries(details)) {
    const input = page.locator(`#category-${field}`);
    await (field === "nationality" ? input.selectOption(value) : input.fill(value));
  }
  if (!self) {
    for (const field of ["reason", "evidence"]) await page.locator(`#category-${field}`).fill("SYNTHETIC TEXT");
    await button(words.request).dblclick();
    await page.getByText(stop === "request-lost" ? words.held : words.sent).waitFor();
    check((await page.locator("main form").count()) === 0, "the open request in place of the form");
    return check(JSON.stringify(sent) === JSON.stringify([["/request", { targetCategory: target, ...details, reason: "SYNTHETIC TEXT", evidence: "SYNTHETIC TEXT" }]]), `one request, got ${sent.length}`);
  }
  await button(words.code).dblclick();
  const code = page.locator("#category-code");
  await code.waitFor();
  check(sent.length === 1, "one code");
  if (stop === "self-code") return;
  await code.fill("000000");
  await button(words.confirm).click();
  await page.getByText(words.wrong).waitFor();
  await code.fill("123456");
  await button(words.confirm).dblclick();
  if (stop === "self-duplicate") {
    await page.locator("#category-nationalId-error").getByText(words.duplicate).waitFor();
    check((await code.count()) === 0 && (await page.locator("#category-nationalId").inputValue()) === details.nationalId, "the used code gone and the entries kept");
    check(await page.locator("main form button[type=submit]").isDisabled(), "a new code only after the wait");
    await page.locator("#category-nationalId").fill("");
  } else if (stop === "self-elsewhere") {
    await page.getByText(words.elsewhere).waitFor();
    await page.locator(`[data-category="${target}"]`).waitFor();
    check((await code.count()) === 0, "no code step for a change that was made elsewhere");
  } else if (stop === "self-confirmed") {
    await page.getByText(words.confirmed).waitFor();
    check((await page.locator("#category-nationality").inputValue()) === "DE" && (await code.count()) === 1, "what was typed and the code step kept");
  } else {
    await page.getByText(words.changed).waitFor();
    await page.locator(`[data-category="${target}"]`).waitFor();
    check((await page.locator("main form").count()) === 0, "no typed data left after the change");
  }
  const body = (value) => ["", { targetCategory: target, ...details, challengeId: "00000000-0000-4000-8000-0000000009c2", code: value }];
  check(JSON.stringify(sent.slice(1)) === JSON.stringify([body("000000"), body("123456")]), `each code sent once, got ${sent.length}`);
};
/** The standing undertaking (D-282): its text, the code step, a refused code and the acceptance. Every answer is SIMULATED. */
const undertaking = (lang, stop) => async (page) => {
  const words = lang === "fa"
    ? { accept: "تعهدنامه را می‌پذیرم و کد می‌خواهم", confirm: "تأیید کد و پذیرش", refused: "کد درست نیست یا مهلت آن تمام شده است.", done: "تعهدنامه پذیرفته شده است", unsure: "معلوم نیست پیامک کد فرستاده شده باشد.", changed: "متن تعهدنامه تغییر کرده است.", none: "هنوز تعهدنامه‌ای منتشر نشده است" }
    : { accept: "I accept the undertaking, send me a code", confirm: "Confirm the code and accept", refused: "The code is wrong or has expired.", done: "The undertaking is accepted", unsure: "We could not confirm that the SMS was sent.", changed: "The text of the undertaking has changed.", none: "No undertaking is published yet" };
  const text = { fa: "متن ساختگی برای آزمون نمایش.\n\n۱. بند نخست ساختگی.\n۲. بند دوم ساختگی.", en: "Synthetic text for a display test.\n\n1. First synthetic clause.\n2. Second synthetic clause." };
  const version = { versionId: "00000000-0000-4000-8000-0000000009a1", versionNumber: 1, effectiveAt: at(-48), text };
  let served = stop === "none" ? null : version;
  await mainForm(page, lang, "/account/undertaking", (pathname) =>
    pathname === "/api/v1/auth/undertakings/platform-fee" ? { undertaking: served, acceptedAt: null } : null);
  if (stop === "none") return page.getByText(words.none).waitFor();
  const sent = [];
  await page.route("**/undertakings/platform-fee/acceptance/*", (r) => {
    const body = r.request().postDataJSON();
    sent.push(body);
    if (r.request().url().endsWith("/start")) {
      return r.fulfill({ status: 200, json: { alreadyAccepted: false, sendOutcome: stop === "unconfirmed" ? "unknown" : "accepted", requestId: "00000000-0000-4000-8000-0000000009a2", expiresAt: at(0.1), resendAvailableAt: at(0.02) } });
    }
    // The first version is accepted, but the answer is lost and a second version takes effect.
    if (stop === "replaced") {
      served = { ...version, versionId: "00000000-0000-4000-8000-0000000009a3", versionNumber: 2 };
      return r.abort();
    }
    return body.code === "111111"
      ? r.fulfill({ status: 200, json: { acceptedAt: at(0) } })
      : r.fulfill({ status: 400, json: { code: "VALIDATION", message: "synthetic" } });
  });
  const accept = page.getByRole("button", { name: words.accept });
  await accept.waitFor();
  if (stop === "text") return;
  await accept.dblclick();
  const code = page.locator("#undertaking-code");
  await code.waitFor();
  await page.waitForFunction(() => document.activeElement?.id === "undertaking-code");
  check(sent.length === 1 && sent[0].decision === "accept" && sent[0].language === lang && sent[0].versionId === version.versionId, "one request for the version and language that were read");
  if (stop === "unconfirmed") {
    await page.getByText(words.unsure, { exact: false }).waitFor();
    return check(await code.isEnabled(), "a code that arrives after all to be accepted");
  }
  if (stop === "replaced") {
    await code.fill("111111");
    await page.getByRole("button", { name: words.confirm }).click();
    await page.getByText(words.changed, { exact: false }).waitFor();
    check((await code.count()) === 0 && (await accept.isEnabled()), "the request of the first version to be dropped and the new text to need its own decision");
    return check((await page.getByText(words.done).count()) === 0 && sent.length === 2, "the first acceptance not shown for the second version");
  }
  await code.fill("222222");
  await page.getByRole("button", { name: words.confirm }).click();
  await page.getByText(words.refused).waitFor();
  check((await page.getByText(words.done).count()) === 0, "a refused code to accept nothing");
  if (stop === "refused") return;
  await code.fill("111111");
  await page.getByRole("button", { name: words.confirm }).dblclick();
  await page.getByRole("heading", { name: words.done }).waitFor();
  check(sent.length === 3 && (await code.count()) === 0 && (await accept.count()) === 0, "one confirmation, and nothing left to accept");
};

/** Confirmation of a result by one side (D-291). Every answer is SIMULATED; no message is sent. */
const INVOICE = "00000000-0000-4000-8000-000000000a11";
const payerInvoice = (n, over = {}) => ({
  invoiceId: `00000000-0000-4000-8000-000000000a1${n}`, invoiceNumber: `INV-1405-00000${n}`, allocationId: ALLOCATION[0], opportunityId: OPPORTUNITY,
  opportunityTitle: n === 3 ? null : "Synthetic base oil SN-150", liableSide: "organizer", currency: "IRR", feeBasisAmount: "18600000000", feeAmount: "186000000", feeRatePercent: "1",
  tariffModel: "fixed", status: "debt_posted", outstanding: true, outstandingAmount: "186000000", issuedAt: at(-20), settledAt: null, statusNotice: null, syntheticTest: true, ...over,
});
const paid = () => ({ status: "settled", outstanding: false, outstandingAmount: "0", settledAt: at(-2) });

/** The payer's invoices: the unpaid ones first, the others one tab away and kept in the address. */
const invoiceList = (stop) => (lang) => async (page) => {
  const asked = [];
  await mainForm(page, lang, "/finance/invoices", () => null, TEST_ACCOUNT());
  await page.route(/\/api\/v1\/invoices\?/, (r) => {
    const query = new URL(r.request().url()).searchParams;
    asked.push(query.get("outstanding"));
    if (stop === "off") return r.fulfill({ status: 503, json: { code: "FINANCIAL_READ_DISABLED" } });
    const unpaid = [payerInvoice(1), payerInvoice(2, { status: "issued", statusNotice: "payment_confirmation_withdrawn" })];
    return r.fulfill({ json: { items: stop === "empty" ? [] : query.get("outstanding") === "true" ? unpaid : [...unpaid, payerInvoice(3, { ...paid(), syntheticTest: false })], nextCursor: null } });
  });
  await page.reload({ waitUntil: "load" });
  const words = lang === "fa" ? { all: "همه", none: "صورتحساب پرداخت‌نشده‌ای ندارید", off: "هنوز باز نشده است" } : { all: "All", none: "You have no unpaid invoices", off: "cannot be viewed yet" };
  const panel = page.getByRole("tabpanel");
  if (stop) return panel.getByText(words[stop === "off" ? "off" : "none"], { exact: false }).waitFor();
  await panel.getByText("INV-1405-000002").waitFor();
  check((await panel.getByText("INV-1405-000003").count()) === 0 && asked.every((value) => value === "true"), "only the unpaid invoices first");
  await page.getByRole("tab", { name: words.all, exact: true }).click();
  await panel.getByText("INV-1405-000003").waitFor();
  await panel.getByText(lang === "fa" ? /^شناسهٔ فرصت: / : /^Opportunity identifier: /).waitFor();
  check(new URL(page.url()).searchParams.get("show") === "all", "the choice in the address");
  check((await panel.getByText(lang === "fa" ? "آزمایشی" : "Test", { exact: true }).count()) === 2, "the mark on the two test invoices, not on every invoice of a test account");
};

/** One invoice and its receipts. The service alone says whether a receipt can be sent. */
const invoiceReceipts = (stop) => (lang) => async (page) => {
  const words = lang === "fa"
    ? { send: "ارسال رسید", sent: "رسید دریافت شد", unknown: "نمی‌دانیم رسید ثبت شد یا نه", missing: "پروندهٔ رسید را انتخاب کنید", details: "جزئیات", limit: "به سقف تعداد رسید رسیده‌اید", off: "فعلاً در دسترس نیست", closed: "دیگر رسید نمی‌پذیرد", notPaid: "پرداخت هنوز تأیید نشده است", reason: "رسید خوانا نیست", withdrawn: "زمان لغو تأیید" }
    : { send: "Send receipt", sent: "Receipt received", unknown: "We cannot tell whether the receipt was recorded", missing: "Choose the receipt file", details: "Details", limit: "has reached its limit of receipts", off: "cannot be sent at the moment", closed: "takes no more receipts", notPaid: "The payment is not confirmed yet", reason: "The receipt is not readable", withdrawn: "Withdrawn" };
  const receipt = (n, reviewStatus, over = {}) => ({ receiptId: `00000000-0000-4000-8000-000000000b1${n}`, invoiceId: INVOICE, transactionReference: `SYN-REF-${n}`, reviewStatus, uploadedAt: at(-n), rejectionReason: null, ...over });
  const receipts = stop === "reviewed" ? [receipt(4, "rejected", { rejectionReason: "duplicate", rejectionReasonText: { fa: "متن نمونهٔ دلیل رد", en: null } }), receipt(3, "rejected", { rejectionReason: "unreadable" }), receipt(2, "accepted_for_confirmation"), receipt(1, "under_review", { transactionReference: null })] : stop === "settled" ? [receipt(1, "accepted_for_confirmation")] : [];
  const upload = { limit: "limit_reached", settled: "invoice_closed" }[stop] ?? null;
  const withdrawn = { statusNotice: "payment_confirmation_withdrawn", confirmations: [{ sequence: 1, paidAt: at(-12), confirmedAt: at(-10), state: "withdrawn", withdrawnAt: at(-4) }], history: [{ previousStatus: "debt_posted", resultingStatus: "settled", cause: "payment_confirmed", confirmationSequence: 1, recordedAt: at(-10) }, { previousStatus: "settled", resultingStatus: "debt_posted", cause: "confirmation_withdrawn", confirmationSequence: 1, recordedAt: at(-4) }] };
  const detail = { ...payerInvoice(1, stop === "settled" ? paid() : { syntheticTest: !["reviewed", "unread"].includes(stop) }), confirmations: [], history: [], ...(stop === "history" ? withdrawn : {}) };
  const due = { dueAt: at(48), restrictionPaused: false, ...{ overdue: { dueAt: at(-3) }, paused: { dueAt: null, restrictionPaused: true }, settled: { dueAt: null, restrictionPaused: null } }[stop] };
  const feeAccount = stop === "sent" || stop === "overdue" ? { text: "متن ساختگی\nبانک نمونه <b>", test: true } : null;
  const posts = [];
  await mainForm(page, lang, `/finance/invoices/${INVOICE}${stop === "history" ? "?tab=history" : ""}`, (pathname) => (pathname === `/api/v1/invoices/${INVOICE}` ? detail : null), TEST_ACCOUNT());
  await page.route("**/api/v1/payments/invoices/*/receipts", (r) => {
    if (stop === "off") return r.fulfill({ status: 503, json: { code: "RECEIPT_ROUTES_NOT_AVAILABLE" } });
    if (stop === "unread") return r.fulfill({ status: 500, json: { code: "INTERNAL_ERROR" } });
    if (r.request().method() === "GET") return r.fulfill({ headers: { date: new Date(at(0)).toUTCString() }, json: { invoiceId: INVOICE, ...due, feeAccount, upload: { open: upload === null, reason: upload }, receipts } });
    const headers = r.request().headers();
    posts.push([headers["idempotency-key"], headers["x-file-name"], headers["x-transaction-reference"], headers["content-type"]]);
    if (stop === "unknown" && posts.length === 1) return r.abort();
    receipts.push(receipt(1, "uploaded"));
    return r.fulfill({ status: 201, json: receipts.at(-1) });
  });
  await page.reload({ waitUntil: "load" });
  const panel = page.getByRole("tabpanel");
  await panel.waitFor();
  const asks = await page.locator("main").innerText();
  check(/پولی واریز نکنید|Do not transfer money/.test(asks) === !["settled", "reviewed", "unread"].includes(stop), "an unpaid test invoice says that no money is due");
  check(/مبلغ را به حساب رسمی|Transfer the amount/.test(asks) === ["reviewed", "unread"].includes(stop), "only a real unpaid invoice asks for a transfer");
  const header = page.locator('section[aria-labelledby="invoice-number"]');
  const deadline = { overdue: lang === "fa" ? "سررسید گذشته" : "Overdue", paused: lang === "fa" ? "فعلاً متوقف است" : "Paused for now", off: lang === "fa" ? "اینجا نشان داده نمی‌شود" : "Not shown here", settled: null }[stop === "unread" ? "off" : stop];
  if (deadline !== null) await header.getByText(deadline ?? (lang === "fa" ? "مانده تا پایان مهلت:" : "Time left to pay:"), { exact: false }).waitFor();
  if (stop === "unread") {
    await header.getByText(lang === "fa" ? "متن حساب رسمی اکنون خوانده نشد" : "The official account could not be read now", { exact: false }).waitFor();
    return check(!/هنوز در این صفحه نوشته نشده|not written on this page/.test(await header.innerText()), "a failed reading is not told as an account that does not exist");
  }
  const said = await header.innerText();
  check(/سررسید گذشته|Overdue/.test(said) === (stop === "overdue"), "overdue only after the deadline");
  check((await header.locator('section[aria-labelledby="fee-account"]').count()) === (feeAccount ? 1 : 0), "an account only where the service gives one");
  if (feeAccount) check(/آزمایشی|Test/.test(await header.locator('section[aria-labelledby="fee-account"]').innerText()) && said.includes("بانک نمونه <b>"), "a test account as plain text, with its mark");
  if (stop === "overdue" || stop === "paused") return;
  if (stop === "reviewed") await panel.getByText(lang === "fa" ? "متن نمونهٔ دلیل رد" : "This receipt was sent before", { exact: false }).waitFor();
  const says = { limit: words.limit, off: words.off, settled: words.closed, reviewed: words.reason, history: words.withdrawn }[stop];
  if (says) {
    await panel.getByText(says, { exact: false }).first().waitFor();
    const send = panel.getByRole("button", { name: words.send });
    if (stop === "history") {
      const text = await page.locator("main").innerText();
      check(text.includes(lang === "fa" ? "تأیید قبلی پرداخت شما لغو شده" : "Your previous payment confirmation has been withdrawn"), "the withdrawal explained");
      check(!/مبلغ را به حساب رسمی|Transfer the amount/.test(text), "no request to pay again beside it");
      check((await page.locator("main").locator('a[href$="/auth/support"]').count()) === 1, "the way to support");
    }
    check((await send.count()) === (stop === "reviewed" ? 1 : 0), "a form only where the service takes a receipt");
    return check((await panel.getByText(words.notPaid).count()) === (stop === "reviewed" ? 1 : 0), "an accepted receipt never told as a confirmed payment");
  }
  const send = panel.getByRole("button", { name: words.send });
  await send.click();
  await panel.getByText(words.missing).waitFor();
  check(posts.length === 0, "nothing sent without a file");
  await page.locator("#receipt-file").setInputFiles({ name: "رسید sample.png", mimeType: "image/png", buffer: Buffer.from("synthetic") });
  await page.locator("#receipt-reference").fill("SYN-REF-1");
  await page.getByRole("tab", { name: words.details }).click();
  await page.getByRole("tab").first().click();
  check((await page.locator("#receipt-reference").inputValue()) === "SYN-REF-1", "the typed reference kept while another tab is open");
  await send.dblclick();
  if (stop === "unknown") {
    await panel.getByText(words.unknown).waitFor();
    check(posts.length === 1 && (await page.locator("#receipt-reference").inputValue()) === "SYN-REF-1", "one request and the form kept");
    return panel.scrollIntoViewIfNeeded();
  }
  await panel.getByText(words.sent).waitFor();
  await panel.getByText("SYN-REF-1").waitFor();
  check(posts.length === 1 && posts[0][1] === encodeURIComponent("رسید sample.png") && posts[0][2] === "SYN-REF-1" && posts[0][3] === "image/png", `one receipt for a double click, got ${JSON.stringify(posts)}`);
  check((await page.locator("#receipt-reference").inputValue()) === "", "an empty form after the answer");
};

/** A lost answer, then the same receipt three times more, first while the service fails and then refuses the account: the same key each time, so it is recorded once. */
const invoiceSentAgain = (lang) => async (page) => {
  const keys = [];
  page.on("request", (r) => { if (r.method() === "POST" && r.url().endsWith("/receipts")) keys.push(r.headers()["idempotency-key"]); });
  await invoiceReceipts("unknown")(lang)(page);
  const panel = page.getByRole("tabpanel");
  const send = panel.getByRole("button", { name: lang === "fa" ? "ارسال رسید" : "Send receipt" });
  let failed = 0;
  await page.route("**/api/v1/payments/invoices/*/receipts", (r) => {
    if (r.request().method() !== "POST" || failed > 1) return r.fallback();
    failed += 1;
    return failed === 1 ? r.fulfill({ status: 503, json: { code: "RECEIPT_SCAN_UNAVAILABLE" } }) : r.fulfill({ status: 403, json: { code: "SYNTHETIC_ACCOUNT_REQUIRED" } });
  });
  await Promise.all([page.waitForResponse((r) => r.request().method() === "POST" && r.status() === 503), send.click()]);
  await panel.getByText(lang === "fa" ? "نمی‌دانیم رسید ثبت شد یا نه" : "We cannot tell whether the receipt was recorded").waitFor();
  check(failed === 1 && (await panel.getByText(lang === "fa" ? /بررسی ایمنی پرونده/ : /safety check/).count()) === 0, "never told as not recorded");
  await Promise.all([page.waitForResponse((r) => r.request().method() === "POST" && r.status() === 403), send.click()]);
  await panel.getByText(lang === "fa" ? "نمی‌دانیم رسید ثبت شد یا نه" : "We cannot tell whether the receipt was recorded").waitFor();
  check(failed === 2 && (await panel.getByText(/چیزی ثبت نشد|Nothing was recorded/).count()) === 0, "a refused account says nothing about the earlier try");
  await send.click();
  await panel.getByText(lang === "fa" ? "رسید دریافت شد" : "Receipt received").waitFor();
  check(keys.length === 4 && new Set(keys).size === 1, "the same key for the same receipt");
};

const ALLOCATION = ["00000000-0000-4000-8000-0000000009b1", "00000000-0000-4000-8000-0000000009b2"];
const confirmation = (lang, side, stop) => async (page) => {
  const words = lang === "fa"
    ? { ask: "دریافت کد تأیید", submit: "تأیید نتیجه", refused: "کد درست نیست یا مهلت آن تمام شده است.", unsent: "اگر کدی رسید، اینجا قابل استفاده نیست", lost: "معلوم نیست تأیید شما ثبت شده باشد.", changed: "نتیجه تغییر کرده است", wait: "در انتظار تأیید طرف مقابل", established: "معامله برقرار شد", suspended: "برای بررسی به همسو ارجاع شده است", recorded: "تأیید شما ثبت شد.", held: "تأیید نتیجه هنوز باز نشده است.", referred: "موضوع برای بررسی به همسو ارجاع شده است" }
    : { ask: "Get a confirmation code", submit: "Confirm the result", refused: "The code is wrong or has expired.", unsent: "If a code arrives, it cannot be used here", lost: "We could not confirm that your confirmation was recorded.", changed: "The result has changed", wait: "Awaiting the other side", established: "Transaction established", suspended: "referred to Hamsu for review", recorded: "Your confirmation is recorded.", held: "Confirmation of the result is not open yet.", referred: "was referred to Hamsu for review" };
  const organizer = side === "organizer";
  const deadline = at(stop === "suspended" ? -1 : 20);
  const view = (n, over = {}) => ({ allocationId: ALLOCATION[n], state: "announced", ownConfirmedAt: null, otherSidePending: true, confirmDeadline: deadline, windowHeld: false, referredAt: null, serverTime: at(0), establishedAt: null, endReason: null, ...over });
  const ended = { state: "suspended", endReason: "organizer_not_confirmed", otherSidePending: !organizer, ownConfirmedAt: organizer ? null : at(-5) };
  let views = stop === "suspended" ? [view(0, ended), view(1, ended)] : [view(0, organizer ? { state: "awaiting_you", otherSidePending: false } : {}), view(1)];
  if (stop === "held") views = [0, 1].map((n) => view(n, { confirmDeadline: null, windowHeld: true }));
  if (stop === "referred") views = [0, 1].map((n) => view(n, { state: "establishment_pending", ownConfirmedAt: at(-2), otherSidePending: false, referredAt: at(-1) }));
  let open = ["suspended", "held", "referred"].includes(stop) ? [] : [...ALLOCATION];
  let version = 1;
  const row = (n) => ({
    allocationId: ALLOCATION[n], opportunityId: OPPORTUNITY, alias: `P-${n + 1}`, quantity: n ? "150" : "350", unitPrice: n ? "118" : "123", rank: n + 1, status: "provisional",
    reserveInvitation: false, reservationExpiresAt: deadline, confirmedAt: null, finalizedAt: null, releasedAt: null, releaseReason: null, mine: !organizer,
  });
  const result = () => ({ opportunityId: OPPORTUNITY, serverTime: at(0), openSet: open.length ? { setId: null, setVersion: null, allocationIds: open } : null, allocations: views });
  await mainForm(page, lang, `/market/${OPPORTUNITY}/compete`, (pathname) => {
    if (pathname === `/api/v1/competitions/${OPPORTUNITY}`) return { ...simulatedCompetition("1"), status: "allocating", startTime: at(-6), endTime: at(-4), activeOfferCount: 2, viewerIsOrganizer: organizer };
    if (pathname.endsWith("/allocations")) return { opportunityId: OPPORTUNITY, outcome: "allocating", outcomeReason: null, onHold: false, items: organizer ? [row(0), row(1)] : [row(0)] };
    if (pathname.endsWith("/result-confirmation")) return result();
    return pathname.endsWith(`/${ALLOCATION[0]}/confirmation`) ? { ...views[0], serverTime: at(0) } : null;
  }, TEST_ACCOUNT());
  const sent = [];
  await page.route(/confirmation(\/code)?$/, (r) => {
    if (r.request().method() === "GET") return r.fallback();
    const { pathname } = new URL(r.request().url());
    const body = r.request().postData() ? r.request().postDataJSON() : null;
    sent.push({ pathname, body });
    if (pathname.endsWith("/code")) {
      if (stop === "unsent") return r.fulfill({ status: 503, json: { code: "CONFIRMATION_SMS_OUTCOME_UNKNOWN" } });
      return r.fulfill({ json: { alreadyVerified: false, requestId: `synthetic-${sent.length}`, codeExpiresAt: at(0.08), resendAvailableAt: at(0.02), attemptsLeft: 5, sendOutcome: "accepted", ...(organizer ? { setId: "00000000-0000-4000-8000-0000000009b9", setVersion: version, allocationIds: open } : {}) } });
    }
    if (stop === "changed") {
      version = 2;
      open = [ALLOCATION[0]];
      views = [views[0], view(1, { state: "lapsed", endReason: "response_deadline_expired" })];
      return r.fulfill({ status: 409, json: { code: "CONFIRMATION_SET_CHANGED" } });
    }
    if (body.code !== "111111") return r.fulfill({ status: 400, json: { code: "CONFIRMATION_CODE_INVALID" } });
    // The first correct code is recorded by nobody and its answer is lost; the same code again is.
    if (stop === "lost" && sent.filter((s) => !s.pathname.endsWith("/code")).length === 1) return r.abort();
    const mine = { ownConfirmedAt: at(0), state: "awaiting_other_side" };
    views = organizer ? [view(0, { ...mine, state: "established", otherSidePending: false, establishedAt: at(0) }), view(1, mine)] : [view(0, mine), views[1]];
    open = [];
    return r.fulfill({ json: organizer ? result() : views[0] });
  });
  const panel = page.locator("#allocation");
  const mark = panel.getByText(lang === "fa" ? "نتیجهٔ آزمایشی" : "Test result", { exact: true });
  // The mark of the common answer comes with a request of its own, later than those of the single results.
  const marks = organizer ? 2 + (open.length ? 1 : 0) : 1;
  await mark.nth(marks - 1).waitFor();
  check((await mark.count()) === marks, "every result of a test account marked as a test");
  if (stop === "suspended") {
    await panel.getByText(words.suspended, { exact: false }).first().waitFor();
    return check((await panel.getByRole("button").count()) === 0, "nothing to confirm or decline in a suspended result");
  }
  if (stop === "held" || stop === "referred") {
    await panel.getByText(words[stop], { exact: false }).first().waitFor();
    const may = await panel.getByRole("button").allTextContents();
    return check(may.join() === "", `only what the service still accepts to be offered: ${may}`);
  }
  const ask = panel.getByRole("button", { name: words.ask, exact: true });
  await ask.waitFor();
  await panel.scrollIntoViewIfNeeded();
  check((await panel.getByRole("button").count()) === 1, "nothing but the code request offered: a result is confirmed or lapses");
  check(await panel.getByText(lang === "fa" ? "این نتیجه آزمایشی است." : "This is a test result.", { exact: false }).isVisible(), "what the confirmation brings about named as test data");
  if (stop === "open") return check(sent.length === 0, "no code asked for by itself");
  await ask.dblclick();
  if (stop === "unsent") {
    await panel.getByText(words.unsent, { exact: false }).waitFor();
    await ask.click({ trial: true }); // waits until a new code can be asked for
    return check(sent.length === 1 && (await panel.locator("input").count()) === 0, "no code field without a request, and a new code possible");
  }
  const code = panel.locator('input[id^="confirm-code-"]');
  await code.waitFor();
  await page.waitForFunction(() => document.activeElement?.id.startsWith("confirm-code-"));
  check(sent.length === 1, "one code request for a double click");
  if (stop === "code") return;
  const submit = panel.getByRole("button", { name: words.submit, exact: true });
  await code.fill(stop === "refused" ? "222222" : "111111");
  await submit.dblclick();
  if (stop === "refused") {
    await panel.getByText(words.refused).waitFor();
    return check((await panel.getByText(words.wait).count()) === 0 && (await code.inputValue()) === "222222", "a refused code to confirm nothing");
  }
  if (stop === "changed") {
    await panel.getByText(words.changed, { exact: false }).waitFor();
    await page.waitForFunction(() => document.querySelectorAll('#allocation input').length === 0);
    return check((await panel.locator('section[aria-labelledby="confirm-set-title"] ul li').count()) === 1, "only the allocation still open in the new list");
  }
  if (stop === "lost") {
    await panel.getByText(words.lost, { exact: false }).waitFor();
    check((await code.inputValue()) === "111111" && sent.length === 2, "the same code kept and nothing repeated by itself");
    await submit.click();
  }
  await panel.getByText(words.wait).waitFor();
  await page.waitForFunction((text) => document.activeElement?.textContent.includes(text), words.recorded);
  const confirms = sent.filter((s) => !s.pathname.endsWith("/code"));
  check(confirms.length === (stop === "lost" ? 2 : 1) && confirms.every((s) => s.body.requestId === "synthetic-1"), "one confirmation for a double click, with the request of its code");
  if (organizer) {
    check(confirms[0].body.setVersion === 1 && Boolean(confirms[0].body.setId), "the confirmation bound to its set");
    await panel.getByText(words.established).first().waitFor();
  }
  check((await panel.locator("input").count()) === 0 && (await ask.count()) === 0, "nothing left to confirm");
  const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie, location.href, history.state]));
  check(!stored.includes("111111"), "the code outside component memory nowhere");
};

/** The other side of an established allocation (D-324). Names and number are samples (SIMULATED). */
const counterparty = (lang, stop) => async (page) => {
  const words = lang === "fa"
    ? { show: "نمایش مشخصات طرف مقابل", hide: "پنهان‌کردن مشخصات", retry: "تلاش دوباره", missing: "اکنون در دسترس نیست", unavailable: "معامله همچنان برقرار است", closed: "برای شما باز نیست", failed: "خوانده نشد" }
    : { show: "Show the other side's details", hide: "Hide the details", retry: "Try again", missing: "Not available now", unavailable: "The transaction is still established", closed: "are not open to you", failed: "could not be read" };
  const organizer = stop === "company" || stop === "alone";
  const none = { name: null, companyName: null, representativeName: null, contactMobile: null, syntheticTest: stop === "company" || stop === "person" };
  const fields = organizer
    ? { ...none, partyKind: "company", companyName: "Synthetic Trading Co", ...(stop === "alone" ? {} : { representativeName: "Synthetic Agent", contactMobile: "+989121234567" }) }
    : { ...none, partyKind: "person", name: "Synthetic Person", contactMobile: "+989121234567" };
  const row = (n) => ({
    allocationId: ALLOCATION[n], opportunityId: OPPORTUNITY, alias: `P-${n + 1}`, quantity: n ? "150" : "350", unitPrice: n ? "118" : "123", rank: n + 1, status: "finalized",
    reserveInvitation: false, reservationExpiresAt: null, confirmedAt: at(-2), finalizedAt: at(-1), releasedAt: null, releaseReason: null, mine: !organizer,
  });
  const reads = [];
  await mainForm(page, lang, `/market/${OPPORTUNITY}/compete`, (pathname) => {
    if (pathname === `/api/v1/competitions/${OPPORTUNITY}`) return { ...simulatedCompetition("1"), status: "allocating", startTime: at(-6), endTime: at(-4), activeOfferCount: 2, viewerIsOrganizer: organizer };
    if (pathname.endsWith("/allocations")) return { opportunityId: OPPORTUNITY, outcome: "allocating", outcomeReason: null, onHold: false, items: organizer ? [row(0), row(1)] : [row(0)] };
    return pathname.endsWith("/result-confirmation") ? { opportunityId: OPPORTUNITY, serverTime: at(0), openSet: null, allocations: [] } : null;
  });
  // After the page's own answers: the route added last is asked first.
  await page.route("**/counterparty", (r) => {
    reads.push(new URL(r.request().url()).pathname);
    if (stop === "closed") return r.fulfill({ status: 409, json: { code: "COUNTERPARTY_NOT_DISCLOSED" } });
    if (stop === "failed" && reads.length === 1) return r.fulfill({ status: 503, json: { code: "COUNTERPARTY_DETAILS_UNAVAILABLE" } });
    return r.fulfill({ json: { allocationId: ALLOCATION[0], establishedAt: at(-1), side: organizer ? "organizer" : "participant", counterparty: stop === "unavailable" ? null : fields } });
  });
  const panel = page.locator("#allocation");
  const show = panel.getByRole("button", { name: words.show });
  await show.first().waitFor();
  check((await show.count()) === (organizer ? 2 : 1) && reads.length === 0, "the details offered in each established allocation and none read by itself");
  await show.first().dblclick();
  const says = { unavailable: words.unavailable, closed: words.closed, failed: words.failed }[stop];
  await panel.getByText(says ?? (organizer ? "Synthetic Trading Co" : "Synthetic Person"), { exact: false }).waitFor();
  if (!says) check((await panel.getByText(lang === "fa" ? "حساب آزمایشی" : "Test account", { exact: true }).count()) === (stop === "alone" ? 0 : 1), "the test mark beside the name, and only for a test account");
  check(reads.length === 1 && reads[0].endsWith(`/allocations/${ALLOCATION[0]}/counterparty`), "one read for a double click, of this allocation");
  if (stop === "alone") check((await panel.getByText(words.missing).count()) === 2, "representative and number said to be missing");
  if (stop === "failed") {
    check((await panel.getByText(words.closed).count()) === 0, "a failure never told as not disclosed");
    return panel.scrollIntoViewIfNeeded();
  }
  if (says) return check((await panel.getByText("Synthetic").count()) === 0, "nothing about the other side");
  await panel.scrollIntoViewIfNeeded();
  if (stop === "company" || stop === "alone") return;
  const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie, location.href, history.state]));
  check(!/Synthetic Person|9121234567/.test(stored), "the details outside component memory nowhere");
  await panel.getByRole("button", { name: words.hide }).click();
  await show.first().waitFor();
  check((await panel.getByText("Synthetic Person").count()) === 0, "hidden details gone from the page");
  await page.waitForFunction((name) => document.activeElement?.textContent.includes(name), words.show);
  await show.first().click();
  await panel.getByText("Synthetic Person").waitFor();
  check(reads.length === 2, "shown again only after a new read");
};

/** The two required setup steps, with a made-up key that belongs to no account. */
const setupStep = (step) => async (page) => {
  await page.context().addCookies([{ name: "hamsu_admin_session", value: `synthetic-setup_${step}`, url: BASE }]);
  await page.goto(`${BASE}/setup/${step}`, { waitUntil: "networkidle" });
  await page.locator('p[role="note"]').evaluateAll((els) => els.forEach((el) => { el.style.display = "none"; }));
  await page.getByRole("button", { name: step === "totp" ? "کپی کلید متنی" : "ادامه", exact: true }).waitFor();
};
/** Someone who is not signed in opens a protected page: asked to sign in, never told that a session ended. */
const signedOutVisit = (lang, route) => async (page) => {
  await page.route("**/api/v1/**", (r) => r.fulfill({ status: 401, json: { code: "UNAUTHORIZED" } }));
  const prefix = lang === "en" ? "/en" : "";
  await page.goto(`${BASE}${prefix}${route}`, { waitUntil: "load" });
  await page.waitForURL(new RegExp(`${prefix}/auth/login\\?expired=0$`));
  await page.getByText(lang === "fa" ? "برای دیدن این صفحه وارد شوید" : "Sign in to see this page").waitFor();
  check(!/پایان رسید|has ended/.test(await page.locator("body").innerText()), "no claim that a session ended");
  await page.evaluate(() => document.fonts.ready);
};
/** An address that does not exist: the page's language, one heading and a way back. */
const notFound = (lang) => async (page) => {
  const prefix = lang === "en" ? "/en" : "";
  const answer = await page.goto(`${BASE}${prefix}/no-such-page`, { waitUntil: "networkidle" });
  check(answer.status() === 404, `status 404, got ${answer.status()}`);
  await page.getByRole("heading", { level: 1, name: lang === "fa" ? "این صفحه پیدا نشد" : "Page not found" }).waitFor();
  const home = page.locator("section a");
  check((await home.getAttribute("href")) === (prefix || "/"), "a link to the home page of this language");
  await home.hover();
  await painted(page);
  check((await home.evaluate((el) => window.textContrast(el))) >= 4.5, "a readable link under the pointer");
};

/** The legal texts come from identity-service. Links and registration wait for both; the words here are samples (SIMULATED). */
const legalTexts = (page, versions, testRegistrationOnly = false) => page.route("**/api/v1/auth/legal-text*", (r) => {
  const kind = new URL(r.request().url()).searchParams.get("kind");
  if (versions === null) return r.fulfill({ status: 503, json: { code: "UNAVAILABLE" } });
  const section = (words) => [{ title: words, paragraphs: [words] }];
  const version = versions[kind] ? { version: versions[kind], validFrom: "2026-12-21", sections: { fa: section("متن نمونه"), en: section("Sample text") } } : null;
  return r.fulfill({ json: { kind, version, testRegistrationOnly } });
});
const legalPage = (lang, stop) => async (page) => {
  const prefix = lang === "en" ? "/en" : "";
  const links = page.locator('a[href$="/privacy"], a[href$="/terms"]');
  const read = () => page.waitForResponse((r) => r.url().includes("legal-text?kind=terms"));
  const home = async (versions) => {
    await page.unroute("**/api/v1/auth/legal-text*");
    await legalTexts(page, versions);
    await Promise.all([read(), page.goto(`${BASE}${prefix || "/"}`, { waitUntil: "networkidle" })]);
    return links.count();
  };
  if (stop === "closed") {
    check((await home({})) === 0, "no link to a text that is not there");
    check((await home({ terms: "1" })) === 0, "no link while one of the two texts is missing");
  }
  if (stop === "open") {
    check((await home({ terms: "1", privacy: "2" })) === 2, "both texts linked from the home page");
    await links.first().waitFor();
  }
  await page.unroute("**/api/v1/auth/legal-text*");
  await legalTexts(page, stop === "failed" ? null : stop === "open" ? { terms: "1", privacy: "2" } : {});
  await page.goto(`${BASE}${prefix}/privacy`, { waitUntil: "networkidle" });
  if (stop === "failed") return page.getByRole("button", { name: lang === "fa" ? "تلاش دوباره" : "Try again" }).waitFor();
  const title = stop === "open" ? (lang === "fa" ? "سیاست حریم خصوصی" : "Privacy policy") : (lang === "fa" ? "این صفحه پیدا نشد" : "Page not found");
  await page.getByRole("heading", { level: 1, name: title }).waitFor();
  check((await page.locator('meta[name="robots"][content="noindex"]').count()) === (stop === "open" ? 0 : 1), "a closed page asks not to be listed");
};

/** The texts change between the tick and the request: an empty box, a message, the typed values kept, and the new versions with the next request. SIMULATED. */
const legalChanged = (lang, stop) => async (page) => {
  await legalTexts(page, { terms: "1", privacy: "1" });
  await open(lang === "en" ? "/en/auth/register" : "/auth/register")(page);
  const sent = [];
  await page.route("**/api/v1/auth/register/start", async (r) => {
    sent.push(r.request().postDataJSON());
    if (sent.length > 1) return r.fulfill({ json: { registrationRequestId: "00000000-0000-4000-8000-0000000009c1", challengeId: "00000000-0000-4000-8000-0000000009c2" } });
    await page.unroute("**/api/v1/auth/legal-text*");
    await legalTexts(page, { terms: "2", privacy: "1" });
    return r.fulfill({ status: 409, json: { code: "LEGAL_TEXT_CHANGED", message: "synthetic" } });
  });
  for (const choice of [0, 1]) await page.locator('[role="group"][aria-labelledby="reg-question"]').getByRole("button").nth(choice).click();
  await page.locator("#reg-nationality").selectOption("DE");
  await page.locator("#reg-email").fill("synthetic@example.test");
  await page.locator('a[href$="/terms"][target="_blank"]').waitFor();
  const box = page.locator("#reg-terms");
  const next = page.locator('form button[type="submit"]');
  await box.check();
  const again = page.waitForResponse((r) => r.url().includes("legal-text?kind=terms"));
  await next.click();
  await page.waitForFunction(() => document.activeElement?.id === "reg-terms");
  await again;
  check(!(await box.isChecked()) && (await page.locator("#reg-email").inputValue()) === "synthetic@example.test", "an empty box and the typed values kept");
  check(sent.length === 1 && sent[0].termsVersion === "1" && sent[0].privacyVersion === "1" && sent[0].legalLanguage === lang && !("testTexts" in sent[0]), "the versions and the language that were shown");
  await page.locator("#reg-terms-error").waitFor();
  if (stop === "message") return;
  await box.check();
  await next.click();
  await page.locator("[id^='reg-otp']").first().waitFor();
  check(sent.length === 2 && sent[1].termsVersion === "2", "the new version with the next request");
};

/** The texts change before the password is set: no account, an explanation, and the start of the registration. SIMULATED. */
const legalRestart = (lang) => async (page) => {
  await page.route("**/api/v1/auth/register/continuation*", (r) => r.fulfill({ json: { step: "password", registrationRequestId: "00000000-0000-4000-8000-0000000009c1" } }));
  let sent = 0;
  await page.route("**/api/v1/auth/register/set-password", (r) => {
    sent += 1;
    return r.fulfill({ status: 409, json: { code: "LEGAL_TEXT_CHANGED", message: "synthetic" } });
  });
  await open(lang === "en" ? "/en/auth/register" : "/auth/register")(page);
  await page.locator("#reg-password").fill("Synthetic-Pass-1");
  await page.locator("#reg-password-confirm").fill("Synthetic-Pass-1");
  await page.locator('form button[type="submit"]').click();
  await page.getByText(lang === "fa" ? "ثبت‌نام را از ابتدا انجام دهید" : "register again from the start").waitFor();
  await page.locator("#reg-question").waitFor();
  check(sent === 1 && (await page.locator("#reg-password").count()) === 0, "one request, and no way back to the password step");
};

/** A test environment (D-362): the notice before anything is typed, and the refusal at the e-mail field with the values kept. SIMULATED. */
const registrationTestOnly = (lang, stop) => async (page) => {
  const notice = page.getByText(lang === "fa" ? "اطلاعات واقعی وارد نکنید" : "Do not enter real information");
  const email = page.locator("#reg-email");
  const go = page.locator('form button[type="submit"]');
  const focused = (id) => page.waitForFunction((d) => document.activeElement?.id === d, id);
  const section = (words) => [{ title: words, paragraphs: [`${words}. `.repeat(20)] }];
  const text = (version) => ({ version, validFrom: "2026-12-21", sections: { fa: section("متن نمونهٔ آزمایشی"), en: section("Sample test text") } });
  const asked = [];
  const sent = [];
  await legalTexts(page, {}, true);
  await page.route("**/api/v1/auth/register/texts", (r) => {
    asked.push(r.request().postDataJSON());
    if (stop === "refused") return r.fulfill({ status: 403, json: { code: "REGISTRATION_TEST_ONLY", message: "synthetic" } });
    if (stop === "missing") return r.fulfill({ status: 503, json: { code: "LEGAL_TEXT_NOT_PUBLISHED", message: "synthetic" } });
    return r.fulfill({ json: { test: true, terms: text(String(asked.length)), privacy: text("1") } });
  });
  await page.route("**/api/v1/auth/register/start", (r) => {
    sent.push(r.request().postDataJSON());
    if (stop === "texts-changed" && sent.length === 1) return r.fulfill({ status: 409, json: { code: "LEGAL_TEXT_CHANGED", message: "synthetic" } });
    return r.fulfill({ json: { registrationRequestId: "00000000-0000-4000-8000-0000000009c1", challengeId: "00000000-0000-4000-8000-0000000009c2" } });
  });
  await open(lang === "en" ? "/en/auth/register" : "/auth/register")(page);
  await email.waitFor();
  await notice.waitFor();
  check((await page.locator("#reg-question").count()) === 0, "the address before any choice");
  if (stop === "notice") return;
  await go.click();
  await page.locator("#reg-email-error").waitFor();
  check(asked.length === 0, "no request without an address");
  await email.fill("synthetic@example.test");
  await go.click();
  if (stop === "refused" || stop === "missing") {
    if (stop === "refused") {
      await page.waitForFunction((d) => document.querySelector("#reg-email-error")?.textContent.includes(d), lang === "fa" ? "ایمیل‌های تعیین‌شده" : "set up for the test");
      await focused("reg-email");
    } else await page.getByText(lang === "fa" ? "متن‌های آزمایشی هنوز منتشر نشده است" : "The test texts are not published yet").waitFor();
    return check(JSON.stringify(asked) === JSON.stringify([{ email: "synthetic@example.test" }]) && (await email.inputValue()) === "synthetic@example.test" && (await notice.count()) === 1, "one request, the typed value and the notice kept");
  }
  await focused("reg-address");
  for (const choice of [0, 1]) await page.locator('[role="group"][aria-labelledby="reg-question"]').getByRole("button").nth(choice).click();
  await page.locator("#reg-nationality").selectOption("DE");
  const box = page.locator("#reg-terms");
  await page.locator("#test-text-terms summary").click();
  await page.locator('#test-text-terms [role="region"]').waitFor();
  check((await page.locator('a[href$="/terms"], a[href$="/privacy"]').count()) === 0, "no link to a public page of a test text");
  await box.check();
  if (stop === "texts") return;
  if (stop === "address-changed") {
    await page.getByRole("button", { name: lang === "fa" ? "تغییر ایمیل" : "Change the address" }).click();
    await focused("reg-email");
    await email.fill("synthetic+two@example.test");
    await go.click();
    await focused("reg-address");
    return check(asked.length === 2 && !(await box.isChecked()) && (await page.locator("#reg-nationality").inputValue()) === "DE", "the texts asked for again, an empty box and the other fields kept");
  }
  await go.click();
  if (stop === "texts-changed") {
    await focused("reg-terms");
    await page.locator("#reg-terms-error").waitFor();
    check(asked.length === 2 && !(await box.isChecked()), "the test texts read again and an empty box");
    return check((await email.count()) === 0 && (await page.locator("#reg-address").count()) === 1, "the address kept");
  }
  await page.locator("[id^='reg-otp']").first().waitFor();
  const [body] = sent;
  check(sent.length === 1 && body.email === "synthetic@example.test" && body.termsVersion === "1" && body.privacyVersion === "1" && body.legalLanguage === lang && body.testTexts === true && body.termsAccepted === true, "one request with the versions that were shown, named as test texts");
};

/** Without the texts nobody is asked to accept them: no choice, no form, no request (OD-124). SIMULATED. */
const registrationClosed = (lang, stop) => async (page) => {
  await legalTexts(page, stop === "closed" ? { terms: "1" } : null);
  await open(lang === "en" ? "/en/auth/register" : "/auth/register")(page);
  if (stop === "closed") await page.getByText(lang === "fa" ? "ثبت‌نام هنوز باز نیست" : "Registration is not open yet").waitFor();
  else await page.getByRole("button", { name: lang === "fa" ? "تلاش دوباره" : "Try again" }).waitFor();
  check((await page.locator('form, [role="group"][aria-labelledby="reg-question"]').count()) === 0, "nothing to choose or fill in");
  if (stop === "closed") return;
  await page.unroute("**/api/v1/auth/legal-text*");
  await legalTexts(page, { terms: "1", privacy: "1" });
  await page.getByRole("button", { name: lang === "fa" ? "تلاش دوباره" : "Try again" }).click();
  await page.locator("#reg-question").waitFor();
};

// ---- The read-only marketplace of an ordinary build (Decision D-195). Every answer is SIMULATED. ----
const at = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();
const listed = (n, over) => ({
  opportunityId: `00000000-0000-4000-8000-0000000008c${n}`, state: "Active", title: `Synthetic opportunity ${n}`, mode: "auction", divisible: true,
  transactionCurrency: "USD", priceUnit: "USD/t", quantityUnit: "t", quantityCap: "500", minimumQuantity: "10", quantityStep: "10", basePrice: "100",
  priceStep: "1", maxPriceStep: null, priceWeight: "70", quantityWeight: "30", minAllocationQuantity: null, minTotalAllocation: null, maxWinnerCount: null,
  fullCompletionRequired: false, automaticExtensionEnabled: false, startTime: at(-1), endTime: at(24), withdrawalDeadline: null, ruleVersion: "1",
  parametersLockedAt: null, publishedAt: at(-48), isRemainder: false, parentOpportunityId: null, closureReason: null, viewerIsOrganizer: false, ...over,
});
const LISTED = [listed(1), listed(2, { state: "Published", mode: "tender", startTime: at(24), endTime: at(48) }), listed(3, { viewerIsOrganizer: true })];
const MINE = [
  listed(4, { state: "Draft", viewerIsOrganizer: true, rowVersion: "1", publishedAt: null }),
  listed(5, { viewerIsOrganizer: true, rowVersion: "1" }),
];
const offered = (n, over) => ({
  offerId: `00000000-0000-4000-8000-0000000008e${n}`, opportunityId: LISTED[0].opportunityId, title: `Synthetic opportunity ${n}`, priceUnit: "USD/t",
  quantityUnit: "t", withdrawalDeadline: null, status: "active", mode: "auction", transactionCurrency: "USD", unitPrice: "123", quantity: "20", versionNo: 1,
  rank: 1, startTime: at(-1), endTime: at(24), competitionPhase: "open", competitionOutcome: null, allocation: null, updatedAt: at(-1), ...over,
});
const OFFERED = [offered(1), offered(2, {
  endTime: at(-0.5), competitionPhase: "closed",
  allocation: { allocationId: "00000000-0000-4000-8000-0000000008f1", status: "provisional", quantity: "20", reserveInvitation: false, reservationExpiresAt: at(12), confirmedAt: null },
})];
const readOnlyMarket = (lang, route, empty = false, failed = "") => async (page) => {
  const pageOf = (items) => ({ items: empty ? [] : items, nextCursor: null, serverTime: at(0) });
  const { server } = await mainForm(page, lang, route, (pathname) => {
    if (failed && pathname.endsWith(failed)) return null; // answered with 503
    if (pathname === "/api/v1/opportunities") return pageOf(LISTED);
    if (pathname === "/api/v1/opportunities/mine") return pageOf(MINE);
    if (pathname === "/api/v1/offers") return pageOf(OFFERED);
    if (pathname.endsWith("/documents")) return { items: [] };
    return [...LISTED, ...MINE].find((item) => pathname === `/api/v1/opportunities/${item.opportunityId}`) ?? null;
  });
  await page.getByText(lang === "fa" ? "بازار فعلاً فقط برای مشاهده است" : "The marketplace is view-only for now").waitFor();
  await page.waitForFunction(() => !document.querySelector('main [class*="skeleton"]'));
  check((await page.locator("main").first().innerText()).includes("Synthetic opportunity") !== empty, "the records, or an empty state");
  if (failed) await page.locator("#opportunity-tab-documents").click();
  if (failed) await page.locator("#documents").getByRole("button", { name: lang === "fa" ? "تلاش دوباره" : "Try again" }).waitFor();
  const links = await page.locator("main a[href]").evaluateAll((all) => all.map((a) => a.getAttribute("href")));
  check(!links.some((href) => /compete|opportunities\/new|edit=/.test(href)), `no link to a closed page, got ${links}`);
  check((await page.locator("#f-title, #offer-price, #cancel-reason").count()) === 0, "no form of a command");
  const text = await page.locator("main").first().innerText();
  const action = lang === "fa" ? /فرصت جدید|ادامهٔ پیش‌نویس|لغو این فرصت|ارسال برای تأیید|ورود به رقابت|رفتن به صفحهٔ تأیید نتیجه/ : /New opportunity|Continue draft|Cancel this|Send for approval|Enter the competition|Go to the result confirmation/;
  check(!action.test(text), "no invitation to an action");
  for (const closed of ["/opportunities/new", `/market/${LISTED[0].opportunityId}/compete`]) {
    const answer = await page.request.get(`${BASE}${lang === "en" ? "/en" : ""}${closed}`);
    check(answer.status() === 404, `${closed} to answer 404, got ${answer.status()}`);
  }
  check((await page.locator('nav a[href$="/market"], nav a[href$="/opportunities"], nav a[href$="/offers"]').count()) >= (page.viewportSize().width >= 1280 ? 3 : 0), "the three menu entries");
  check(server.commands.length === 0, "no command");
};

/** M08 (SIMULATED answers). The unread number is the service's, not the count of the rows. */
const inboxItem = (n, readAt) => ({ id: `00000000-0000-4000-8000-0000000009a${n}`, subject: `Synthetic notice ${n}`, body: "Synthetic body.", eventType: "synthetic", createdAt: at(-n), readAt });
const inbox = (lang, state) => async (page) => {
  const { server } = await mainForm(page, lang, "/account/notifications", (pathname) => {
    if (!pathname.startsWith("/api/v1/notifications")) return null;
    if (state === "off") return 404;
    if (pathname.endsWith("/unread-count")) return { unread: state === "empty" ? 0 : 7 };
    return { items: state === "empty" ? [] : [inboxItem(1, null), inboxItem(2, at(-1))], nextCursor: state === "empty" ? null : "synthetic" };
  });
  const shown = { list: "Synthetic notice 1", empty: lang === "fa" ? "هنوز اعلانی ندارید." : "You have no notifications yet.", off: lang === "fa" ? "اعلان‌ها هنوز در دسترس نیستند." : "Notifications are not available yet." }[state];
  await page.getByText(shown).waitFor();
  if (state === "list") check((await page.getByRole("tab").nth(1).innerText()).includes(lang === "fa" ? "۷" : "7"), "the unread number of the service");
  if (state === "off") check((await page.locator("main").getByRole("button").count()) === 0 && (await page.getByRole("tab").count()) === 0, "no retry and no list while switched off");
  check(server.commands.length === 0, "no command");
};

/** Answers that are late or fail, after the first page is shown (M08). */
const inboxFaults = (fault) => async (page) => {
  await inbox("fa", "list")(page);
  const seen = { pages: 0 };
  await page.route("**/api/v1/notifications**", async (r) => {
    const url = new URL(r.request().url());
    const json = (status, body) => r.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (r.request().method() === "POST") return r.fulfill({ status: 204 });
    if (url.pathname.endsWith("/unread-count")) return fault === "count" ? json(503, { code: "UNAVAILABLE" }) : json(200, { unread: 7 });
    if (url.searchParams.get("cursor")) {
      seen.pages += 1;
      await new Promise((done) => setTimeout(done, 800));
      return fault === "more" ? json(503, { code: "UNAVAILABLE" }) : json(200, { items: [inboxItem(3, at(-2))], nextCursor: null });
    }
    return json(200, { items: [inboxItem(1, null)], nextCursor: null });
  });
  const more = page.getByRole("button", { name: "اعلان‌های بیشتر" });
  const third = page.getByText("Synthetic notice 3");
  const settled = () => page.waitForTimeout(1600);
  if (fault === "tab") {
    await more.click();
    await page.getByRole("tab").nth(1).click();
    await settled();
    check((await third.count()) === 0, "no page of the other filter");
  }
  if (fault === "twice") {
    await more.dblclick();
    await settled();
    check(seen.pages === 1 && (await third.count()) === 1, `one read and one row, got ${seen.pages}`);
  }
  if (fault === "more") {
    await more.click();
    await page.getByText("اعلان‌های بیشتر دریافت نشد").waitFor();
    check((await page.getByText("Synthetic notice 1").count()) === 1 && (await more.count()) === 1, "the list and the offer to stay");
  }
  if (fault === "count") {
    await page.getByRole("button", { name: /Synthetic notice 1/ }).click();
    await page.waitForFunction(() => !/۷/.test(document.querySelector('main [role="tablist"]')?.textContent ?? "۷"));
    check((await page.getByText("تأیید نشد").count()) === 0, "a confirmed marking is not reported as unconfirmed");
  }
};

const both = (name, make) => ["fa", "en"].map((lang) => [`${name}-${lang}`, make(lang)]);
const SURFACES = {
  "main-public": () => [
    ["home", "/"], ["register", "/auth/register"], ["recover-password", "/auth/recover/password"],
    ["recover-username", "/auth/recover/username"], ["access-support", "/auth/support"],
  ].flatMap(([name, route]) => both(name, (lang) => open(lang === "en" ? `/en${route === "/" ? "" : route}` : route))).concat(
    both("not-found", notFound), ["closed", "open", "failed"].flatMap((stop) => both(`legal-${stop}`, (lang) => legalPage(lang, stop))).map(([name, go]) => [name, go, new Set([390])]), ["message", "sent"].flatMap((stop) => both(`register-legal-${stop}`, (lang) => legalChanged(lang, stop))).map(([name, go]) => [name, go, DEEP_WIDTHS]), ["notice", "refused", "missing", "texts", "address-changed", "texts-changed", "sent"].flatMap((stop) => both(`register-test-only-${stop}`, (lang) => registrationTestOnly(lang, stop))).map(([name, go]) => [name, go, DEEP_WIDTHS]), both("register-legal-restart", legalRestart).map(([name, go]) => [name, go, DEEP_WIDTHS]), ["closed", "failed"].flatMap((stop) => both(`register-${stop}`, (lang) => registrationClosed(lang, stop))).map(([name, go]) => [name, go, DEEP_WIDTHS]), both("signed-out-visit", (lang) => signedOutVisit(lang, "/dashboard")),
    ...[["market-list", "/market"], ["market-detail", `/market/${LISTED[0].opportunityId}`], ["market-my-opportunities", "/opportunities"], ["market-my-offers", "/offers"]]
      .map(([name, route]) => both(name, (lang) => readOnlyMarket(lang, route))),
    [
      ["market-list-empty", readOnlyMarket("fa", "/market", true), DEEP_WIDTHS], ["market-my-opportunities-empty", readOnlyMarket("fa", "/opportunities", true), DEEP_WIDTHS],
      ["market-my-offers-empty", readOnlyMarket("en", "/offers", true), DEEP_WIDTHS],
      ["market-documents-failed", readOnlyMarket("fa", `/market/${LISTED[0].opportunityId}`, false, "/documents"), DEEP_WIDTHS],
      ["market-draft-edit", readOnlyMarket("fa", `/opportunities/${MINE[0].opportunityId}?edit=1`), DEEP_WIDTHS],
    ],
    [["signed-out-visit-security", signedOutVisit("fa", "/account/security"), DEEP_WIDTHS]],
    both("notifications", (lang) => inbox(lang, "list")),
    [["notifications-empty", inbox("fa", "empty"), DEEP_WIDTHS], ["notifications-off-fa", inbox("fa", "off"), DEEP_WIDTHS], ["notifications-off-en", inbox("en", "off"), DEEP_WIDTHS]],
    ["tab", "twice", "more", "count"].map((fault) => [`notifications-fault-${fault}-fa`, inboxFaults(fault), DEEP_WIDTHS]),
  ),
  "main-forms": () => [
    ...both("draft-returned", draftReturned),
    ...both("draft-outside-hours", outsideHours),
    ...both("draft-ends-after-delivery", endsAfterDelivery),
    ...both("register-individual-blank", (lang) => blankRegistration(lang, [0, 0], "reg-first-name")),
    ...both("register-company-blank", (lang) => blankRegistration(lang, [1], "reg-legal-name")),
    ...both("register-company-abroad", companyNote),
    ...both("register-company-ceo", (lang) => companySteps(lang, "ceo")),
    ...both("register-company-contact", (lang) => companySteps(lang, "contact")),
    ...both("register-company-sent", (lang) => companySteps(lang, "sent")),
    ...both("draft-held", draftHeld),
    ...both("passport-expired", (lang) => passport(lang, "expired")),
    ...["ask", "none"].flatMap((stop) => both(`consent-passport-${stop}`, (lang) => typedConsent(lang, stop))).map(([name, go]) => [name, go, DEEP_WIDTHS]),
    ...both("passport-empty", (lang) => passport(lang, "empty")),
    ...both("passport-iranian", (lang) => passport(lang, "iranian")).map(([name, go]) => [name, go, DEEP_WIDTHS]),
    ...["needed", "sent"].flatMap((stop) => both(`passport-image-${stop}`, (lang) => passportImage(lang, stop))),
    ...["refused", "scanning", "closed", "refused-closed"].flatMap((stop) => both(`passport-image-${stop}`, (lang) => passportImage(lang, stop))).map(([name, go]) => [name, go, DEEP_WIDTHS]),
    ...both("foreign-company-empty", (lang) => foreignCompany(lang, "company")),
    ...both("foreign-company-passport", (lang) => foreignCompany(lang, "passport")),
    ...both("foreign-company-file", (lang) => foreignCompany(lang, "file")),
    ...both("foreign-company-waiting", (lang) => foreignCompany(lang, "waiting")),
    ...both("foreign-company-iranian-ceo", (lang) => foreignCompany(lang, "iranian-ceo")),
    ...["ask", "accepted"].flatMap((stop) => both(`consent-${stop}`, (lang) => identityConsent(lang, stop))),
    ...["none", "changed", "required"].flatMap((stop) => both(`consent-${stop}`, (lang) => identityConsent(lang, stop))).map(([name, go]) => [name, go, DEEP_WIDTHS]),
    ...["mobile", "company", "person"].flatMap((step) => ["ask", "none", "required"].flatMap((stop) => both(`consent-${step}-${stop}`, (lang) => consentFirst(lang, step, stop)))).map(([name, go]) => [name, go, DEEP_WIDTHS]),
    ...both("representative-number", (lang) => representative(lang, "number")),
    ...both("representative-video", (lang) => representative(lang, "video")),
    ...both("video-not-compared", (lang) => videoAnswer(lang, "VISUAL_KYC_NOT_COMPARED")).map(([name, go]) => [name, go, DEEP_WIDTHS]),
    ...both("video-lost-answer", (lang) => videoAnswer(lang, "LOST")).map(([name, go]) => [name, go, DEEP_WIDTHS]),
    ...both("video-closed-hours", (lang) => videoAnswer(lang, "VISUAL_KYC_CLOSED_HOURS")).map(([name, go]) => [name, go, DEEP_WIDTHS]),
    ...["live", "counting", "done", "dark", "hidden", "chosen", "chosen-large", "denied", "file-only"].flatMap((stop) => both(`selfie-${stop}`, (lang) => selfie(lang, stop))).map(([name, go]) => [name, go, DEEP_WIDTHS]),
    ...["list", "sent"].flatMap((stop) => both(`privacy-requests-${stop}`, (lang) => privacyRequests(lang, stop))),
    ...["self-code", "declined"].flatMap((stop) => both(`account-category-${stop}`, (lang) => accountCategory(lang, stop))),
    ...["self-iranian", "self-duplicate", "self-elsewhere", "self-confirmed", "self-lost", "request-sent", "request-lost", "open", "company"].flatMap((stop) => both(`account-category-${stop}`, (lang) => accountCategory(lang, stop))).map(([name, go]) => [name, go, DEEP_WIDTHS]),
    ...["empty", "open", "lost"].flatMap((stop) => both(`privacy-requests-${stop}`, (lang) => privacyRequests(lang, stop))).map(([name, go]) => [name, go, DEEP_WIDTHS]),
    ...["due", "accepted", "test-due"].flatMap((stop) => both(`account-legal-${stop}`, (lang) => accountLegal(lang, stop))),
    ...["banner", "empty", "done", "changed", "lost", "partial", "test-done", "test-accepted"].flatMap((stop) => both(`account-legal-${stop}`, (lang) => accountLegal(lang, stop))).map(([name, go]) => [name, go, DEEP_WIDTHS]),
    ...["text", "unconfirmed", "refused", "replaced", "accepted"].flatMap((stop) => both(`undertaking-${stop}`, (lang) => undertaking(lang, stop))),
    ["undertaking-none-fa", undertaking("fa", "none"), DEEP_WIDTHS],
    ...["open", "code"].flatMap((stop) => ["participant", "organizer"].flatMap((side) => both(`confirm-${side}-${stop}`, (lang) => confirmation(lang, side, stop)))),
    ...["refused", "recorded", "suspended"].flatMap((stop) => ["participant", "organizer"].flatMap((side) => both(`confirm-${side}-${stop}`, (lang) => confirmation(lang, side, stop))))
      .concat(both("confirm-participant-held", (lang) => confirmation(lang, "participant", "held")), both("confirm-organizer-held", (lang) => confirmation(lang, "organizer", "held")), both("confirm-participant-referred", (lang) => confirmation(lang, "participant", "referred")), both("confirm-participant-unsent", (lang) => confirmation(lang, "participant", "unsent")), both("confirm-participant-lost", (lang) => confirmation(lang, "participant", "lost")), both("confirm-organizer-changed", (lang) => confirmation(lang, "organizer", "changed")))
      .map(([name, go]) => [name, go, DEEP_WIDTHS]),
    ...["person", "company"].flatMap((stop) => both(`counterparty-${stop}`, (lang) => counterparty(lang, stop))),
    ...["alone", "unavailable", "closed", "failed"].flatMap((stop) => both(`counterparty-${stop}`, (lang) => counterparty(lang, stop))).map(([name, go]) => [name, go, DEEP_WIDTHS]),
    ...both("offer-held", (lang) => offerHeld(lang, false)), ...both("competition-rules", workspaceTabs), ...both("competition-paused", competitionPaused), ...both("competition-paused-first", competitionPausedFirst),
    ...both("opportunity-paused", opportunityPaused), ...both("offers-paused", offersPaused),
    ...both("invoices", invoiceList()),
    ...["empty", "off"].flatMap((stop) => both(`invoices-${stop}`, invoiceList(stop))).map(([name, go]) => [name, go, DEEP_WIDTHS]),
    ...["sent", "reviewed"].flatMap((stop) => both(`invoice-${stop}`, invoiceReceipts(stop))),
    ...["unknown", "limit", "off", "settled", "history", "overdue", "paused", "unread"].flatMap((stop) => both(`invoice-${stop}`, invoiceReceipts(stop))).map(([name, go]) => [name, go, DEEP_WIDTHS]),
    ...both("invoice-sent-again", invoiceSentAgain).map(([name, go]) => [name, go, DEEP_WIDTHS]),
    ...both("market-not-active", marketNotActive).map(([name, go]) => [name, go, DEEP_WIDTHS]),
    ...both("market-test-account", (lang) => marketTestAccount(lang)).map(([name, go]) => [name, go, DEEP_WIDTHS]),
    ...both("market-refusal-reasons", (lang) => marketTestAccount(lang, ["LEGAL_TEXT_NOT_ACCEPTED", "FEE_DEBT_OVERDUE"])).map(([name, go]) => [name, go, DEEP_WIDTHS]),
    ...both("verification-test-account", verificationTestAccount).map(([name, go]) => [name, go, DEEP_WIDTHS]),
    ...[
      ["draft-resumed-fa", draftResumed("fa")], ["draft-resumed-en", draftResumed("en")], ["draft-other-account", draftOtherAccount],
      ["draft-signed-out", draftSignedOut], ["offer-revoked", offerRevoked], ["offer-rules-changed-fa", offerRulesChanged("fa")], ["offer-rules-changed-en", offerRulesChanged("en")], ["offer-lost", offerLost], ["offer-lost-recorded", offerLostRecorded],
      ["draft-signed-out-elsewhere", draftSignedOutElsewhere], ["offer-resumed-fa", offerHeld("fa", true)],
      ["offer-resumed-en", offerHeld("en", true)], ["identity-not-kept", identityNotKept],
    ].map(([name, go]) => [name, go, DEEP_WIDTHS]),
    ...both("draft-steps", draftSteps).map(([name, go]) => [name, go, new Set([390])]),
  ],
  "main-review": () => [
    ...both("dashboard", dashboard), ...both("dashboard-trade", dashboardTab("trade")), ...both("dashboard-account", dashboardTab("account")),
    ...["loading", "empty", "partial"].map((data) => [`dashboard-${data}-fa`, review("", "fa", data)]),
    ...[["market", "#M02"], ["my-opportunities", "#M03"], ["my-offers", "#M04"], ["verification", "/verification"]]
      .flatMap(([name, target]) => both(name, (lang) => review(target, lang))),
    ...both("finance", finance),
    ["finance-detail-fa", financeDetail("fa", /INV-1405-1000000/, "INV-1405-1000000", "شماره صورتحساب")],
    ["finance-detail-en", financeDetail("en", /INV-1405-1000000/, "INV-1405-1000000", "Invoice number")],
    ["finance-unnumbered-fa", financeDetail("fa", /بدون شماره/, "00000000-0000-4000-8000-000000000a01", "شناسه صورتحساب")],
    ["market-empty-fa", review("#M02", "fa", "empty")],
    ...both("legal-text", (lang) => review("#legal", lang)),
  ],
  "admin-review": () => [
    ["login", open("/login")], ["login-secret", loginSecret], ["setup-secrets", setupSecrets], ["smtp-secret", smtpSecret], ["secret-tab", secretTab, DEEP_WIDTHS], ["menu-current", menuCurrent, new Set([1440])],
    ["dashboard", dashboardReady], ["dashboard-filter", dashboardFilter, DEEP_WIDTHS], ["dashboard-empty", dashboardEmpty], ["dashboard-partial", dashboardPartial], ["dashboard-gap", dashboardGap], ["dashboard-stale", dashboardStale], ["dashboard-retry", dashboardRetry, DEEP_WIDTHS], ["dashboard-open", dashboardOpen, new Set([1440])], ["dashboard-cut", dashboardCut, DEEP_WIDTHS], ["dashboard-session", dashboardSession, new Set([1440])],
    ["dashboard-figure", dashboardFigure, DEEP_WIDTHS], ["dashboard-test-texts", dashboardTestTexts, DEEP_WIDTHS],
    ["dashboard-unread", dashboardUnread, DEEP_WIDTHS], ["dashboard-limited", dashboardLimited], ["dashboard-no-work", dashboardNoWork, DEEP_WIDTHS], ["dashboard-loading", dashboardLoading, DEEP_WIDTHS],
    ["parties", partyUsers],
    ["parties-organizations", partyOrganizations], ["parties-filters", partyFilters], ["parties-none", partyNone, DEEP_WIDTHS], ["parties-many", partyMany, new Set([320, 390, 768, 1440])],
    ["parties-failed", partyFailed, DEEP_WIDTHS], ["parties-waits", partyWaits, DEEP_WIDTHS], ["parties-one-list", partyOneList, DEEP_WIDTHS],
    ["user-record", admin("/identity/parties/users/00000000-0000-4000-8000-000000000103")],
    ["user-record-verification", recordTab("/identity/parties/users/00000000-0000-4000-8000-000000000103", "verification", "احراز هویت")],
    ["user-record-companies", recordTab("/identity/parties/users/00000000-0000-4000-8000-000000000103", "companies", "شرکت‌ها")],
    ["organization-record-people", recordTab("/identity/parties/organizations/00000000-0000-4000-8000-000000000201", "people", "افراد مرتبط")],
    ["kyc-case-history", caseHistory],
    ["organization-record", admin("/identity/parties/organizations/00000000-0000-4000-8000-000000000201")],
    ["kyc-queues", admin("/identity/kyc/queues")],
    ["kyc-case-decision", kycDecision, new Set([390])],
    ["kyc-case", admin("/identity/kyc/cases/00000000-0000-4000-8000-000000000301")],
    ["kyc-case-company", admin("/identity/kyc/cases/00000000-0000-4000-8000-000000000302")],
    ["kyc-queues-approved", queueApproved],
    ["kyc-representative-check", representativeStep("00000000-0000-4000-8000-000000000305", "بررسی دوبارهٔ فعال‌سازی")],
    ["kyc-representative-end", representativeStep("00000000-0000-4000-8000-000000000306", "غیرفعال کردن نماینده")],
    ["kyc-new-video", representativeStep("00000000-0000-4000-8000-000000000307", "درخواست ویدئوی تازه")],
    ["kyc-new-video-closed", noNewVideo, DEEP_WIDTHS],
    ["kyc-inquiry-question", identityInquiry("question")],
    ["kyc-inquiry-sent", identityInquiry("sent"), DEEP_WIDTHS],
    ["kyc-inquiry-off", identityInquiry("off"), DEEP_WIDTHS],
    ["kyc-queues-filtered", queueFiltered], ["kyc-case-help", pageHelp("/identity/kyc/cases/00000000-0000-4000-8000-000000000301")],
    ["menu-open", menuOpen, new Set([320, 390, 768])], ["menu-compact", menuCompact, new Set([1024, 1440])],
    ["market-opportunities", admin("/marketplace/opportunities?state=all")],
    ["market-opportunities-empty", admin("/marketplace/opportunities?state=Cancelled")],
    ["market-opportunities-filtered", filteredOpportunities], ["market-opportunities-past-end", pastEndOpportunities],
    ["competitions", admin("/marketplace/competitions")], ["competition", competition], ["competition-paused", competitionPausedAdmin],
    ["review-list", admin("/marketplace/result-confirmations")], ["review-list-closed", admin("/marketplace/result-confirmations?tab=closed"), DEEP_WIDTHS], ["review-limit", reviewLimit], ["review-question", reviewCase("question")],
    ...["note", "sent", "overtaken", "hours", "unknown", "locked"].map((stop) => [`review-${stop}`, reviewCase(stop), DEEP_WIDTHS]),
    ["market-opportunity", admin("/marketplace/opportunities/00000000-0000-4000-8000-000000000501")], ["market-opportunity-document", openDocument], ["market-opportunity-decision", opportunityDecision, new Set([390])], ["market-opportunity-read-only", opportunityReadOnly, new Set([390])],
    ["market-opportunity-terms", admin("/marketplace/opportunities/00000000-0000-4000-8000-000000000501?tab=terms")], ["market-opportunity-records", opportunityRecords],
    ["opportunity-review-question", opportunityReview("question")],
    ...["approved", "first", "rejected", "other-account", "unread", "cancel"].map((stop) => [`opportunity-review-${stop}`, opportunityReview(stop), DEEP_WIDTHS]),
    ["market-opportunity-cancelled", admin("/marketplace/opportunities/00000000-0000-4000-8000-000000000509")], ["catalog-template-editor", templateEditor],
    ["catalog", admin("/marketplace/catalog")], ["catalog-units", catalogEntry], ["catalog-audit", catalogTab("سوابق تغییر")], ["catalog-duplicates", catalogDuplicates],
    ["catalog-category", admin("/marketplace/catalog/categories/00000000-0000-4000-8000-000000000601")],
    ...["template", "details"].map((tab) => [`catalog-category-${tab}`, admin(`/marketplace/catalog/categories/00000000-0000-4000-8000-000000000601?tab=${tab}`)]),
    ["audit", auditSearch("filled")], ["audit-empty", auditSearch("empty")], ["audit-refused", auditSearch("refused"), DEEP_WIDTHS], ["audit-failed", auditSearch("failed"), DEEP_WIDTHS],
    ["support-deactivate", admin("/support/deactivate-incomplete")],
    ["kyc-cancel-button", cancelButton],
    ["command-refused-market", refused(MARKET_FORM)], ["command-refused-kyc", refused(KYC_FORM)],
    ["command-review-market", resumed(MARKET_FORM, false), DEEP_WIDTHS], ["command-review-kyc", resumed(KYC_FORM, false), DEEP_WIDTHS],
    ["command-resent-market", resumed(MARKET_FORM, true), DEEP_WIDTHS], ["command-resent-kyc", resumed(KYC_FORM, true), DEEP_WIDTHS],
    ["command-unknown-market", unknownOutcome(MARKET_FORM, (_s, _json, r) => r.abort()), DEEP_WIDTHS],
    ["command-unknown-kyc", unknownOutcome(KYC_FORM, (_s, json) => json(504, { code: "COMMAND_OUTCOME_UNKNOWN" })), DEEP_WIDTHS],
    ["command-unknown-elsewhere", unknownElsewhere, DEEP_WIDTHS], ["command-operator-refused", operatorRefused, DEEP_WIDTHS], ["command-not-sent", notSent, DEEP_WIDTHS],
    ["configuration", admin("/system/configuration")], ["configuration-drafts", configurationDrafts], ["configuration-refusal", configurationRefusal, DEEP_WIDTHS], ...["own", "approved", "other"].map((stop) => [`configuration-approval-${stop}`, configurationApproval(stop), DEEP_WIDTHS]), ["configuration-editor", configurationEditor],
    ["configuration-groups", configurationGroups, DEEP_WIDTHS], ["configuration-tariff", configurationTariff, new Set([390, 768, 1280, 1440])],
    ["configuration-versions", configurationVersion], ["configuration-audit", configurationTab("audit", "انتشار نسخه")], ["configuration-sync", configurationTab("sync", "همگام‌سازی")],
    ["configuration-publication-unknown", publicationUnknown, DEEP_WIDTHS],
    ["configuration-hours-refused", weeklyHours("refused")], ["configuration-hours-filled", weeklyHours("filled")],
    ["configuration-hours-sent", weeklyHours("sent"), DEEP_WIDTHS],
    ["command-denied", denied, DEEP_WIDTHS], ["command-service-refusal", serviceRefusal, DEEP_WIDTHS],
    ["idle-held-market", idleHeld(MARKET_FORM)], ["idle-held-kyc", idleHeld(KYC_FORM), DEEP_WIDTHS],
    ["idle-resumed-market", idleResumed(MARKET_FORM), DEEP_WIDTHS], ["idle-resumed-kyc", idleResumed(KYC_FORM), DEEP_WIDTHS],
    ["idle-lost-right", idleLostRight, DEEP_WIDTHS], ["idle-without-text", idleWithoutText, DEEP_WIDTHS],
    ["signed-out-elsewhere", signedOutElsewhere, DEEP_WIDTHS],
    ["command-switched-account", switchedAccount, DEEP_WIDTHS], ["command-signed-out", signedOut, DEEP_WIDTHS], ["sign-out-unconfirmed", signOutUnconfirmed, DEEP_WIDTHS],
    ["permissions", admin("/security/permissions")], ["permissions-revoke", revokeQuestion], ["permissions-decide", decisionGrant], ["smtp", admin("/communications/providers/smtp")],
    ["email-delivery", admin("/communications/registration-email-delivery")],
    ...["sms", "blank", "hidden", "leave", "saved", "publish", "history"].map((stop) => [`notice-title-${stop}`, noticeTitle(stop), DEEP_WIDTHS]),
    ["setup-password", setupStep("password")], ["setup-totp", setupStep("totp")],
    ["finnotech", admin("/system/external-services/finnotech")], ["finnotech-check-failed", finnotechCheckFailed],
    ...["tokens", "services", "sms", "history"].map((tab) => [`finnotech-${tab}`, admin(`/system/external-services/finnotech?tab=${tab}`)]),
    ["support-tickets", admin("/support/tickets")],
    ["legal-list", admin(LEGAL_PAGE)], ["legal-text", admin(`${LEGAL_PAGE}/terms`)], ["legal-text-en", admin(`${LEGAL_PAGE}/terms?group=en`), DEEP_WIDTHS],
    ["legal-decision", admin(`${LEGAL_PAGE}/terms?tab=decision`)], ["legal-returned", admin(`${LEGAL_PAGE}/passport?tab=decision`), DEEP_WIDTHS],
    ["legal-versions", async (page) => { await admin(`${LEGAL_PAGE}/privacy?tab=versions`)(page); await page.locator("main summary").locator("visible=true").nth(1).click(); await page.locator('main [role="region"]').locator("visible=true").waitFor(); }],
    ["legal-history", async (page) => { await admin(`${LEGAL_PAGE}/terms?tab=history`)(page); await page.locator("main summary").locator("visible=true").last().click(); await page.locator('main [role="region"]').locator("visible=true").waitFor(); }],
    ["legal-edit-typed", legalEdit("typed")], ...["saved", "lost", "overtaken"].map((stop) => [`legal-edit-${stop}`, legalEdit(stop), DEEP_WIDTHS]),
    ["legal-first", legalFirst], ["legal-publish-question", legalPublish("question")], ["legal-publish-sent", legalPublish("sent"), DEEP_WIDTHS],
    ["legal-publish-author", legalPublish("author"), DEEP_WIDTHS], ["legal-publish-test-refused", legalPublish("test-refused"), DEEP_WIDTHS],
    ["legal-tests", legalTests("list")], ...["waiting", "question", "done", "unknown"].map((stop) => [`legal-tests-${stop}`, legalTests(stop), DEEP_WIDTHS]), ["legal-refused", legalRefused, DEEP_WIDTHS],
    ["scanner", admin("/system/malware-scanner")], ["scanner-absent", scannerAbsent], ["scanner-unread", scannerUnread, DEEP_WIDTHS],
    ["approval-mode", async (page) => { await admin("/security/approvals")(page); await page.locator("main summary").first().click(); }],
    ["privacy-list", async (page) => { await admin(PRIVACY_PAGE)(page); await page.locator("main table").waitFor(); }],
    ["privacy-list-closed", async (page) => { await admin(`${PRIVACY_PAGE}?tab=closed`)(page); await page.locator("main table").waitFor(); }, DEEP_WIDTHS],
    ["privacy-received", adminPrivacy("received")], ["privacy-question", adminPrivacy("question")],
    ...["answered", "declined", "changed", "unknown", "signed-out"].map((stop) => [`privacy-${stop}`, adminPrivacy(stop), DEEP_WIDTHS]), ["privacy-unread", adminPrivacyUnread, DEEP_WIDTHS],
    ["category-list", async (page) => { await admin(CATEGORY_PAGE)(page); await page.locator("main table").waitFor(); }],
    ["category-list-closed", async (page) => { await admin(`${CATEGORY_PAGE}?tab=closed`)(page); await page.locator("main table").waitFor(); }, DEEP_WIDTHS],
    ["category-received", adminCategory("received")], ["category-question", adminCategory("question")],
    ...["approved", "declined", "changed", "moved", "iranian", "unknown", "signed-out"].map((stop) => [`category-${stop}`, adminCategory(stop), DEEP_WIDTHS]),
    ["evidence-versions", async (page) => { await admin(EVIDENCE_PAGE)(page); await page.locator("main table:visible").waitFor(); }],
    ["evidence-version", async (page) => { await admin(`${EVIDENCE_PAGE}/3`)(page); await page.locator('main [data-evidence-state="draft"]').waitFor(); await page.locator("main table").waitFor(); }],
    ["evidence-prepare", evidencePolicy("prepare")], ["evidence-rule", evidencePolicy("rule")],
    ...["empty", "first", "prepared", "overtaken", "unknown", "recorded", "prepare-signed-out", "draft", "question", "approved", "second", "behind", "retired", "moved", "signed-out"].map((stop) => [`evidence-${stop}`, evidencePolicy(stop), DEEP_WIDTHS]),
    ["evidence-not-allowed", evidenceNotAllowed, DEEP_WIDTHS],
    ["test-accounts", async (page) => { await admin(TEST_PAGE)(page); await page.locator("main table").first().waitFor(); }],
    ["test-accounts-ended", async (page) => { await admin(`${TEST_PAGE}?tab=ended`)(page); await page.locator("main table:visible").waitFor(); }, DEEP_WIDTHS],
    ["test-account-add", testAccounts("add")], ["test-account-listed", testAccounts("listed")],
    ...["empty", "added", "refused", "closed", "question", "verified", "ended", "changed", "unknown", "signed-out", "add-signed-out"].map((stop) => [`test-account-${stop}`, testAccounts(stop), DEEP_WIDTHS]),
    ["test-accounts-not-allowed", testAccountsNotAllowed, DEEP_WIDTHS],
    ["dead-letters", async (page) => { await admin(DEAD_PAGE)(page); await page.locator("main details").nth(5).waitFor(); await page.locator("main summary").nth(2).click(); }],
    ["dead-letters-requests", deadLetterRequests], ["dead-letters-competition", deadLettersCompetition], ["dead-letter-publication", deadLetterPublication, DEEP_WIDTHS], ["dead-letters-service-kept", deadLettersServiceKept, DEEP_WIDTHS], ["dead-letters-quick-choices", deadLettersQuickChoices, DEEP_WIDTHS], ["dead-letters-quick-back", deadLettersQuickBack, DEEP_WIDTHS], ["dead-letters-competition-closed", deadLettersCompetitionClosed, DEEP_WIDTHS], ["dead-letter-form", deadLetters("form")], ["dead-letter-asked", deadLetters("asked")],
    ...["empty", "closed", "busy", "changed", "applied", "stays", "already", "no-effect", "not-applied", "expired", "deadline", "of-another", "not-checked", "again", "unknown", "unknown-busy", "request-unknown", "signed-out", "confirm-signed-out"].map((stop) => [`dead-letter-${stop}`, deadLetters(stop), DEEP_WIDTHS]),
    ["dead-letters-not-allowed", deadLettersNotAllowed, DEEP_WIDTHS],
    ["identity-tests", async (page) => { await admin(IDENTITY_TEST_PAGE)(page); await page.locator('[data-identity-test="current"]').waitFor(); }],
    ["identity-tests-ended", identityTestsEnded], ["identity-test-open", identityTests("open")],
    ...["empty", "opened", "refused", "off", "running", "returned", "expired", "open-unknown", "closed", "question", "ended", "changed", "unknown", "signed-out", "open-signed-out"].map((stop) => [`identity-test-${stop}`, identityTests(stop), DEEP_WIDTHS]),
    ["identity-tests-not-allowed", identityTestsNotAllowed, DEEP_WIDTHS],
    ["approval-mode-question", approvalMode("question")],
    ...["sent", "unchanged", "unknown"].map((stop) => [`approval-mode-${stop}`, approvalMode(stop), DEEP_WIDTHS]), ["approval-mode-unread", approvalModeUnread, DEEP_WIDTHS],
    ["receipts", receiptQueue("")], ["receipts-accepted", receiptQueue("accepted_for_confirmation"), DEEP_WIDTHS], ["receipts-closed", receiptsClosed, DEEP_WIDTHS],
    ["receipts-not-allowed", receiptsWith(), DEEP_WIDTHS], ["receipt-read-only", receiptsWith("invoice:view"), DEEP_WIDTHS], ["receipt-choice", receiptChoice], ["receipt-quick-choices", receiptQuickChoices, DEEP_WIDTHS],
    ...["unread", "waiting", "mismatch"].map((stop) => [`payment-${stop}`, paymentStatus(stop), stop === "waiting" ? undefined : DEEP_WIDTHS]),
    ["receipt-question", receiptReview("question")], ["receipt-confirm", receiptReview("confirm")], ["receipt-confirm-calendar", receiptReview("confirm-calendar")],
    ...["taken", "file", "missing", "accepted", "rejected", "changed", "unknown", "signed-out", "confirm-missing", "confirm-unread", "confirm-overtaken", "confirm-sending", "confirm-refused", "confirm-recorded", "confirm-repeated", "confirm-signed-out"].map((stop) => [`receipt-${stop}`, receiptReview(stop), DEEP_WIDTHS]),
    ...["issuance", "account", "reasons"].map((tab) => [`invoice-${tab}`, async (page) => { await admin(`${SETTINGS_PAGE}?tab=${tab}`)(page); await page.locator("main h2:visible").first().waitFor(); }]),
    ["invoice-issuance-question", invoiceSettings("issuance", "question")], ["invoice-account-question", invoiceSettings("account", "question")], ["invoice-reasons-question", invoiceSettings("reasons", "question")],
    ...["closed", "unavailable", "on", "off"].map((stop) => [`invoice-issuance-${stop}`, invoiceSettings("issuance", stop), DEEP_WIDTHS]),
    ...["closed", "empty", "real", "hidden", "entered", "removed", "changed", "unknown", "signed-out"].map((stop) => [`invoice-account-${stop}`, invoiceSettings("account", stop), DEEP_WIDTHS]),
    ...["closed", "entered", "overtaken"].map((stop) => [`invoice-reasons-${stop}`, invoiceSettings("reasons", stop), DEEP_WIDTHS]), ["invoice-settings-not-allowed", invoiceSettingsNotAllowed, DEEP_WIDTHS],
    ["released-allocations", releasedList], ["released-record", async (page) => { await admin(RELEASED_PAGE)(page); await page.locator("main summary").nth(1).click(); }],
    ["released-earlier", releasedEarlier], ["released-missing", releaseMissing], ["released-final", releaseFinal(false)], ["released-recorded", releaseFinal(true), DEEP_WIDTHS],
    ["released-changed", releaseChanged, DEEP_WIDTHS], ["released-disabled", releaseDisabled, DEEP_WIDTHS],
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
  // A frame that clips hides the sideways scrolling, not the cut text: measure what leaves the window
  // itself, except inside a part that scrolls or clips on its own.
  let cut = 0;
  for (const main of document.querySelectorAll("main")) {
    for (const el of main.querySelectorAll("*")) {
      if (!visible(el)) continue;
      let inner = el.parentElement;
      while (inner && inner !== main && getComputedStyle(inner).overflowX === "visible") inner = inner.parentElement;
      if (inner !== main) continue;
      const box = el.getBoundingClientRect();
      cut = Math.max(cut, Math.round(-box.left), Math.round(box.right - root.clientWidth));
    }
  }
  const tiny = new Set();
  for (const el of document.querySelectorAll("body *")) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (own && visible(el) && parseFloat(getComputedStyle(el).fontSize) < 12) tiny.add(`${getComputedStyle(el).fontSize} ${name(el)}`);
  }
  return {
    overflow: Math.max(cut, root.scrollWidth - root.clientWidth),
    smallTargets: small,
    lowContrast,
    textBelow12px: [...tiny],
    headings1: [...document.querySelectorAll("h1")].filter((el) => el.checkVisibility()).length,
    wordmarks: [...document.images].filter((i) => /\/brand\/.*Logo/.test(i.src) && visible(i)).length,
    lang: root.lang, dir: root.dir,
  };
}

/**
 * The focused element: does it show its focus, and is it covered (a sticky header or footer)? Its own
 * outline or shadow counts, or the outline of a frame around it, but a frame only when that outline
 * is absent without the focus. Runs in the browser.
 */
function focusState() {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  const outlined = (node) => { const s = getComputedStyle(node); return s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 2; };
  let box = outlined(el) ? el : null;
  if (!box) {
    for (let node = el.parentElement, i = 0; node && i < 3 && !box; node = node.parentElement, i += 1) if (outlined(node)) box = node;
    if (box) {
      el.blur();
      const permanent = outlined(box);
      el.focus({ preventScroll: true });
      if (permanent || !outlined(box)) box = null;
    }
  }
  /** The outline against what is painted just outside the element, whoever paints it; null on an image or gradient. */
  const outlineContrast = (node) => {
    const rgba = (value) => { const p = /^rgba?\(/.test(value) ? value.match(/[\d.]+/g).map(Number) : null; return p && [p[0], p[1], p[2], p[3] ?? 1]; };
    const light = (c) => { const [x, y, z] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)); return 0.2126 * x + 0.7152 * y + 0.0722 * z; };
    const b = node.getBoundingClientRect();
    const at = [[b.left - 4, (b.top + b.bottom) / 2], [b.right + 4, (b.top + b.bottom) / 2], [(b.left + b.right) / 2, b.top - 4], [(b.left + b.right) / 2, b.bottom + 4]]
      .find(([x, y]) => x > 0 && y > 0 && x < innerWidth && y < innerHeight);
    const ring = rgba(getComputedStyle(node).outlineColor);
    if (!at || !ring) return null;
    let back = [255, 255, 255];
    for (const layer of document.elementsFromPoint(...at).reverse()) {
      const style = getComputedStyle(layer);
      const color = rgba(style.backgroundColor);
      if (!color || style.backgroundImage !== "none" || layer.tagName === "IMG") return null;
      back = back.map((c, i) => color[i] * color[3] + c * (1 - color[3]));
    }
    const [x, y] = [light(ring.slice(0, 3)), light(back)];
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  const contrast = box ? outlineContrast(box) : null;
  const r = el.getBoundingClientRect();
  const label = el.closest("label") ?? el.labels?.[0] ?? null;
  // A reveal or calendar button inside the same field is not a cover; anything fixed or sticky is.
  const besideInField = (hit) => el.matches("input") && el.parentElement.contains(hit) && !["fixed", "sticky"].includes(getComputedStyle(hit).position);
  const points = [[0.5, 0.5], [0.1, 0.2], [0.9, 0.2], [0.1, 0.8], [0.9, 0.8]].map(([x, y]) => [r.left + r.width * x, r.top + r.height * y])
    .filter(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight);
  const free = points.filter(([x, y]) => { const hit = document.elementFromPoint(x, y); return hit && (el.contains(hit) || hit.contains(el) || label?.contains(hit) || besideInField(hit)); });
  const seen = r.width <= 1 || r.height <= 1 || el.closest(".visually-hidden") ? null : points.length === 0 ? "none" : free.length === 0 ? "none" : free.length < points.length ? "part" : "all";
  return {
    name: (el.getAttribute("aria-label") || el.innerText || el.id || el.tagName).trim().slice(0, 40),
    shown: Boolean(box) || getComputedStyle(el).boxShadow !== "none",
    contrast: contrast === null ? null : Number(contrast.toFixed(2)),
    seen,
    by: points.map(([x, y]) => document.elementFromPoint(x, y)).filter((hit) => hit && !el.contains(hit) && !hit.contains(el)).map((hit) => `${hit.tagName}.${hit.className}`.slice(0, 60))[0] ?? null,
  };
}

/** Tabs through the page and back: the order, stops without a clear indicator (WCAG 2.4.7, 1.4.11) and covered stops (2.4.11). */
async function focusStops(page) {
  const focusOrder = [];
  const focusBack = [];
  const unclear = new Set();
  const unsure = new Set();
  const focusCovered = [];
  for (const key of ["Tab", "Shift+Tab"]) {
    for (let i = 0; i < 40; i += 1) {
      await page.keyboard.press(key);
      await painted(page);
      const stop = await page.evaluate(focusState);
      if (!stop) break;
      if (key === "Tab") focusOrder.push(stop.name);
      // Both ways: a dialog that opens with the focus on its last control has stops only on the way back.
      if (stop.shown && stop.contrast === null) unsure.add(stop.name);
      if (!stop.shown || (stop.contrast !== null && stop.contrast < 3)) unclear.add(stop.contrast === null ? stop.name : `${stop.name} (${stop.contrast})`);
      if (key === "Shift+Tab") focusBack.push(stop.name);
      if (stop.seen === "none" || stop.seen === "part") focusCovered.push({ name: stop.name, key, seen: stop.seen, by: stop.by });
    }
  }
  return { focusOrder, focusBack, focusWithoutIndicator: [...unclear], focusContrastUnsure: [...unsure], focusCovered };
}

/**
 * Target size while the page is scrolled. A sticky header always slides over some content, so each
 * target axe reports there is scrolled into view and checked again: what is still too small or
 * covered is a defect. Both lists are recorded. Runs in the browser.
 */
async function scrolledTargets() {
  const options = { runOnly: { type: "rule", values: ["target-size"] } };
  const passing = new Set();
  const defects = new Set();
  const end = document.documentElement.scrollHeight - innerHeight;
  if (end < 40) return { scrolled: false, passing: [], defects: [] };
  for (const part of [0.15, 0.4, 0.7, 1]) {
    scrollTo(0, end * part);
    const run = await window.axe.run(document, options);
    for (const node of run.violations.flatMap((v) => v.nodes)) {
      const name = node.target.join(" ");
      document.querySelector(node.target[0])?.scrollIntoView({ block: "nearest" });
      const again = await window.axe.run(document, options);
      (again.violations.some((v) => v.nodes.some((n) => n.target.join(" ") === name)) ? defects : passing).add(name);
      scrollTo(0, end * part);
    }
  }
  scrollTo(0, 0);
  return { scrolled: true, passing: [...passing], defects: [...defects] };
}

mkdirSync(OUT, { recursive: true });
// No name but the loopback resolves, also for a redirect or a socket that a route handler does not see.
const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1 , EXCLUDE localhost", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
const elsewhere = (url) => /^(https?|wss?):$/.test(url.protocol) && !["127.0.0.1", "localhost"].includes(url.hostname);
/** The log and the summary of a run are public, like its files: a text that looks like real data is withheld. */
const publicText = (text) => { const kinds = confidential(text); return kinds.length ? `details withheld, they hold what looks like real data: ${kinds.join(", ")}` : text; };
const every = Array.from({ length: REPEAT }, () => SURFACES[SURFACE]().filter(([name]) => !ONLY || ONLY.split(",").includes(name))).flat().flatMap(([name, go, only]) => WIDTHS.filter((width) => !only || only.has(width)).map((width) => ({ name, go, width })));
const [, share, shares] = (/^([1-9])of([1-9])$/.exec(SHARE) ?? []).map(Number);
if (!(share <= shares)) throw new Error("SHARE is not a share such as 1of2");
const queue = every.filter((_, i) => i % shares === share - 1);
const total = queue.length;
if (!total) throw new Error(`no scenario named ${ONLY}`);
const results = [];

/** Keyboard focus kept as a picture, for a person to judge: dark and light sections, and controls near a bottom bar. */
const HOME_FOCUS = { hero: 'section[aria-labelledby="home-hero-title"] a >> nth=1', walkthrough: '[role="tab"][aria-selected="true"]', question: "summary >> nth=0", footer: "footer a >> nth=1" };
const FOCUS_PICTURES = { "home-fa": HOME_FOCUS, "home-en": HOME_FOCUS, finnotech: { check: 'button:has-text("بررسی اتصال")' }, "offer-resumed-fa": { limit: "#autobid-limit" } };
async function focusPictures(page, result, name, width) {
  for (const [part, selector] of Object.entries(FOCUS_PICTURES[name] ?? {})) {
    const control = page.locator(selector).last();
    const panel = await control.evaluate((el) => el.closest('[role="tabpanel"][hidden]')?.id ?? null);
    if (panel) await page.locator(`[aria-controls="${panel}"]`).click();
    await control.focus(); // the last input was the Tab key, so :focus-visible applies
    await painted(page);
    await picture(page, result, `${name}-${width}-focus-${part}.png`);
  }
}

/** Takes a picture only when the text on the page is synthetic (Decision D-212); ux-evidence-check.mjs refuses any other file. */
async function picture(page, result, file, options = {}) {
  const text = await page.evaluate(() => [document.title, document.body.innerText,
    ...[...document.querySelectorAll("input:not([type=password]), textarea")].flatMap((el) => [el.value, el.placeholder])].join("\n"));
  const kinds = confidential(text);
  if (kinds.length) throw new Error(`no picture, the page shows what looks like real data: ${kinds.join(", ")}`);
  await page.screenshot({ path: `${OUT}/${file}`, ...options });
  result.pictures.push(file);
}

/** What the page asked for and where it went, so that a failure in CI can be explained afterwards. */
function follow(page) {
  const started = Date.now();
  const events = [];
  const pending = new Map();
  const where = (url) => url.replace(BASE, "").slice(0, 120);
  const note = (what) => { events.push(`${Date.now() - started}ms ${what}`); if (events.length > 120) events.shift(); };
  page.on("request", (r) => { pending.set(r, `${r.method()} ${r.resourceType()} ${where(r.url())}`); note(`request ${pending.get(r)}`); });
  page.on("requestfinished", (r) => { note(`finished ${pending.get(r)}`); pending.delete(r); });
  page.on("requestfailed", (r) => { note(`failed ${pending.get(r)} ${r.failure()?.errorText}`); pending.delete(r); });
  page.on("framenavigated", (f) => note(`navigated ${where(f.url())}`));
  page.on("domcontentloaded", () => note("domcontentloaded"));
  page.on("load", () => note("load"));
  return () => ({ at: where(page.url()), pending: [...pending.values()], events });
}

// page.evaluate and close() have no limit of their own: run 51825375096 waited in one until the job was cancelled, without a result.
// A whole surface takes about two minutes, so a page that needs this long is stuck. It fails and names the step; nothing is retried.
const STUCK_MS = 120_000;
async function within(ms, work, what) {
  let timer;
  const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`stuck for ${ms / 1000}s: ${what()}`)), ms); });
  try { return await Promise.race([work, limit]); } finally { clearTimeout(timer); }
}

async function capture({ name, go, width }) {
  const result = { page: name, width, captured: false, pageErrors: [], cspViolations: [], pictures: [] };
  // Nothing outside this machine answers a page, so no real record can reach a picture.
  const outside = new Set();
  let context;
  let page;
  let trail = () => ({});
  const open = async () => {
    context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: "reduce", locale: "fa-IR" });
    await context.addInitScript(`window.textContrast = ${textContrast}`);
    context.on("request", (r) => { const url = new URL(r.url()); if (elsewhere(url)) outside.add(url.hostname); });
    await context.route(elsewhere, (route) => route.abort());
    page = await context.newPage();
    trail = follow(page);
    page.on("pageerror", (error) => result.pageErrors.push(String(error.message).split("\n")[0]));
    page.on("console", (m) => { if (/Content Security Policy/i.test(m.text())) result.cspViolations.push(m.text().slice(0, 240)); });
    // Registration needs published texts; the home page is seen as it is without them.
    if (SURFACE === "main-public" || (SURFACE === "main-forms" && name.startsWith("register-"))) await legalTexts(page, name.startsWith("register") ? { terms: "1", privacy: "1" } : {});
    if (SURFACE !== "admin-review") return;
    await page.route("**/*", async (route) => {
      if (route.request().resourceType() !== "document" || elsewhere(new URL(route.request().url()))) return route.fallback();
      const response = await route.fetch({ maxRedirects: 0 });
      return route.fulfill({ response, headers: { ...response.headers(), "content-security-policy": ADMIN_CSP, "x-frame-options": "DENY" } });
    });
  };
  let step = "opening the page";
  const run = async () => {
    await open();
    step = "the scenario";
    await go(page);
    if (REPEAT > 1) return;
    step = "the pictures";
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => { getSelection()?.removeAllRanges(); scrollTo(0, 0); }); // a sticky header would be painted over the middle of a full-page image
    await painted(page);
    await picture(page, result, `${name}-${width}.png`, { fullPage: true });
    if (DEEP_WIDTHS.has(width) && await page.evaluate(() => { const end = document.documentElement.scrollHeight - innerHeight; scrollTo(0, end / 2); return end > 200; })) {
      await picture(page, result, `${name}-${width}-scrolled.png`);
    }
    step = "the page length";
    result.height = await page.evaluate(() => document.documentElement.scrollHeight);
    check(SURFACE === "main-public" || name.startsWith("register-") || width !== 1440 || result.height <= LONGEST_PAGE, `a page of at most ${LONGEST_PAGE}px, got ${result.height}px: divide it into tabs (D-292)`);
    // Headless browsers paint no classic scroll bars, so the pictures cannot show this.
    check(await page.evaluate(() => [...document.querySelectorAll('[role="tablist"]')].every((row) =>
      row.scrollHeight <= row.clientHeight || !/auto|scroll/.test(getComputedStyle(row).overflowY))), "no vertical scroll bar in a row of tabs");
    step = "the measurements";
    await page.evaluate(() => scrollTo(0, 0));
    // Touch layouts are selected by `pointer: coarse`. The screenshot keeps the plain viewport.
    if (width <= 768) {
      const cdp = await context.newCDPSession(page);
      await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
      result.coarsePointer = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
    }
    Object.assign(result, await page.evaluate(measure));
    if (DEEP_WIDTHS.has(width)) {
      step = "axe";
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
      step = "the targets after scrolling";
      result.scrolledTargets = await page.evaluate(scrolledTargets);
      step = "the keyboard order";
      Object.assign(result, await focusStops(page));
      step = "the focus pictures";
      await focusPictures(page, result, name, width);
    }
    step = "the page width";
    check(result.overflow === 0, `a page no wider than the screen, got ${result.overflow}px more`);
  };
  try {
    await within(STUCK_MS, run(), () => step);
    check(outside.size === 0, `no request to another machine, got ${[...outside].join(", ")}`);
    result.captured = true;
  } catch (error) {
    result.error = String(error.message || error).split("\n")[0];
    result.failure = { message: String(error.message || error).slice(0, 1200), stack: String(error.stack || "").split("\n").filter((l) => l.includes("ux-audit.mjs")).slice(0, 6), ...trail() };
    const kinds = confidentialIn(result.failure);
    console.log(`FAILURE ${name} ${width}\n${kinds.length ? `details withheld, they hold what looks like real data: ${kinds.join(", ")}` : JSON.stringify(result.failure, null, 1)}`);
    if (step === "opening the page") queue.length = 0; // the browser itself does not answer, so every other page would wait as long
  }
  try {
    if (context) await within(STUCK_MS, context.close(), () => "closing the page");
  } catch (error) {
    result.captured = false;
    result.error ??= String(error.message);
    console.log(`FAILURE ${name} ${width}: ${publicText(String(error.message))}`);
  }
  results.push(result);
  // A run that is cut at its limit leaves no result: these lines tell how far it came.
  if (results.length % 50 === 0) console.log(`progress ${results.length}/${total} ${new Date().toISOString().slice(11, 19)}`);
}
await Promise.all(Array.from({ length: WORKERS }, async () => { while (queue.length) await capture(queue.shift()); }));
await within(STUCK_MS, browser.close(), () => "closing the browser").catch((error) => { console.log(`FAILURE ${publicText(String(error.message))}`); process.exitCode = 1; });

results.sort((a, b) => a.page.localeCompare(b.page) || a.width - b.width);
const captured = results.filter((r) => r.captured).length; // a page that was never opened has no result and is missing here
const lines = [`### UX audit: ${SURFACE}${shares > 1 ? ` ${SHARE}` : ""}`, "", `Revision \`${process.env.TESTED_SHA || "unknown"}\`, ${captured}/${total} captured. Synthetic or backend-less build, not the deployed environment.`, "", "| Page | Width | Overflow px | Targets under 44px | Text under 12px | Wordmarks | axe | Button or link contrast under 4.5 | No focus indicator | Focus covered | Target covered after scrolling to it | Page or CSP errors |", "|---|---|---|---|---|---|---|---|---|---|---|---|"];
for (const r of results) {
  if (!r.captured) { lines.push(`| ${r.page} | ${r.width} | NOT CAPTURED: ${publicText(r.error)} | | | | | | | | | |`); continue; }
  const phone = r.width <= 768; // the 44px target is required on touch layouts
  const axe = r.axe ? r.axe.map((v) => `${v.id} (${v.count})`).join(", ") || "none" : "";
  if (REPEAT > 1) continue; // nothing was measured
  if (r.overflow || (phone && r.smallTargets.length) || r.textBelow12px.length || r.wordmarks > 1 || r.axe?.length || r.lowContrast.length || r.focusWithoutIndicator?.length || r.focusCovered?.length || r.scrolledTargets?.defects.length || r.pageErrors.length || r.cspViolations.length)
    lines.push(`| ${r.page} | ${r.width} | ${r.overflow} | ${phone ? r.smallTargets.length : ""} | ${r.textBelow12px.length} | ${r.wordmarks} | ${axe} | ${r.lowContrast.map((c) => `${c.name} (${c.ratio})`).join(", ")} | ${r.focusWithoutIndicator?.length ?? ""} | ${r.focusCovered?.length ?? ""} | ${r.scrolledTargets?.defects.length ?? ""} | ${r.pageErrors.length + r.cspViolations.length || ""} |`);
}
writeFileSync(`${OUT}/results.json`, JSON.stringify({ surface: SURFACE, commit: process.env.TESTED_SHA || null, classification: SURFACE === "main-public" ? "MOCK (production build, no backend)" : SURFACE === "main-forms" ? "SIMULATED (production code, simulated answers)" : "SIMULATED (synthetic review build)", results }, null, 2));
const summary = lines.map((line, i) => (i < 6 ? line : publicText(line))).join("\n");
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
console.log(summary);
process.exit(captured < total || process.exitCode ? 1 : 0);
