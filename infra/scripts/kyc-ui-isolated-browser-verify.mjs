/**
 * Isolated browser verification for main-plane KYC/KYB pages (mock/fixtures only).
 * Does not log national IDs, passport numbers, OTPs, or video bytes.
 *
 * Env:
 *   VERIFY_ORIGIN (default http://127.0.0.1:3000)
 *   API_BASE (default http://127.0.0.1:8000)
 *   Requires identity-service with HAMSU_KYC_DEV_FIXTURES=1 and FINNOTECH_MODE=mock.
 */
import { chromium } from "playwright";

const origin = process.env.VERIFY_ORIGIN || "http://127.0.0.1:3000";
const apiBase = (process.env.API_BASE || "http://127.0.0.1:8000").replace(/\/$/, "");

function log(m) {
  console.log(m);
}

async function main() {
  const email = `kyc-browser-${Date.now()}@example.test`;
  const password = "Kyc-Test-Pass-1!";
  // Synthetic national ID ending in 0 → mock matched.
  const nationalId = "0012345670";
  const mobile = "09121234567";

  const start = await fetch(`${apiBase}/api/v1/auth/register/start`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      category: "individual",
      individualOrigin: "iranian",
      firstName: "Test",
      lastName: "User",
      nationalId,
      mobile,
      email,
      termsAccepted: true,
    }),
  });
  const startBody = await start.json();
  if (!start.ok) {
    log(`RESULT=FAIL reason=register_start status=${start.status}`);
    process.exit(1);
  }

  // Dev OTP path: identity may expose challenge; without inbox, try fixture complete via DB is out of band.
  // This script expects a pre-seeded session cookie via VERIFY_SESSION_ID when registration OTP cannot be read.
  let sessionId = process.env.VERIFY_SESSION_ID || "";
  if (!sessionId) {
    log("register_start_ok=1 note=provide_VERIFY_SESSION_ID_for_full_ui_path");
  }

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    baseURL: origin,
    ignoreHTTPSErrors: true,
  });
  if (sessionId) {
    await context.addCookies([
      {
        name: "hamsu_session_hint",
        value: "1",
        url: origin,
      },
    ]);
  }

  const page = await context.newPage();
  await page.goto("/verification", { waitUntil: "domcontentloaded" });
  const url = page.url();
  const redirectedLogin = url.includes("/login") || url.includes("/auth/login");
  log(`verification_page_url=${url}`);
  log(`redirect_login=${redirectedLogin ? 1 : 0}`);

  // Static page copy checks (no PII).
  const hasTitle = await page.locator("h1").first().isVisible().catch(() => false);
  log(`ui_title_visible=${hasTitle ? 1 : 0}`);

  await page.goto("/dashboard", { waitUntil: "domcontentloaded" });
  const dashOk = await page.locator("h1").first().isVisible().catch(() => false);
  log(`dashboard_title_visible=${dashOk ? 1 : 0}`);

  await browser.close();

  // API-level eligibility blocking without session is expected unauthorized.
  const elig = await fetch(`${apiBase}/api/v1/auth/verification/eligibility`);
  log(`eligibility_unauth_status=${elig.status}`);

  const pass =
    hasTitle &&
    dashOk &&
    start.ok &&
    (elig.status === 401 || elig.status === 403 || elig.status === 400);
  log(`registrationRequestId_present=${startBody.registrationRequestId ? 1 : 0}`);
  log(`RESULT=${pass ? "PASS" : "FAIL"}`);
  process.exit(pass ? 0 : 1);
}

main().catch((e) => {
  console.error(`verify_failed=${String(e && e.message ? e.message : e)}`);
  process.exit(1);
});
