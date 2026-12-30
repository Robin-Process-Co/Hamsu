#!/usr/bin/env node
/**
 * TASK 13E field-direction regressions (Docs/design-system.md §11.3 and §11.4,
 * Docs/admin-design-system.md §1.8). Drives real editing in Chromium against production builds:
 * computed direction and alignment on the editable control, the first character's visual position,
 * caret placement, middle insertion, selection replacement, Backspace/Delete, Home/End, paste,
 * Persian/Arabic-Indic digit normalization, password reveal and long-value scrolling.
 *
 * Usage: MAIN_URL=http://127.0.0.1:3000 ADMIN_URL=http://127.0.0.1:3100 node ltr-field-regression.e2e.mjs
 * Resolves `playwright` from frontend/node_modules (pinned devDependency). Uses only synthetic values;
 * no screenshots or traces are written. Keycloak pages are covered by the isolated VPS acceptance.
 */
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import zlib from "node:zlib";
import { readFileSync } from "node:fs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(path.join(root, "frontend/package.json"));
const { chromium } = require("playwright");

const MAIN = (process.env.MAIN_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
const ADMIN = (process.env.ADMIN_URL || "").replace(/\/$/, "");

const faAuth = JSON.parse(readFileSync(path.join(root, "frontend/public/locales/fa/auth.json"), "utf8"));
const CATEGORY_INDIVIDUAL = faAuth.categoryIndividual;
const IRANIAN_INDIVIDUAL = faAuth.iranianIndividual;

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
}

/** Minimal PNG decoder (8-bit RGB/RGBA, non-interlaced), enough for Playwright element screenshots. */
function decodePng(buf) {
  let pos = 8;
  let width = 0;
  let height = 0;
  let colorType = 6;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("ascii", pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
    } else if (type === "IDAT") idat.push(data);
    pos += 12 + len;
  }
  const bpp = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const out = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[y * stride + x - bpp] : 0;
      const b = y > 0 ? out[(y - 1) * stride + x] : 0;
      const c = x >= bpp && y > 0 ? out[(y - 1) * stride + x - bpp] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[y * stride + x] = v & 0xff;
    }
  }
  return { width, height, bpp, data: out };
}

/** Horizontal extent of dark "ink" in the vertical middle band of the control, ignoring borders. */
async function inkExtent(locator) {
  const img = decodePng(await locator.screenshot({ animations: "disabled", caret: "hide" }));
  let min = Infinity;
  let max = -1;
  const y0 = Math.floor(img.height * 0.3);
  const y1 = Math.ceil(img.height * 0.7);
  for (let y = y0; y < y1; y++) {
    for (let x = 4; x < img.width - 4; x++) {
      const i = (y * img.width + x) * img.bpp;
      const lum = 0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2];
      if (lum < 140) {
        if (x < min) min = x;
        if (x > max) max = x;
      }
    }
  }
  return { min, max, width: img.width };
}

async function directionOf(locator) {
  return locator.evaluate((el) => {
    const cs = getComputedStyle(el);
    const label = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null;
    return {
      dirAttr: el.getAttribute("dir"),
      direction: cs.direction,
      textAlign: cs.textAlign,
      pageDir: document.documentElement.dir || getComputedStyle(document.documentElement).direction,
      labelDirection: label ? getComputedStyle(label).direction : null,
    };
  });
}

