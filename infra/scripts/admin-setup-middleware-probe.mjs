/**
 * After password login, probe hard navigations with the session cookie.
 * Safe metadata only.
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
  const raw = readFileSync(join(recoveryDir, files[files.length - 1]), "utf8");
  return {
    username: (raw.match(/^username=(.*)$/m) || [])[1].trim(),
    password: (raw.match(/^temporary_password=(.*)$/m) || [])[1].trim(),
  };
}

async function main() {
  const { username, password } = loadTempPassword();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();

  const apiLog = [];
  page.on("response", async (res) => {
    const u = res.url();
    if (!u.includes("/api/auth/")) return;
    let meta = { status: res.status(), path: new URL(u).pathname };
    try {
      const j = await res.json();
      meta = {
        ...meta,
        state: j.state,
        code: j.code,
        setup_required: j.setup_required,
        require_totp: j.require_totp,
        setupComplete: j.setupComplete,
        has_username: Boolean(j.username),
      };
    } catch {
      /* ignore */
    }
    apiLog.push(meta);
  });

  await page.goto(`${origin}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("نام کاربری").fill(username);
  await page.getByLabel("کلمه عبور").fill(password);

  const [loginRes] = await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/auth/login") && r.request().method() === "POST"),
    page.getByRole("button", { name: "ادامه" }).click(),
  ]);
  let loginBody = {};
  try {
    loginBody = await loginRes.json();
  } catch {
    /* ignore */
  }
  console.log(
    `login_status=${loginRes.status()} require_totp=${loginBody.require_totp} setup_required=${loginBody.setup_required} state=${loginBody.state} step=${loginBody.step}`,
  );

  await page.waitForTimeout(2500);
  console.log(`spa_url_after_click=${page.url()}`);

  // Client me check
  const meClient = await page.evaluate(async () => {
    const res = await fetch("/api/auth/me", { credentials: "same-origin" });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, state: body.state, username: Boolean(body.username) };
  });
  console.log(`client_me=${JSON.stringify(meClient)}`);

  // Hard navigation probes
  for (const path of ["/setup/password", "/setup/totp", "/", "/login"]) {
    const resp = await page.goto(`${origin}${path}`, {
      waitUntil: "domcontentloaded",
      timeout: 20000,
    });
    console.log(
      `hard_nav path=${path} final=${page.url()} http=${resp ? resp.status() : "n/a"}`,
    );
  }

  console.log(`api_log=${JSON.stringify(apiLog)}`);
  await browser.close();
}

main().catch((e) => {
  console.error(`probe_failed=${String(e && e.message ? e.message : e)}`);
  process.exit(1);
});
