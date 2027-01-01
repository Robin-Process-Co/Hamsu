// Browser acceptance of the TASK 15 previews (synthetic data only, loopback only).
// Run with the Main design-review export on MAIN_URL and the Admin design review on ADMIN_URL.
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const require = createRequire(path.resolve("frontend/package.json"));
const { chromium } = require("playwright");

const main = process.env.MAIN_URL;
const admin = process.env.ADMIN_URL;
const out = process.env.OUT_DIR || "review-evidence";
mkdirSync(out, { recursive: true });
const WIDTHS = [320, 390, 768, 1024, 1280, 1440, 1920];
const results = [];
const browser = await chromium.launch();

// D-212: screenshots are published as a CI artifact, so each one passes a check first.
// Only loopback pages are loaded, and a page showing a value that is not visibly synthetic
// is not captured. A failed check fails the run.
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
const PRIVATE = [
  ["e-mail address", /[a-z0-9._%+-]+@(?!(?:[a-z0-9-]+\.)*(?:example\.(?:test|com|org)|[a-z0-9-]+\.test)\b)[a-z0-9-]+(?:\.[a-z0-9-]+)+/i],
  // Sample numbers carry 000 after the operator code, for example 09120000001.
  ["mobile number", /(?<![0-9a-f-])(?:\+98|0098|0)9\d{2}(?!000)\d{7}(?!\d)/i],
  ["token", /eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]+|-----BEGIN [A-Z ]*PRIVATE KEY|\bhvs\.[\w-]{16,}/],
];
const latin = (text) => text.replace(/[۰-۹٠-٩]/g, (d) => String((d.charCodeAt(0) - (d >= "۰" ? 0x06f0 : 0x0660))));
async function confidential(page) {
  const text = await page.evaluate(() => [document.body.innerText,
    ...[...document.querySelectorAll("input:not([type=password]), textarea")].map((e) => e.value)].join("\n"));
  return PRIVATE.find(([, pattern]) => pattern.test(latin(text)))?.[0] ?? null;
}

// Pages whose scenario answers a request with a failure on purpose: the browser logs it itself.
const errorsExpected = new WeakSet();

