import { expect, test } from "playwright/test";

function unsignedJwt(payload) {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(payload)}.x`;
}

async function fillAuthentik(page) {
  const password = page.locator('input[name="password"], input[type="password"]');
  const identity = page.locator(
    'input[name="uidField"], input[name="uid_field"], input[autocomplete="username"], input[type="email"], input[type="text"]',
  );
  if ((await password.count()) > 0 && (await password.first().isVisible())) {
    await password.first().fill(process.env.SPIKE_ADMIN_PASSWORD || "");
  }
  if ((await identity.count()) > 0 && (await identity.first().isVisible())) {
    await identity.first().fill(process.env.SPIKE_ADMIN_USERNAME || "");
  }
  const submit = page.locator('button[type="submit"]');
  if ((await submit.count()) > 0) {
    await submit.first().click();
  }
}

test("admin authorization code login reaches password setup", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByTestId("admin-oidc-start")).toBeVisible();
  await page.getByTestId("admin-oidc-start").click();

  for (let step = 0; step < 8; step += 1) {
    await page.waitForTimeout(1000);
    const url = page.url();
    if (url.includes("/setup/password")) break;
    if (url.includes("/login?error=")) {
      throw new Error(`OIDC callback failed: ${url}`);
    }
    if (url.includes(":9101")) {
      await fillAuthentik(page);
    }
  }

  await expect(page).toHaveURL(/\/setup\/password/, { timeout: 15_000 });
});

test("admin probe rejects a main-plane issuer", async ({ request }) => {
  const mainIss = process.env.MAIN_OIDC_ISSUER;
  const adminIss = process.env.ADMIN_OIDC_ISSUER;
  const main = await request.post("/api/auth/oidc/reject-probe", {
    data: { token: unsignedJwt({ iss: mainIss, azp: "hamsu-main", aud: "hamsu-main" }) },
  });
  expect(main.status()).toBe(200);
  expect((await main.json()).rejected).toBe(true);

  const admin = await request.post("/api/auth/oidc/reject-probe", {
    data: {
      token: unsignedJwt({
        iss: adminIss,
        azp: "hamsu-admin-panel",
        aud: "hamsu-admin-panel",
      }),
    },
  });
  expect(admin.status()).toBe(200);
  expect((await admin.json()).rejected).toBe(false);
});
