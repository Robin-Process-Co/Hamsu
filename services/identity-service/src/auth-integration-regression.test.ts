/**
 * Focused authentication regression contracts for the integrated D-134/D-136 baseline.
 * Source and unit checks only. Does not call live providers or print secrets.
 */
import { strict as assert } from "assert";
import { readFileSync } from "fs";
import { join } from "path";
import { BadRequestException } from "@nestjs/common";
import { AuthController } from "./auth.controller";
import { createPkcePair } from "./oidc/pkce";
import { SESSION_COOKIE, sessionCookie } from "./oidc/cookies";

const root = join(__dirname, "..", "..", "..");

function read(rel: string): string {
  return readFileSync(join(root, rel), "utf8");
}

async function run() {
  const controller = new AuthController(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  assert.throws(
    () => controller.loginStart(),
    (err: unknown) =>
      err instanceof BadRequestException &&
      typeof err.getResponse() === "object" &&
      (err.getResponse() as { code?: string }).code === "LOGIN_FLOW_REQUIRED",
  );

  const pkce = createPkcePair();
  assert.equal(pkce.challenge.length > 20, true);
  assert.notEqual(pkce.challenge, pkce.verifier);

  const cookie = sessionCookie("session-fixture", 60);
  assert.equal(cookie.includes(`${SESSION_COOKIE}=`), true);
  assert.equal(cookie.includes("HttpOnly"), true);
  assert.equal(cookie.includes("Secure"), true);

  const authController = read("services/identity-service/src/auth.controller.ts");
  assert.equal(authController.includes("LOGIN_FLOW_REQUIRED"), true);
  assert.equal(authController.includes("SESSION_COOKIE"), true);
  assert.equal(authController.includes("IranianVerificationService"), false);

  const loginForm = read("frontend/src/components/auth/LoginForm.tsx");
  assert.equal(loginForm.includes("/api/v1/auth/oidc/start"), true);
  assert.equal(loginForm.includes("/api/v1/auth/login/start"), false);

  const api = read("frontend/src/lib/auth/api.ts");
  assert.equal(api.includes("loadSession"), false);
  assert.equal(api.includes("/api/v1/auth/session/me"), true);

  const mainTs = read("services/identity-service/src/main.ts");
  assert.equal(mainTs.includes("enableCors({ origin: corsOrigin, credentials: true })"), true);
  // What the rule answers, the Admin origin included, is tested in oidc/csrf.test.ts.
  assert.equal(read("services/identity-service/src/oidc/origins.ts").includes("Admin Panel must not call main identity APIs"), true);

  const adminMiddleware = read("admin/src/middleware.ts");
  assert.equal(adminMiddleware.includes("hamsu_admin_session"), true);
  assert.equal(adminMiddleware.includes("__Host-hamsu_session"), false);

  const register = read("services/identity-service/src/registration.service.ts");
  assert.equal(register.includes("assertActiveContinuation"), true);
  assert.equal(register.includes("EMAIL_DELIVERY_FAILED"), true);

  console.log("auth-integration-regression.test.ts: ok");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