async function step(name, width, run) {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  const outside = [];
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.protocol === "data:" || url.protocol === "blob:" || LOOPBACK.has(url.hostname)) return route.continue();
    outside.push(url.hostname);
    return route.abort();
  });
  const page = await context.newPage();
  const errors = [];
  page.on("console", (m) => m.type() === "error" && !(errorsExpected.has(page) && m.text().startsWith("Failed to load resource")) && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  let failure = null;
  try {
    await run(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    // A scroll region that hides part of a card passes the page check, so look inside tables too.
    const clipped = await page.locator("table").evaluateAll((tables) => tables.filter((t) => t.parentElement.scrollWidth > t.parentElement.clientWidth + 1).length);
    if (clipped) failure = `${clipped} table(s) wider than their region`;
    else if (overflow > 0) failure = `page overflows by ${overflow}px`;
    else if (errors.length) failure = `console: ${errors[0]}`;
  } catch (error) {
    failure = String(error.message || error).split("\n")[0];
  }
  await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
  // The value found is never printed: only its kind.
  const found = await confidential(page).catch(() => "unreadable page");
  if (outside.length) failure = "confidentiality: a request left the loopback preview";
  else if (found) failure = `confidentiality: ${found}; no screenshot`;
  if (!outside.length && !found) {
    await page.screenshot({ path: `${out}/${name}-${width}.png`, fullPage: true }).catch(() => {});
  }
  results.push({ name, width, ok: !failure, failure });
  await context.close();
}

const must = async (locator) => locator.first().waitFor({ state: "visible", timeout: 10000 });

async function openMain(page, fragment, lang) {
  await page.goto(main, { waitUntil: "networkidle" });
  if (lang === "en") await page.getByRole("button", { name: "English" }).click();
  await page.locator(`a[href$="${fragment}"]`).first().evaluate((a) => a.click());
}

for (const width of WIDTHS) {
  for (const lang of ["fa", "en"]) {
    const t = lang === "fa"
      ? { inbox: "اعلان‌ها", unread: "خوانده‌نشده", readAll: "علامت‌گذاری همه به‌عنوان خوانده‌شده", none: "اعلان خوانده‌نشده‌ای ندارید.", newAction: "درخواست تازه", send: "ارسال", required: "موضوع را بنویسید.", subject: "موضوع", message: "شرح درخواست" }
      : { inbox: "Notifications", unread: "Unread", readAll: "Mark all as read", none: "You have no unread notifications.", newAction: "New request", send: "Send", required: "Enter a subject.", subject: "Subject", message: "Describe your request" };

    await step(`main-notifications-${lang}`, width, async (page) => {
      await openMain(page, "#M08", lang);
      await must(page.getByRole("heading", { level: 2, name: t.inbox }));
      if ((await page.getByRole("heading", { level: 1 }).count()) !== 1) throw new Error("expected exactly one level-one heading");
      await page.locator('button[data-unread="true"]').first().click();
      await page.getByRole("button", { name: t.readAll }).click();
      await page.getByRole("tab", { name: new RegExp(t.unread) }).click();
    });

    await step(`main-support-${lang}`, width, async (page) => {
      await openMain(page, "#M10", lang);
      await page.getByRole("button", { name: t.newAction }).click();
      await page.getByRole("button", { name: t.send, exact: true }).click();
      await must(page.getByRole("alert").filter({ hasText: t.required }));
      // Focus goes to the first invalid field.
      if (!(await page.getByLabel(t.subject).evaluate((e) => e === document.activeElement))) throw new Error("invalid field not focused");
      await page.getByLabel(t.subject).fill("sample subject");
      await page.getByLabel(t.message).fill("sample body");
      await page.getByRole("button", { name: t.send, exact: true }).click();
      await page.getByRole("button", { name: /sample subject/ }).click();
      await must(page.getByText("sample body"));
    });

    await step(`main-support-unsent-text-${lang}`, width, async (page) => {
      const words = lang === "fa"
        ? { back: "بازگشت به درخواست‌ها", keep: "ادامهٔ نوشتن", title: "متن ارسال‌نشده" }
        : { back: "Back to requests", keep: "Keep writing", title: "Unsent text" };
      await openMain(page, "#M10", lang);
      await page.getByRole("button", { name: t.newAction }).click();
      const focused = (locator) => locator.evaluate((e) => e === document.activeElement);
      if ((await page.evaluate(() => document.activeElement?.tagName)) !== "H2") throw new Error("heading not focused");
      const noSecrets = lang === "fa" ? "رمز و کد تأیید ننویسید." : "Do not write passwords or verification codes.";
      await must(page.getByText(noSecrets));
      if ((await page.locator("textarea").getAttribute("aria-describedby")) !== "support-new-secrets") throw new Error("warning not tied to the field");
      await page.getByLabel(t.subject).fill("sample subject");
      await page.getByRole("button", { name: words.back }).click();
      await must(page.getByText(words.title));
      if (!(await focused(page.getByRole("button", { name: words.keep })))) throw new Error("warning not focused");
      await page.getByRole("button", { name: words.keep }).click();
      if (!(await focused(page.getByRole("button", { name: words.back })))) throw new Error("focus not returned");
    });

    await step(`main-support-reopen-and-files-${lang}`, width, async (page) => {
      const labels = lang === "fa"
        ? { old: "درخواست قدیمی", recent: "تغییر زبان حساب", open: "پرسش درباره مدارک", back: "بازگشت به درخواست‌ها", reason: "دلیل بازگشایی", reopen: "بازگشایی درخواست", reply: "پاسخ شما", add: "افزودن پرونده", type: "فقط PDF، JPG و PNG پذیرفته می‌شود.", size: "حجم پرونده بیش از ۵ مگابایت است.", scanning: "در انتظار بررسی امنیتی", expired: "مهلت بازگشایی" }
        : { old: "Old request", recent: "Changing the account language", open: "Question about company documents", back: "Back to requests", reason: "Why you are reopening", reopen: "Reopen request", reply: "Your reply", add: "Add a file", type: "Only PDF, JPG and PNG are accepted.", size: "The file is larger than 5 MiB.", scanning: "Waiting for security scan", expired: "The reopening time has passed" };
      await openMain(page, "#M10", lang);
      await page.getByRole("button", { name: new RegExp(labels.old) }).click();
      await must(page.getByText(labels.expired));
      await page.getByRole("button", { name: labels.back }).click();
      await page.getByRole("button", { name: new RegExp(labels.recent) }).click();
      await page.getByLabel(labels.reason).fill("sample reason");
      await page.getByRole("button", { name: labels.reopen }).click();
      await must(page.getByLabel(labels.reply));
      await must(page.getByText(lang === "fa" ? "رمز و کد تأیید ننویسید." : "Do not write passwords or verification codes."));
      const pick = (name, size) => page.getByLabel(labels.add).setInputFiles({ name, mimeType: "application/octet-stream", buffer: Buffer.alloc(size, 1) });
      await pick("sample.exe", 10);
      await must(page.getByRole("alert").filter({ hasText: labels.type }));
      await pick("large.pdf", 5_242_881);
      await must(page.getByRole("alert").filter({ hasText: labels.size }));
      await pick("ok.pdf", 10);
      await must(page.getByText(labels.scanning));
    });
  }

  for (const section of ["overview", "incidents", "contacts", "templates", "routing", "delivery", "support", "service-levels", "reports"]) {
    await step(`admin-${section}`, width, async (page) => {
      await page.goto(`${admin}/api/auth/review-enter`, { waitUntil: "networkidle" });
      await page.goto(`${admin}/communications/${section}`, { waitUntil: "networkidle" });
      await must(page.locator('nav[aria-label="بخش‌های ارتباطات"] a[aria-current="page"]'));
      if (section === "support") {
        await page.getByRole("tab", { name: /بدون مسئول/ }).click();
        const unassigned = page.locator('[aria-label="تیکت‌های بدون مسئول"]');
        await unassigned.getByRole("combobox").first().selectOption("o2");
        await must(unassigned.getByText("T-1002"));
        await unassigned.getByRole("button", { name: "ارجاع T-1002" }).click();
        await unassigned.waitFor({ state: "detached" });
        await page.getByRole("tab", { name: /ارجاع‌شده به من/ }).click();
        await page.locator('[aria-label="تیکت‌های من"]').getByRole("button", { name: /^باز کردن/ }).first().click();
        // The review badge covers the page foot on a narrow screen, so the switch is used from script.
        const failSwitch = page.locator("[data-review-fail]");
        await failSwitch.evaluate((input) => input.click());
        await page.getByLabel("پاسخ به مشتری").fill("پاسخ نمونه");
        await page.getByRole("button", { name: "ارسال پاسخ" }).click();
        await must(page.getByRole("alert").filter({ hasText: "مشخص نیست" }));
        if ((await page.getByLabel("پاسخ به مشتری").inputValue()) !== "پاسخ نمونه") throw new Error("text lost on failure");
        if (await page.getByRole("button", { name: "ارسال پاسخ" }).isDisabled()) throw new Error("button stays disabled");
        await failSwitch.evaluate((input) => input.click());
        await page.getByRole("button", { name: "ارسال پاسخ" }).click();
        await must(page.getByText("پاسخ نمونه", { exact: true }));
        if (!(await page.getByRole("region", { name: "گفتگوی T-1001" }).count())) throw new Error("conversation region missing");
        await must(page.getByRole("list", { name: "تشدیدهای ثبت‌شده" }).getByText("پیامی ارسال نمی‌شود"));
        await page.getByLabel("پاسخ به مشتری").fill("متن ناتمام");
        const openButton = page.getByRole("button", { name: "باز کردن T-1001" });
        await openButton.click();
        await must(page.getByRole("alertdialog", { name: "حذف پاسخ" }));
        await page.getByRole("button", { name: "ادامهٔ نوشتن پاسخ", exact: true }).click();
        if (!(await openButton.evaluate((e) => e === document.activeElement))) throw new Error("focus not returned");
        if ((await page.getByLabel("پاسخ به مشتری").inputValue()) !== "متن ناتمام") throw new Error("reply lost");
        await page.getByLabel("پاسخ به مشتری").fill("");
        await page.getByRole("button", { name: "تغییر به «حل‌شده»" }).click();
        await page.getByRole("button", { name: "تغییر به «بسته»" }).click();
        await must(page.getByRole("alertdialog", { name: "بستن تیکت" }));
        await page.getByRole("button", { name: "تیکت باز بماند", exact: true }).click();
      }
      if (section === "service-levels") {
        await must(page.getByText("هنوز نسخه‌ای منتشر نشده"));
        await page.getByRole("button", { name: /^انتشار نسخهٔ/ }).click();
        await must(page.getByText("فعال است"));
        const critical = page.getByRole("group", { name: "بحرانی" });
        // An unreadable value is an error on its field, never a silent "no target".
        await critical.getByLabel("رفع").fill("abc");
        await page.getByRole("button", { name: "ذخیرهٔ پیش‌نویس" }).click();
        await must(page.getByText("ذخیره نشد"));
        // The page moves focus after it has drawn the errors, so wait for it.
        await page.waitForFunction((e) => e === document.activeElement, await critical.getByLabel("رفع").elementHandle(), { timeout: 5000 })
          .catch(() => { throw new Error("invalid field not focused"); });
        await critical.getByLabel("رفع").fill("");
        await critical.getByLabel("اولین پاسخ").fill("۲۰");
        await page.getByRole("button", { name: "ذخیرهٔ پیش‌نویس" }).click();
        await must(page.getByText("کاربر دیگری باید منتشر کند"));
        if (!(await page.getByRole("button", { name: /^انتشار نسخهٔ/ }).isDisabled())) throw new Error("own draft publishable");
      }
      if (section === "delivery") {
        // The filter follows the state shown: a reported failure is found, a delivered SMS is not under "accepted".
        const list = page.locator('[aria-label="ارسال‌ها"]');
        await page.getByLabel("وضعیت", { exact: true }).selectOption("undelivered");
        await must(list.getByText("تحویل نشد", { exact: true }));
        if ((await list.locator("tbody tr").count()) !== 1) throw new Error("reported failure filter wrong");
        await page.getByLabel("وضعیت", { exact: true }).selectOption("accepted");
        if (await list.getByText("تحویل‌شده", { exact: true }).count()) throw new Error("a delivered message listed as accepted");
        await page.getByLabel("وضعیت", { exact: true }).selectOption("");
      }
      if (section === "templates") {
        // An English text opens alone, although a Persian one has the same key and version, and is written left to right.
        const english = page.getByText("Hamsu: configuration synchronization", { exact: false }).first();
        if ((await english.getAttribute("dir")) !== "ltr") throw new Error("English text not left to right");
        if (await english.isVisible()) throw new Error("a text in sight before it is opened");
        await page.locator("summary", { hasText: "(انگلیسی)" }).first().click();
        await must(english);
        await english.locator("..").getByRole("button", { name: "ویرایش در پیش‌نویس" }).click();
        const field = page.getByLabel("متن پیش‌نویس تازه");
        if ((await field.count()) !== 1 || (await field.getAttribute("dir")) !== "ltr") throw new Error("English draft field wrong");
        await page.getByRole("button", { name: "انصراف" }).click();
        await page.getByRole("button", { name: "ویرایش در پیش‌نویس" }).first().click();
        await page.getByLabel("متن پیش‌نویس تازه").fill("متن ناتمام");
        await page.getByRole("tab", { name: "ایمیل" }).click();
        await must(page.getByRole("alertdialog", { name: "حذف متن" }));
        await page.getByRole("button", { name: "ادامهٔ ویرایش", exact: true }).click();
        if ((await page.getByLabel("متن پیش‌نویس تازه").inputValue()) !== "متن ناتمام") throw new Error("draft lost");
        // One text at a time. The one with unsaved words says so while it is closed, and keeps them.
        const others = page.locator("summary", { hasText: "(فارسی)" });
        await others.first().click();
        await page.getByLabel("متن پیش‌نویس تازه").waitFor({ state: "hidden" });
        if ((await page.locator("details[open]").count()) !== 1) throw new Error("more than one text open");
        await page.locator("summary", { hasText: "متن ذخیره‌نشده" }).click();
        await must(page.getByLabel("متن پیش‌نویس تازه"));
        if ((await page.getByLabel("متن پیش‌نویس تازه").inputValue()) !== "متن ناتمام") throw new Error("draft lost by opening another text");
      }
      if (section === "incidents" || section === "overview") {
        // One open incident of each service: only the one that refuses operations says so.
        // By text: the narrow layout adds each column's label to the cell's name.
        const count = async (text) => page.getByText(text, { exact: true }).count();
        if ((await count("عملیات متوقف")) !== 1) throw new Error("restriction label wrong");
        if ((await count("اختلال پایدار، بدون محدودیت")) !== 1) throw new Error("unrestricted outage label missing");
      }
      if (section === "contacts") {
        const deactivate = page.getByRole("button", { name: "غیرفعال‌سازی", exact: true }).first();
        await deactivate.click();
        await must(page.getByRole("alertdialog", { name: "غیرفعال‌سازی گیرنده" }));
        await page.keyboard.press("Escape");
        if (await page.getByRole("alertdialog").count()) throw new Error("Escape did not close the confirmation");
        if (!(await deactivate.evaluate((e) => e === document.activeElement))) throw new Error("focus not returned");
        await page.getByRole("button", { name: "ثبت گیرنده" }).click();
        await must(page.getByRole("alert").filter({ hasText: "دست‌کم" }));
        await page.getByRole("button", { name: "ارسال کد به ایمیل" }).first().click();
        await page.getByLabel("کد تأیید").fill("000000");
        await page.getByRole("button", { name: "تأیید", exact: true }).click();
        await must(page.getByRole("alert").filter({ hasText: "کد پذیرفته نشد" }));
        await page.getByLabel("کد تأیید").fill("123456");
        await page.getByRole("button", { name: "تأیید", exact: true }).click();
        await page.getByLabel("کد تأیید").waitFor({ state: "detached" });
        await page.getByLabel("نام گروه تازه").fill("گروه نمونه");
        await page.getByRole("button", { name: "ساخت گروه" }).click();
        await page.getByRole("button", { name: "غیرفعال‌سازی «گروه نمونه»" }).click();
        await must(page.getByRole("alertdialog", { name: "غیرفعال‌سازی گروه" }));
        await page.getByRole("button", { name: "غیرفعال‌سازی گروه", exact: true }).click();
        await must(page.getByRole("button", { name: "فعال‌سازی «گروه نمونه»" }));
      }
    });
  }

  // SMS provider page: the states the independent review asked for, one picture each.
  for (const [slug, state] of [
    ["not-configured", "تنظیم نشده"], ["configured-off", "تنظیم شده، ارسال خاموش"],
    ["refused", "ثبت رد می‌شود"], ["unknown", "نتیجهٔ ثبت نامشخص"], ["saved", "تنظیم شده، ارسال خاموش"], ["confirm", "کلید سرور روشن"], ["no-permission", ""],
  ]) {
    await step(`admin-sms-providers-${slug}`, width, async (page) => {
      await page.goto(`${admin}/api/auth/review-enter`, { waitUntil: "networkidle" });
      await page.goto(`${admin}/communications/provider-states`, { waitUntil: "networkidle" });
      await must(page.getByText("ارسال پیامک اعلان‌ها با سرویس‌دهندهٔ پیش‌فرض خاموش است.", { exact: false }));
      // The review switches are at the foot, which the review badge may cover: used from script.
      if (slug === "no-permission") {
        await page.locator("[data-review-keys] label").filter({ hasText: "communications:channels_manage" }).locator("input").evaluate((e) => e.click());
        await must(page.getByText("برای تغییر، مجوز", { exact: false }));
        if (await page.getByRole("button", { name: "ثبت تنظیمات" }).count()) throw new Error("save shown without the key");
        return;
      }
      await page.locator("[data-review-states] label").filter({ hasText: state }).locator("input").evaluate((e) => e.click());
      await must(page.getByText(slug === "not-configured" ? "تنظیم نشده" : "تنظیم شده", { exact: true }).first());
      const line = await page.getByLabel("خط فرستندهٔ مگفا").inputValue();
      if (line !== (slug === "not-configured" ? "" : "3000000000")) throw new Error("sender field does not follow the data");
      if (slug === "refused" || slug === "unknown") {
        await page.getByRole("button", { name: "ثبت تنظیمات" }).click();
        await must(page.getByText(slug === "refused" ? "ثبت نشد." : "نتیجهٔ ثبت مشخص نیست.", { exact: false }));
        const save = page.getByRole("button", { name: "ثبت تنظیمات" });
        if (!(await save.isDisabled())) throw new Error("save open before the state was read again");
        await page.getByRole("button", { name: "خواندن وضعیت فعلی" }).click();
        await must(page.getByText("وضعیت فعلی:", { exact: false }));
        if (await save.isDisabled()) throw new Error("save still closed after the read");
      }
      if (slug === "confirm") {
        await page.getByLabel("فعال در پنل").evaluate((e) => e.click());
        await page.getByRole("button", { name: "ثبت تنظیمات" }).click();
        await must(page.getByRole("alertdialog", { name: "فعال‌سازی ارسال" }));
        if (!(await page.getByLabel("فعال در پنل").isDisabled())) throw new Error("form open under the confirmation");
      }
      if (slug === "saved") {
        await page.getByRole("button", { name: "ثبت تنظیمات" }).click();
        await must(page.getByRole("status").filter({ hasText: "ثبت شد." }));
      }
    });
  }
}

// The real SMS provider page: its own API calls are answered here with invented data.
const PROVIDER = { key: "magfa", enabled: false, isDefault: true, sender: "3000000000", version: 1, available: true, credentialsDelivered: true, sendingSwitch: true };
const TEST = { testId: "0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f", recipient: "+98******0000", errorCode: null, delivery: null, createdAt: "2026-12-21T07:30:00.000Z" };
for (const width of WIDTHS) {
  for (const state of ["off", "confirm", "accepted", "unknown", "refused"]) {
    await step(`admin-sms-page-${state}`, width, async (page) => {
      // The refused and the lost answer are meant to fail; the browser logs that by itself.
      if (state === "refused" || state === "unknown") errorsExpected.add(page);
      let tests = [];
      const reads = [];
      // Entering opens the dashboard, which reads its own data: the page's answers start after it.
      await page.goto(`${admin}/api/auth/review-enter`, { waitUntil: "networkidle" });
      await page.route("**/api/communications/**", (route) => {
        const path = new URL(route.request().url()).pathname;
        const post = route.request().method() === "POST";
        reads.push(path);
        const json = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
        if (path.endsWith("/sms-providers")) return json(200, { providers: [{ ...PROVIDER, sendingSwitch: state !== "off" }], failover: { enabled: false, version: 1 } });
        if (path.endsWith("/check")) return json(200, { ...tests[0], answered: false });
        if (!path.endsWith("/sms-tests")) return json(404, { code: "NOT_FOUND" });
        if (!post) return json(200, { tests });
        // A refusal proves that nothing was sent; a lost answer does not.
        if (state === "refused") return json(409, { code: "TEST_LIMIT_REACHED" });
        tests = [{ ...TEST, outcome: state === "unknown" ? "unknown" : "accepted" }];
        return state === "unknown" ? route.abort() : json(200, tests[0]);
      });
      await page.route("**/api/auth/me", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({
        username: "reviewer.synthetic", state: "active", setupComplete: true, isSuperAdmin: true,
        permissions: ["communications:view", "communications:channels_manage"] }) }));
      await page.goto(`${admin}/communications/sms-providers`, { waitUntil: "networkidle" });
      const opened = reads.length;
      await page.getByRole("tab", { name: "اعتبارنامه" }).click();
      await must(page.getByText("اعتبارنامهٔ مگفا", { exact: true }));
      await page.getByRole("tab", { name: "پیامک آزمایشی" }).click();
      const send = page.getByRole("button", { name: "ارسال آزمایشی" });
      await page.waitForLoadState("networkidle");
      if (reads.length !== opened) throw new Error(`a tab switch read again: ${reads.slice(opened)}`);
      if (state === "off") {
        if (!(await send.isDisabled())) throw new Error("test send open while sending is off");
        return;
      }
      await page.getByLabel("شمارهٔ موبایل شما").fill("09120000000");
      await must(page.getByRole("tab", { name: /پیامک آزمایشی.*تغییر ذخیره‌نشده/ }));
      await send.click();
      await must(page.getByRole("alertdialog", { name: "ارسال پیامک" }));
      if (state === "confirm") return;
      await page.getByRole("button", { name: "ارسال پیامک" }).click();
      if (state === "refused") await must(page.getByText("سقف سه پیامک", { exact: false }));
      else {
        if (state === "unknown") await must(page.getByText("نتیجه مشخص نیست", { exact: false }));
        await page.getByRole("button", { name: "بررسی تحویل" }).click();
        await must(page.getByText("وضعیت تازه‌ای از سرویس‌دهنده دریافت نشد.", { exact: false }));
      }
    });
  }
}

