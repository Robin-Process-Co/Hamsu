/**
 * §10 incomplete-registration deactivation must stay unavailable while
 * obligation/contract/finance eligibility and D-124 authorization cannot be enforced.
 */
import assert from "assert";
import { HttpException, HttpStatus } from "@nestjs/common";
import { SupportService } from "./support.service";
import {
  authenticateAdminBearer,
  requireAdminIdpConfigured,
} from "./admin-auth";

function isHttp(err: unknown, status: number, code: string): boolean {
  if (!(err instanceof HttpException)) return false;
  if (err.getStatus() !== status) return false;
  const body = err.getResponse();
  if (typeof body === "object" && body && "code" in body) {
    return (body as { code: string }).code === code;
  }
  return false;
}

async function testDeactivationAlwaysUnavailable() {
  const support = new SupportService();
  await assert.rejects(
    () =>
      support.deactivateIncompleteRegistration(
        { actorId: "test", roles: ["super_admin"], permissions: ["*"] },
        {
          userAccountId: "00000000-0000-4000-8000-000000000001",
          supportTicketId: "00000000-0000-4000-8000-000000000002",
          reason: "test",
        },
      ),
    (err: unknown) =>
      isHttp(err, HttpStatus.SERVICE_UNAVAILABLE, "DEACTIVATION_UNAVAILABLE"),
  );
}

async function testAdminBearerFailClosedWithoutJwks() {
  const prevIssuer = process.env.ADMIN_OIDC_ISSUER;
  const prevJwks = process.env.ADMIN_OIDC_JWKS_URL;
  delete process.env.ADMIN_OIDC_ISSUER;
  delete process.env.ADMIN_OIDC_JWKS_URL;
  try {
    assert.throws(
      () => requireAdminIdpConfigured(),
      (err: unknown) =>
        isHttp(err, HttpStatus.SERVICE_UNAVAILABLE, "ADMIN_IDP_UNCONFIGURED"),
    );
  } finally {
    if (prevIssuer !== undefined) process.env.ADMIN_OIDC_ISSUER = prevIssuer;
    else delete process.env.ADMIN_OIDC_ISSUER;
    if (prevJwks !== undefined) process.env.ADMIN_OIDC_JWKS_URL = prevJwks;
    else delete process.env.ADMIN_OIDC_JWKS_URL;
  }
}

async function testAdminBearerDoesNotTrustUnsignedToken() {
  const prevIssuer = process.env.ADMIN_OIDC_ISSUER;
  const prevJwks = process.env.ADMIN_OIDC_JWKS_URL;
  process.env.ADMIN_OIDC_ISSUER = "https://example.test/realms/hamsu-admin";
  process.env.ADMIN_OIDC_JWKS_URL = "https://example.test/jwks";
  try {
    assert.throws(
      () => authenticateAdminBearer("header.payload.signature"),
      (err: unknown) =>
        isHttp(err, HttpStatus.SERVICE_UNAVAILABLE, "ADMIN_TOKEN_VERIFY_UNAVAILABLE"),
    );
  } finally {
    if (prevIssuer !== undefined) process.env.ADMIN_OIDC_ISSUER = prevIssuer;
    else delete process.env.ADMIN_OIDC_ISSUER;
    if (prevJwks !== undefined) process.env.ADMIN_OIDC_JWKS_URL = prevJwks;
    else delete process.env.ADMIN_OIDC_JWKS_URL;
  }
}

async function main() {
  await testDeactivationAlwaysUnavailable();
  await testAdminBearerFailClosedWithoutJwks();
  await testAdminBearerDoesNotTrustUnsignedToken();
  console.log("support.deactivation.test.ts: ok");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