/** Asserts that a control is LTR, starts at the left edge and edits like an ordinary LTR field. */
async function assertLtrField(page, selector, label, opts) {
  const el = page.locator(selector).first();
  await el.waitFor({ state: "visible", timeout: 20000 });
  const d = await directionOf(el);
  check(`${label}: dir=ltr on the control`, d.dirAttr === "ltr" && d.direction === "ltr", d);
  const centered = opts.align === "center";
  check(`${label}: ${centered ? "centered code digits" : "physical left alignment"}`, centered ? d.textAlign === "center" : d.textAlign === "left", d);
  if (opts.rtlPage) check(`${label}: page and label stay RTL`, d.pageDir === "rtl" && (d.labelDirection === null || d.labelDirection === "rtl"), d);

  // First character, typed from empty: caret and visual position.
  await el.click();
  await el.fill("");
  await page.keyboard.type(opts.first);
  // Typing continues after the first character (caret stays at the end, not before it).
  await page.keyboard.type(opts.first);
  const two = await el.inputValue();
  check(`${label}: caret after the first character`, two === opts.firstExpected + opts.firstExpected, { len: two.length });
  await el.fill("");
  await page.keyboard.type(opts.first);
  if (!centered) {
    const ink = await inkExtent(el);
    check(`${label}: first character renders at the left edge`, ink.min < ink.width / 3, ink);
  }

  // Full value through the keyboard, then normalization.
  await el.fill("");
  await page.keyboard.type(opts.typed);
  check(`${label}: typed value`, (await el.inputValue()) === opts.expected, { value: (await el.inputValue()).length });

  // Home/End, middle insertion, Backspace/Delete, select-all replacement.
  if (opts.edit !== false) {
    // Keyboard-only editing works for every input type (email inputs expose no selection API).
    await page.keyboard.press("Home");
    await page.keyboard.type(opts.insert);
    const atHome = await el.inputValue();
    await page.keyboard.press("End");
    await page.keyboard.type(opts.insert);
    const atEnd = await el.inputValue();
    check(`${label}: Home/End insert at the logical start/end`, atHome === opts.insertExpected + opts.expected && atEnd === opts.insertExpected + opts.expected + opts.insertExpected, { home: atHome.length, end: atEnd.length });
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Home");
    await page.keyboard.press("Delete");
    check(`${label}: Backspace and Delete`, (await el.inputValue()) === opts.expected, { len: (await el.inputValue()).length });
    await page.keyboard.press("Home");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.type(opts.insert);
    const mid = await el.inputValue();
    check(`${label}: middle insertion keeps order`, mid === opts.expected.slice(0, 2) + opts.insertExpected + opts.expected.slice(2), { len: mid.length });
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type(opts.first);
    check(`${label}: selection replacement`, (await el.inputValue()) === opts.firstExpected, {});
  }

  // Paste.
  if (opts.paste) {
    await el.fill("");
    await page.evaluate((text) => navigator.clipboard.writeText(text), opts.paste);
    await page.keyboard.press("ControlOrMeta+V");
    check(`${label}: paste`, (await el.inputValue()) === opts.pasteExpected, { len: (await el.inputValue()).length });
  }

  // Long values scroll from the start.
  if (opts.long) {
    await el.fill("");
    await page.keyboard.type(opts.long);
    await page.keyboard.press("Home");
    const atHome = await el.evaluate((n) => n.scrollLeft);
    await page.keyboard.press("End");
    const atEnd = await el.evaluate((n) => ({ left: n.scrollLeft, over: n.scrollWidth > n.clientWidth }));
    check(`${label}: long value scrolls left-to-right`, atHome === 0 && (!atEnd.over || atEnd.left > 0), { atHome, atEnd });
  }
}

