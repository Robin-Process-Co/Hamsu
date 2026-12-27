/**
 * Full Admin setup + re-login browser E2E on the deployed origin.
 * Secrets stay in process memory only (recovery file password, generated password, TOTP).
 * Prints pass/fail metadata — never passwords, secrets, codes, cookies, or QR data.
 */
import { readFileSync, readdirSync } from "fs";
import { join } from "path";
import { createHmac, randomBytes } from "crypto";
import { chromium } from "playwright";

const origin = process.env.ADMIN_PANEL_ORIGIN;
if (!origin) throw new Error("ADMIN_PANEL_ORIGIN is not set");
const recoveryDir = process.env.ADMIN_RECOVERY_OUT_DIR || "/opt/hamsu/var/admin-recovery";
const results = [];

function record(step, ok, detail = "") {
  results.push({ step, ok, detail });
  console.log(`step=${step} ok=${ok ? 1 : 0}${detail ? ` detail=${detail}` : ""}`);
}

function loadTempPassword() {
  const files = readdirSync(recoveryDir)
    .filter((f) => f.startsWith("super-admin-temp-") && f.endsWith(".cred"))
    .sort();
  if (!files.length) throw new Error("NO_RECOVERY_CRED_FILE");
  const raw = readFileSync(join(recoveryDir, files[files.length - 1]), "utf8");
  const username = (raw.match(/^username=(.*)$/m) || [])[1]?.trim();
  const password = (raw.match(/^temporary_password=(.*)$/m) || [])[1]?.trim();
  if (!username || !password) throw new Error("RECOVERY_CRED_MALFORMED");
  return { username, password };
}

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32ToBuffer(secret) {
  const cleaned = secret.replace(/=+$/, "").toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = "";
  for (const c of cleaned) {
    const val = BASE32.indexOf(c);
    if (val < 0) continue;
    bits += val.toString(2).padStart(5, "0");
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}
function totpNow(secret, stepSeconds = 30, digits = 6) {
  const counter = Math.floor(Date.now() / 1000 / stepSeconds);
  const key = base32ToBuffer(secret);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac("sha1", key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 10 ** digits).padStart(digits, "0");
}

function randomPassword() {
  return `Aa1!${randomBytes(18).toString("base64url")}`;
}

async function main() {
  const { username, password: tempPassword } = loadTempPassword();
  const newPassword = randomPassword();
  let totpSecret = null;

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    // Explicitly no video/HAR capture of secret pages.
  });
  const page = await context.newPage();

  console.log(`e2e_origin=${origin}`);
  console.log(`deployed_probe_start=1`);

  // 1) Wrong password
  await page.goto(`${origin}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("نام کاربری").fill(username);
  await page.getByLabel("کلمه عبور").fill("definitely-wrong-password-xx");
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/auth/login") && r.request().method() === "POST"),
    page.getByRole("button", { name: "ادامه" }).click(),
  ]);
  await page.waitForTimeout(800);
  await page.waitForTimeout(500);
  const wrongText = await page.locator("body").innerText();
  const wrongBanner =
    /نادرست|انجام نشد|اطلاعات را بررسی کنید/.test(wrongText) &&
    !page.url().includes("/setup/");
  const stillLogin = page.url().includes("/login");
  const meAfterWrong = await page.evaluate(async () => {
    const res = await fetch("/api/auth/me", { credentials: "same-origin" });
    return res.status;
  });
  record(
    "wrong_password_visible_error",
    wrongBanner && stillLogin && meAfterWrong === 401,
    `banner=${wrongBanner} url_login=${stillLogin} me=${meAfterWrong}`,
  );

  // 2) Temp password → setup password
  await page.goto(`${origin}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("نام کاربری").fill(username);
  await page.getByLabel("کلمه عبور").fill(tempPassword);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/auth/login") && r.request().method() === "POST"),
    page.getByRole("button", { name: "ادامه" }).click(),
  ]);
  await page.waitForURL(/\/setup\/password/, { timeout: 15000 });
  record("temp_password_opens_setup_password", page.url().includes("/setup/password"), page.url());

  // 9 early) Direct dashboard while setup incomplete must redirect
  await page.goto(`${origin}/`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1000);
  record(
    "dashboard_blocked_during_setup",
    page.url().includes("/setup/"),
    page.url(),
  );
  await page.goto(`${origin}/setup/password`, { waitUntil: "domcontentloaded" });

  // 3) Change password → setup totp (capture secret from API, never log it)
  const startWait = page.waitForResponse(
    (r) => r.url().includes("/api/auth/setup/totp/start") && r.request().method() === "POST",
  );
  await page.getByLabel("کلمه عبور فعلی", { exact: true }).fill(tempPassword);
  await page.getByLabel("کلمه عبور جدید", { exact: true }).fill(newPassword);
  await page.getByLabel("تکرار کلمه عبور جدید", { exact: true }).fill(newPassword);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/auth/setup/password") && r.request().method() === "POST"),
    page.getByRole("button", { name: "ادامه" }).click(),
  ]);
  await page.waitForURL(/\/setup\/totp/, { timeout: 15000 });
  const startRes = await startWait;
  const startJson = await startRes.json();
  totpSecret = startJson.secret || null;
  record(
    "password_change_opens_totp_setup",
    page.url().includes("/setup/totp") && Boolean(totpSecret) && Boolean(startJson.otpauthUrl),
    `has_secret=${Boolean(totpSecret)} has_otpauth=${Boolean(startJson.otpauthUrl)}`,
  );

  // 4) Invalid TOTP
  const invalidVerify = page.waitForResponse(
    (r) => r.url().includes("/api/auth/setup/totp/verify") && r.request().method() === "POST",
  );
  await page.getByLabel("کد تایید دو مرحله‌ای").fill("000000");
  await page.getByRole("button", { name: /تأیید و تکمیل راه‌اندازی/ }).click();
  const invalidRes = await invalidVerify;
  let invalidBody = {};
  try {
    invalidBody = await invalidRes.json();
  } catch {
    /* ignore */
  }
  await page.waitForTimeout(500);
  const bodyText = await page.locator("body").innerText();
  const invalidVisible =
    /نامعتبر|کامل نشد|نادرست|پذیرفته نشد/.test(bodyText) ||
    (typeof invalidBody.message === "string" && invalidBody.message.length > 0);
  const stillSetupTotp = page.url().includes("/setup/totp");
  const meStillSetup = await page.evaluate(async () => {
    const res = await fetch("/api/auth/me", { credentials: "same-origin" });
    const body = await res.json().catch(() => ({}));
    return body.state;
  });
  record(
    "invalid_totp_message",
    invalidRes.status() >= 400 &&
      invalidVisible &&
      stillSetupTotp &&
      meStillSetup === "setup_totp",
    `http=${invalidRes.status()} state=${meStillSetup} ui=${invalidVisible}`,
  );

  // 5) Valid TOTP
  if (!totpSecret) throw new Error("MISSING_TOTP_SECRET");
  const code = totpNow(totpSecret);
  await page.getByLabel("کد تایید دو مرحله‌ای").fill(code);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/auth/setup/totp/verify") && r.request().method() === "POST"),
    page.getByRole("button", { name: /تأیید و تکمیل راه‌اندازی/ }).click(),
  ]);
  await page.waitForURL((url) => !url.pathname.includes("/setup/"), { timeout: 20000 });
  const meActive = await page.evaluate(async () => {
    const res = await fetch("/api/auth/me", { credentials: "same-origin" });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, state: body.state };
  });
  record(
    "valid_totp_completes_setup",
    meActive.status === 200 && meActive.state === "active",
    `url=${page.url()} state=${meActive.state}`,
  );

  // 6) Reload keeps session
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1000);
  const meReload = await page.evaluate(async () => {
    const res = await fetch("/api/auth/me", { credentials: "same-origin" });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, state: body.state };
  });
  record(
    "reload_keeps_session",
    meReload.status === 200 && meReload.state === "active" && !page.url().includes("/login"),
    page.url(),
  );

  // 7) Logout
  const logoutBtn = page.getByRole("button", { name: /خروج/ });
  if (await logoutBtn.count()) {
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/auth/logout")),
      logoutBtn.click(),
    ]);
  } else {
    await page.evaluate(async () => {
      await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
    });
    await page.goto(`${origin}/login`, { waitUntil: "domcontentloaded" });
  }
  await page.waitForTimeout(1000);
  const meAfterLogout = await page.evaluate(async () => {
    const res = await fetch("/api/auth/me", { credentials: "same-origin" });
    return res.status;
  });
  record("logout_ends_session", meAfterLogout === 401, `me=${meAfterLogout}`);

  // 8) Re-login with new password + TOTP
  await page.goto(`${origin}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("نام کاربری").fill(username);
  await page.getByLabel("کلمه عبور").fill(newPassword);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/auth/login") && r.request().method() === "POST"),
    page.getByRole("button", { name: "ادامه" }).click(),
  ]);
  await page.waitForURL(/\/login\/totp|totp/, { timeout: 15000 }).catch(() => null);
  // TOTP step may be same /login with step UI
  const onTotp =
    page.url().includes("/login/totp") ||
    (await page.getByLabel("کد تایید دو مرحله‌ای").count()) > 0;
  record("relogin_password_opens_totp", onTotp, page.url());

  const reCode = totpNow(totpSecret);
  await page.getByLabel("کد تایید دو مرحله‌ای").fill(reCode);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/auth/login") && r.request().method() === "POST"),
    page.getByRole("button", { name: /تأیید و ورود|ادامه/ }).click(),
  ]);
  await page.waitForTimeout(2000);
  const meRelogin = await page.evaluate(async () => {
    const res = await fetch("/api/auth/me", { credentials: "same-origin" });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, state: body.state };
  });
  record(
    "relogin_totp_opens_dashboard",
    meRelogin.status === 200 &&
      meRelogin.state === "active" &&
      !page.url().includes("/login"),
    `url=${page.url()} state=${meRelogin.state}`,
  );

  // Wipe secrets from memory variables (best-effort).
  totpSecret = null;

  await browser.close();

  const failed = results.filter((r) => !r.ok);
  console.log(`RESULT=${failed.length ? "FAIL" : "PASS"} failed=${failed.length} total=${results.length}`);
  if (failed.length) process.exit(1);
}

main().catch((e) => {
  console.error(`e2e_failed=${String(e && e.message ? e.message : e)}`);
  process.exit(1);
});
