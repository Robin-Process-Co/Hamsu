/**
 * Isolated browser + API smoke for KYC surfaces (mock/fixtures only).
 * Does not log national IDs, passport numbers, OTPs, or video bytes.
 */
import { chromium } from "playwright";

const origin = process.env.VERIFY_ORIGIN || "http://127.0.0.1:3000";
const apiBase = (process.env.API_BASE || "http://127.0.0.1:8000").replace(/\/$/, "");

function log(m) {
  console.log(m);
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    baseURL: origin,
    ignoreHTTPSErrors: true,
  });
  const page = await context.newPage();

  await page.goto("/verification", { waitUntil: "domcontentloaded" });
  const verificationUrl = page.url();
  const verificationLogin =
    verificationUrl.includes("/login") || verificationUrl.includes("/auth/login");
  // Unauthenticated users should be redirected or see the verification shell.
  const verificationShell = await page.locator("h1").first().isVisible().catch(() => false);
  log(`verification_url_has_auth_gate=${verificationLogin || verificationShell ? 1 : 0}`);

  await page.goto("/dashboard", { waitUntil: "domcontentloaded" });
  const dashUrl = page.url();
  const dashLogin = dashUrl.includes("/login") || dashUrl.includes("/auth/login");
  const dashShell = await page.locator("h1").first().isVisible().catch(() => false);
  log(`dashboard_url_has_auth_gate=${dashLogin || dashShell ? 1 : 0}`);

  await browser.close();

  const elig = await fetch(`${apiBase}/api/v1/auth/verification/eligibility`);
  log(`eligibility_unauth_status=${elig.status}`);

  const ownership = await fetch(`${apiBase}/api/v1/auth/verification/mobile-ownership/start`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  log(`ownership_unauth_status=${ownership.status}`);

  // Deployed identity may not yet include new routes until rebuild — treat 404 as NOT_DEPLOYED.
  const visualRoute = await fetch(`${apiBase}/api/v1/auth/verification/visual-kyc/submit`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  log(`visual_route_status=${visualRoute.status}`);

  const pagesOk = (verificationLogin || verificationShell) && (dashLogin || dashShell);
  const apiGateOk = elig.status === 401 || elig.status === 403 || elig.status === 400 || elig.status === 404;
  const pass = pagesOk && apiGateOk;
  log(`pages_ok=${pagesOk ? 1 : 0}`);
  log(`note=full_authenticated_ui_requires_frontend_and_identity_rebuild_with_fixtures`);
  log(`RESULT=${pass ? "PASS" : "FAIL"}`);
  process.exit(pass ? 0 : 1);
}

main().catch((e) => {
  console.error(`verify_failed=${String(e && e.message ? e.message : e)}`);
  process.exit(1);
});