// The real message-text page: the publication question and the history of one text (invented data).
const CODE_TEXT = { templateKey: "registration.access_code", channel: "sms", locale: "fa-IR", subject: null };
const ACTIVE_TEXT = "همسو\nکد تأیید شماره موبایل: {{code}}\nاین کد را به کسی ندهید.";
const DRAFT_TEXT = "همسو\nکد تأیید: {{code}}\nاین کد را به کسی ندهید.";
for (const width of WIDTHS) {
  for (const state of ["publish", "history", "saved", "list", "conflict"]) {
    await step(`admin-message-texts-${state}`, width, async (page) => {
      const sent = [];
      await page.goto(`${admin}/api/auth/review-enter`, { waitUntil: "networkidle" });
      await page.route("**/api/communications/**", (route) => {
        const path = new URL(route.request().url()).pathname;
        const json = (body) => route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
        if (path.endsWith("/draft")) {
          sent.push(route.request().postDataJSON());
          if (state === "conflict") return route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ code: "VERSION_CONFLICT" }) });
          return json({});
        }
        if (path.endsWith("/templates/publication")) return json({ open: true });
        if (path.endsWith("/history")) return json([
          { version: 2, status: "draft", subject: null, body: DRAFT_TEXT, createdAt: "2026-12-21T07:30:00.000Z" },
          { version: 1, status: "active", subject: null, body: ACTIVE_TEXT, createdAt: "2026-12-20T07:30:00.000Z" },
        ]);
        // As many texts of one channel as the stage holds.
        if (path.endsWith("/templates") && state === "list") return json(Array.from({ length: 28 }, (_, n) => (
          { ...CODE_TEXT, templateKey: `sample.text_${n}`, version: 1, status: "draft", body: DRAFT_TEXT, ownDraft: false })));
        // Another person published the draft, and later saved a new one.
        if (path.endsWith("/templates") && state === "conflict" && sent.length === 1) return json([{ ...CODE_TEXT, version: 2, status: "active", body: DRAFT_TEXT }]);
        if (path.endsWith("/templates") && state === "conflict" && sent.length > 1) return json([
          { ...CODE_TEXT, version: 3, status: "draft", body: DRAFT_TEXT, ownDraft: false },
          { ...CODE_TEXT, version: 2, status: "active", body: DRAFT_TEXT },
        ]);
        if (path.endsWith("/templates")) return json([
          { ...CODE_TEXT, version: 2 + sent.length, status: "draft", body: sent.at(-1)?.body ?? DRAFT_TEXT, ownDraft: false },
          { ...CODE_TEXT, version: 1, status: "active", body: ACTIVE_TEXT },
        ]);
        return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ code: "NOT_FOUND" }) });
      });
      await page.route("**/api/auth/me", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({
        username: "reviewer.synthetic", state: "active", setupComplete: true, isSuperAdmin: true,
        permissions: ["communications:view", "communications:templates_manage", "communications:templates_publish"] }) }));
      await page.goto(`${admin}/communications/message-templates`, { waitUntil: "networkidle" });
      if (state === "list") {
        await must(page.locator("summary"));
        const height = await page.evaluate(() => document.documentElement.scrollHeight);
        if (width === 1440 && height > 2000) throw new Error(`the list is ${height}px high (D-292)`);
        return;
      }
      await page.locator("summary", { hasText: state === "saved" ? "فعال" : "پیش‌نویس" }).click();
      if (state === "saved") {
        // A change begun in the active text is saved as a draft, and that draft is then the open one.
        await page.getByRole("button", { name: "ویرایش در پیش‌نویس" }).click();
        const words = `${ACTIVE_TEXT}\nنمونه`;
        await page.getByLabel("متن پیش‌نویس تازه").fill(words);
        await page.getByRole("button", { name: "ذخیره پیش‌نویس" }).click();
        await must(page.locator("details[open]").filter({ hasText: "نسخه ۳" }));
        if (JSON.stringify(sent) !== JSON.stringify([{ locale: "fa-IR", body: words, expectedVersion: 2 }])) throw new Error(`not one save as before: ${JSON.stringify(sent)}`);
        return;
      }
      if (state === "conflict") {
        // The typed words stay in sight in whichever version is left, first the active one, then a new draft.
        errorsExpected.add(page);
        await page.getByRole("button", { name: "ویرایش در پیش‌نویس" }).click();
        const field = page.getByLabel("متن پیش‌نویس تازه");
        await field.fill(`${DRAFT_TEXT}\nنمونه`);
        for (const [left, times] of [["فعال", 1], ["نسخه ۳", 2]]) {
          await page.getByRole("button", { name: "ذخیره پیش‌نویس" }).click();
          await must(page.locator("details[open]").filter({ hasText: left }).getByLabel("متن پیش‌نویس تازه"));
          await must(page.getByRole("alert").filter({ hasText: "متن شما مانده است" }));
          if (sent.length !== times || (await field.inputValue()) !== `${DRAFT_TEXT}\nنمونه`) throw new Error("typed words lost by a conflict");
          if ((await page.locator("details[open]").count()) !== 1) throw new Error("more than one text open");
        }
        return;
      }
      if (state === "publish") {
        await page.getByRole("button", { name: "انتشار", exact: true }).click();
        // The question shows the exact text that will be sent.
        await must(page.getByRole("alertdialog", { name: "انتشار" }).getByText("کد تأیید: {{code}}", { exact: false }));
      } else {
        await page.getByRole("button", { name: "تاریخچه" }).first().click();
        const versions = page.getByRole("list", { name: "تاریخچهٔ متن" });
        await must(versions);
        if ((await versions.getByRole("listitem").count()) !== 2) throw new Error("expected two versions");
      }
    });
  }
}

