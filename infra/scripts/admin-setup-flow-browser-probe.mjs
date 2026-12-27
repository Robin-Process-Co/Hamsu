/**
 * Headless browser probe for Admin setup login (D-130/D-131).
 * Reads temporary password only from the operator recovery file.
 * Prints safe metadata only — never passwords, cookies, TOTP secrets, or codes.
 */
import { readFileSync, readdirSync } from "fs";
import { join } from "path";
import { chromium } from "playwright";

const origin = process.env.ADMIN_PANEL_ORIGIN;
if (!origin) throw new Error("ADMIN_PANEL_ORIGIN is not set");
const recoveryDir = process.env.ADMIN_RECOVERY_OUT_DIR || "/opt/hamsu/var/admin-recovery";

function loadTempPassword() {
  const files = readdirSync(recoveryDir)
    .filter((f) => f.startsWith("super-admin-temp-") && f.endsWith(".cred"))
    .sort();
  if (!files.length) throw new Error("NO_RECOVERY_CRED_FILE");
  const raw = readFileSync(join(recoveryDir, files[files.length - 1]), "utf8");
  const user = (raw.match(/^username=(.*)$/m) || [])[1]?.trim();
  const pass = (raw.match(/^temporary_password=(.*)$/m) || [])[1]?.trim();
  if (!user || !pass) throw new Error("RECOVERY_CRED_MALFORMED");
  return { username: user, password: pass };
}

function summarizeSetCookie(headers) {
  const list = [];
  for (const [k, v] of headers) {
    if (k.toLowerCase() !== "set-cookie") continue;
    const name = v.split("=")[0];
    list.push({
      name,
      secure: /;\s*Secure/i.test(v),
      httpOnly: /;\s*HttpOnly/i.test(v),
      sameSite: (/;\s*SameSite=([^;]+)/i.exec(v) || [])[1] || null,
      path: (/;\s*Path=([^;]+)/i.exec(v) || [])[1] || null,
      maxAge: (/;\s*Max-Age=([^;]+)/i.exec(v) || [])[1] || null,
      hasDomain: /;\s*Domain=/i.test(v),
    });
  }
  return list;
}

async function main() {
  const { username, password } = loadTempPassword();
  const browser = await chromium.launch({
    headless: true,
    args: ["--ignore-certificate-errors"],
  });
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    // Do not record video/HAR with secrets.
    recordHar: undefined,
  });
  const page = await context.newPage();
  const net = [];

  page.on("response", async (res) => {
    try {
      const url = res.url();
      if (!url.includes("/api/auth/") && !url.includes("/login") && !url.includes("/setup/")) {
        return;
      }
      const req = res.request();
      const setCookies = summarizeSetCookie(res.headersArray().map((h) => [h.name, h.value]));
      let bodyMeta = {};
      if (url.includes("/api/auth/")) {
        const ct = res.headers()["content-type"] || "";
        if (ct.includes("json")) {
          const j = await res.json().catch(() => ({}));
          bodyMeta = {
            ok: j.ok,
            code: j.code,
            require_totp: j.require_totp,
            setup_required: j.setup_required,
            state: j.state,
            step: j.step,
            challenge_source: j.challenge_source,
            has_challenge_id: Boolean(j.challenge_id),
            has_username: Boolean(j.username),
          };
        }
      }
      net.push({
        method: req.method(),
        path: new URL(url).pathname,
        status: res.status(),
        setCookies,
        bodyMeta,
      });
    } catch {
      /* ignore */
    }
  });

  const consoleErrors = [];
  page.on("pageerror", (e) => consoleErrors.push(String(e.message || e)));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });

  console.log(`probe_origin=${origin}`);
  console.log(`probe_username_present=${Boolean(username)}`);

  await page.goto(`${origin}/login`, { waitUntil: "networkidle" });
  console.log(`login_page_url=${page.url()}`);
  console.log(`login_title=${await page.title()}`);

  await page.getByLabel("نام کاربری").fill(username);
  await page.getByLabel("کلمه عبور").fill(password);
  await page.getByRole("button", { name: "ادامه" }).click();

  // Wait for either navigation or an error banner / URL change.
  await page.waitForTimeout(4000);
  const afterUrl = page.url();
  const banner = await page.locator("text=/نشست|خطا|راه‌اندازی|رمز/").first().textContent().catch(() => null);
  const cookies = await context.cookies();
  const cookieNames = cookies.map((c) => ({
    name: c.name,
    secure: c.secure,
    httpOnly: c.httpOnly,
    sameSite: c.sameSite,
    path: c.path,
    // never value
  }));

  console.log(`after_login_url=${afterUrl}`);
  console.log(`after_login_banner=${banner ? "present" : "none"}`);
  if (banner && !/hamsuadmin|password|secret|otp/i.test(banner)) {
    console.log(`after_login_banner_text=${banner.slice(0, 120)}`);
  }
  console.log(`cookie_jar=${JSON.stringify(cookieNames)}`);
  console.log(`network=${JSON.stringify(net)}`);
  console.log(`page_errors=${JSON.stringify(consoleErrors.slice(0, 10))}`);

  // Classify stop point
  let stop = "unknown";
  if (afterUrl.includes("/setup/password")) stop = "reached_setup_password";
  else if (afterUrl.includes("/setup/totp")) stop = "reached_setup_totp";
  else if (afterUrl.includes("/login/totp")) stop = "wrong_path_login_totp";
  else if (afterUrl.includes("/login")) stop = "stayed_or_returned_login";
  else if (afterUrl.replace(/\/$/, "") === origin.replace(/\/$/, "") || afterUrl.endsWith("/"))
    stop = "reached_dashboard";
  console.log(`stop_point=${stop}`);

  await browser.close();
}

main().catch((e) => {
  console.error(`probe_failed=${String(e && e.message ? e.message : e)}`);
  process.exit(1);
});