async function main() {
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "fa-IR" });
    await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: MAIN });
    const page = await ctx.newPage();

    // Registration opens only with published legal texts; these are samples.
    await page.route("**/api/v1/auth/legal-text*", (r) => r.fulfill({ json: { kind: "terms", version: { version: "1", validFrom: "2026-12-21", sections: { fa: [], en: [] } } } }));
    // Main registration (Persian, mobile width): Iranian individual identifiers and email.
    await page.goto(`${MAIN}/auth/register`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: CATEGORY_INDIVIDUAL, exact: true }).click();
    await page.getByRole("button", { name: IRANIAN_INDIVIDUAL, exact: true }).click();
    await assertLtrField(page, "#reg-email", "main fa email", {
      rtlPage: true, first: "u", firstExpected: "u", typed: "user@example.com", expected: "user@example.com",
      insert: "x", insertExpected: "x", paste: "user@example.com", pasteExpected: "user@example.com",
      long: "a.very.long.synthetic.address.for.scrolling.checks@subdomain.example.com",
    });
    await assertLtrField(page, "#reg-mobile", "main fa mobile (Persian digits)", {
      rtlPage: true, first: "۰", firstExpected: "0", typed: "۰۹۱۲۳۴۵۶۷۸۹", expected: "09123456789",
      insert: "۵", insertExpected: "5", paste: "٠٩١٢٣٤٥٦٧٨٩", pasteExpected: "09123456789",
    });
    await assertLtrField(page, "#reg-national-id", "main fa national ID (Arabic-Indic digits)", {
      rtlPage: true, first: "٠", firstExpected: "0", typed: "٠٠١٢٣٤٥٦٧٨", expected: "0012345678",
      insert: "9", insertExpected: "9", paste: "0012345678", pasteExpected: "0012345678",
    });
    const plus = page.locator("#reg-mobile");
    await plus.fill("");
    await page.keyboard.type("+989123456789");
    check("main fa mobile: international + prefix kept", (await plus.inputValue()) === "+989123456789", {});

    // Recovery forms.
    await page.goto(`${MAIN}/auth/recover/password`, { waitUntil: "networkidle" });
    await assertLtrField(page, "input[type=email]", "main fa recovery email", {
      rtlPage: true, first: "u", firstExpected: "u", typed: "user@example.com", expected: "user@example.com",
      insert: "x", insertExpected: "x",
    });
    await page.goto(`${MAIN}/auth/recover/username`, { waitUntil: "networkidle" });
    await assertLtrField(page, "#recover-username-mobile", "main fa recovery mobile (Persian digits)", {
      rtlPage: true, first: "۰", firstExpected: "0", typed: "۰۹۱۲۳۴۵۶۷۸۹", expected: "09123456789",
      insert: "۱", insertExpected: "1",
    });

    // Password with reveal (synthetic fragment token; nothing is submitted).
    await page.goto(`${MAIN}/auth/recover/password/complete#token=synthetic-not-a-real-token`, { waitUntil: "networkidle" });
    const pw = page.locator("input[autocomplete=new-password]").first();
    await assertLtrField(page, "input[autocomplete=new-password]", "main fa new password", {
      rtlPage: true, first: "P", firstExpected: "P", typed: "Synthetic-Pass 1", expected: "Synthetic-Pass 1",
      insert: "x", insertExpected: "x",
    });
    await pw.fill("Synthetic-Pass 1");
    const toggle = page.locator("button[aria-pressed]").first();
    await toggle.click();
    const revealed = await directionOf(pw);
    check("main fa password: reveal keeps value, LTR and left alignment", (await pw.getAttribute("type")) === "text" && (await pw.inputValue()) === "Synthetic-Pass 1" && revealed.direction === "ltr" && revealed.textAlign === "left", revealed);
    const box = await pw.boundingBox();
    const tbox = await toggle.boundingBox();
    check("main fa password: reveal control does not overlap the value", box && tbox && (tbox.x >= box.x + box.width - 1 || tbox.x + tbox.width <= box.x + 1), { box, tbox });

    // English locale keeps the same direction for values.
    await page.goto(`${MAIN}/en/auth/recover/password`, { waitUntil: "networkidle" });
    await assertLtrField(page, "input[type=email]", "main en recovery email", {
      first: "u", firstExpected: "u", typed: "user@example.com", expected: "user@example.com", insert: "x", insertExpected: "x",
    });
    await ctx.close();

    if (ADMIN) {
      const actx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "fa-IR" });
      await actx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: ADMIN });
      const ap = await actx.newPage();
      await ap.goto(`${ADMIN}/login`, { waitUntil: "networkidle" });
      const inputs = ap.locator("form input");
      const ids = await inputs.evaluateAll((els) => els.map((e) => ({ id: e.id, type: e.type, ac: e.autocomplete })));
      const user = ids.find((i) => i.ac === "username") || ids.find((i) => i.type === "text");
      const pass = ids.find((i) => i.type === "password");
      const totp = ids.find((i) => i.ac === "one-time-code");
      if (user) await assertLtrField(ap, `[id="${user.id}"]`, "admin login username", {
        rtlPage: true, first: "s", firstExpected: "s", typed: "synthetic_operator", expected: "synthetic_operator", insert: "x", insertExpected: "x",
      });
      else check("admin login username present", false, ids);
      if (pass) await assertLtrField(ap, `[id="${pass.id}"]`, "admin login password", {
        rtlPage: true, first: "P", firstExpected: "P", typed: "Synthetic-Pass 1", expected: "Synthetic-Pass 1", insert: "x", insertExpected: "x",
      });
      else check("admin login password present", false, ids);
      if (totp && (await ap.locator(`[id="${totp.id}"]`).isVisible())) await assertLtrField(ap, `[id="${totp.id}"]`, "admin login TOTP (Persian digits)", {
        rtlPage: true, first: "۱", firstExpected: "1", typed: "۱۲۳۴۵۶", expected: "123456", insert: "۹", insertExpected: "9", edit: false,
        align: (await ap.locator(`[id="${totp.id}"]`).evaluate((n) => getComputedStyle(n).textAlign)) === "center" ? "center" : "left",
      });
      await actx.close();
    }
  } finally {
    await browser.close();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`ltr-field-regression: ${results.length - failed.length}/${results.length} passed`);
  console.log("Not covered here (no device or provider in CI): mobile soft keyboards, password managers, browser autofill; Keycloak pages run in the isolated VPS acceptance.");
  if (failed.length) process.exit(1);
}

main().catch((err) => {
  console.error("ltr-field-regression: error", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