// The live pages of recipients, incidents and deliveries. Their service answers are SIMULATED.
for (const width of WIDTHS) {
  for (const [name, path, expected] of [
    ["admin-live-recipients", "recipients", "کشیک نمونه"],
    // A direct link opens its tab.
    ["admin-live-recipients-groups", "recipients?tab=groups", "گروه‌های گیرنده"],
    ["admin-live-recipients-routes", "recipients?tab=routes", "مسیر هشدارها"],
    ["admin-live-incidents", "incident-log", "رقابت‌ها"],
    ["admin-live-deliveries", "delivery-log", "کشیک نمونه"],
  ]) {
    await step(name, width, async (page) => {
      await page.goto(`${admin}/api/auth/review-enter`, { waitUntil: "networkidle" });
      await page.route("**/api/communications/service/**", (route) => {
        const at = new URL(route.request().url()).pathname;
        const json = (body) => route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
        if (at.endsWith("/contacts")) return json({
          contacts: [{ contactId: "c1", label: "کشیک نمونه", phone: "+98******0001", email: null, phoneVerified: true, emailVerified: false, active: true, version: 1 }],
          groups: [{ groupId: "g1", name: "عملیات", members: ["c1"], active: true }],
        });
        if (at.endsWith("/routes")) return json([{ eventType: "config.sync_blocked", groupId: "g1", channel: "sms" }]);
        if (at.endsWith("/incidents")) return json([{ incidentId: "i1", affectedService: "competition-service", startedAt: "2026-12-21T07:30:00.000Z", blockedAt: null, restricted: false, restrictedOperations: null, recoveredAt: null, reminderSentAt: null, undelivered: 1, pending: 0 }]);
        if (at.endsWith("/deliveries")) return json([{ notificationId: "d1", eventType: "config.sync_stale", channel: "sms", status: "failed", failureCode: "NO_RECIPIENT", attemptCount: 0, createdAt: "2026-12-21T07:30:00.000Z", recipientLabel: "کشیک نمونه", recipient: "+98******0001" }]);
        return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ code: "NOT_FOUND" }) });
      });
      await page.route("**/api/auth/me", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({
        username: "reviewer.synthetic", state: "active", setupComplete: true, isSuperAdmin: true,
        permissions: ["communications:view", "communications:recipients_manage", "communications:channels_manage", "communications:delivery_view"] }) }));
      await page.goto(`${admin}/communications/${path}`, { waitUntil: "networkidle" });
      if (name === "admin-live-recipients-routes") {
        const routes = page.getByRole("tabpanel", { name: expected });
        await must(routes);
        // The open tab stays after a refresh. Typed values stay while another tab is open, and their tab says so.
        await page.reload({ waitUntil: "networkidle" });
        await must(routes);
        await page.getByRole("tab", { name: "گیرندگان" }).click();
        await page.getByLabel("نام یا سمت").fill("گیرندهٔ نمونه");
        await page.getByRole("tab", { name: expected }).click();
        await must(page.getByRole("tab", { name: /گیرندگان.*تغییر ذخیره‌نشده/ }));
        if ((await page.getByLabel("نام یا سمت").inputValue()) !== "گیرندهٔ نمونه") throw new Error("typed values lost on a tab switch");
        return;
      }
      await must(page.getByRole("main").getByText(expected).first());
    });
  }
}

// What the recipients page says when a command or a read fails (SIMULATED service answers).
for (const scenario of ["refused", "unknown", "replayed", "lost-confirm", "failed-read", "empty"]) {
  await step(`admin-live-recipients-${scenario}`, 1440, async (page) => {
    if (scenario !== "empty") errorsExpected.add(page);
    await page.goto(`${admin}/api/auth/review-enter`, { waitUntil: "networkidle" });
    let verified = false;
    await page.route("**/api/communications/service/**", (route) => {
      const at = new URL(route.request().url()).pathname;
      const answer = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
      if (route.request().method() === "GET") {
        if (scenario === "failed-read") return answer({}, 500);
        if (at.endsWith("/routes")) return answer([]);
        if (scenario === "empty") return answer({ contacts: [], groups: [] });
        return answer({
          contacts: [{ contactId: "c1", label: "کشیک نمونه", phone: null, email: "o***@example.test", phoneVerified: false, emailVerified: verified, active: true, version: 1 }],
          groups: [],
        });
      }
      if (at.endsWith("/verification/v1")) {
        verified = true;
        return route.abort();
      }
      if (at.endsWith("/verification")) {
        return scenario === "refused" ? answer({ code: "VERIFICATION_DISABLED" }, 503) : answer({ verificationId: "v1", outcome: "accepted" });
      }
      return scenario === "replayed" ? answer({ code: "OPERATOR_TOKEN_REPLAYED" }, 409) : answer({ code: "COMMAND_OUTCOME_UNKNOWN" }, 504);
    });
    await page.route("**/api/auth/me", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({
      username: "reviewer.synthetic", state: "active", setupComplete: true, isSuperAdmin: true,
      permissions: ["communications:view", "communications:recipients_manage", "communications:channels_manage"] }) }));
    await page.goto(`${admin}/communications/recipients`, { waitUntil: "networkidle" });
    if (scenario === "failed-read") return must(page.getByText("سرویس ارتباطات پاسخ نداد", { exact: false }));
    if (scenario === "empty") return must(page.getByText("هنوز گیرنده‌ای ثبت نشده", { exact: false }));
    if (scenario === "unknown" || scenario === "replayed") {
      await page.getByRole("tab", { name: "گروه‌ها" }).click();
      await page.getByLabel("نام گروه تازه").fill("گروه نمونه");
      await page.getByRole("button", { name: "ساخت گروه" }).click();
      return must(page.getByText("نتیجهٔ ثبت مشخص نیست", { exact: false }));
    }
    await page.getByRole("button", { name: "ارسال کد به ایمیل" }).click();
    if (scenario === "refused") return must(page.getByText("ارسال کد تأیید هنوز فعال نشده است", { exact: false }));
    await page.getByLabel("کد تأیید").fill("123456");
    await page.getByRole("button", { name: "تأیید", exact: true }).click();
    await page.getByText("تأیید نشانی گیرنده").waitFor({ state: "detached" });
  });
}

// A refused balance question names the provider's reason (SIMULATED service answers).
for (const [code, expected] of [["MAGFA_22", "کد 22"], ["SMS_PROVIDER_NOT_CONFIGURED", "اعتبارنامهٔ سرویس‌دهنده تحویل سامانه نشده است"]]) {
  await step(`admin-live-balance-${code.toLowerCase()}`, 1440, async (page) => {
    errorsExpected.add(page);
    await page.goto(`${admin}/api/auth/review-enter`, { waitUntil: "networkidle" });
    await page.route("**/api/communications/service/**", (route) => {
      const at = new URL(route.request().url()).pathname;
      const answer = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
      if (at.endsWith("/balance")) return answer({ code }, 503);
      if (at.endsWith("/sms-tests")) return answer({ tests: [] });
      return answer({ providers: [{ key: "magfa", enabled: false, isDefault: true, sender: "3000", version: 1, available: true, credentialsDelivered: true, sendingSwitch: false }] });
    });
    await page.route("**/api/auth/me", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({
      username: "reviewer.synthetic", state: "active", setupComplete: true, isSuperAdmin: true,
      permissions: ["communications:view", "communications:channels_manage"] }) }));
    await page.goto(`${admin}/communications/sms-providers`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "استعلام موجودی" }).click();
    await must(page.getByText(expected, { exact: false }));
  });
}

// Default deny: without the key the section shows only the missing permission.
await step("admin-denied", 1440, async (page) => {
  await page.goto(`${admin}/api/auth/review-enter`, { waitUntil: "networkidle" });
  await page.goto(`${admin}/communications/delivery`, { waitUntil: "networkidle" });
  await page.locator("[data-review-keys] summary").click();
  await page.locator("[data-review-keys] label").filter({ hasText: "communications:delivery_view" }).locator("input").uncheck();
  await must(page.getByText("مجوز صریح"));
  if (await page.locator("table").count()) throw new Error("data shown without the key");
});

await browser.close();
writeFileSync(`${out}/results.json`, JSON.stringify({ classification: "SIMULATED (synthetic data, preview build)", commit: process.env.GITHUB_SHA_TESTED || null, results }, null, 2));
const failed = results.filter((r) => !r.ok);
for (const f of failed) console.log(`FAIL ${f.name} @${f.width}: ${f.failure}`);
console.log(`${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
