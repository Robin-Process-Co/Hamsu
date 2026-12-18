/**
 * Validates generated identity OpenAPI and the private Admin KYC artifact.
 * Does not start a documentation UI.
 */
import { readFileSync } from "fs";
import { resolve } from "path";

function load(rel) {
  return JSON.parse(readFileSync(resolve(rel), "utf8"));
}

const identity = load("services/identity-service/openapi/identity.openapi.json");
const admin = load("admin/openapi/admin-kyc.openapi.json");

const identityPaths = [
  "/api/v1/auth/verification/eligibility",
  "/api/v1/auth/verification/visual-kyc/submit",
  "/api/v1/auth/verification/representative-change",
  "/api/v1/identity/support/verification/decide",
  "/api/v1/identity/support/verification/queues",
  "/api/v1/identity/support/verification/cases/{id}/evidence",
];
for (const path of identityPaths) {
  if (!identity.paths?.[path]) {
    console.error(`identity OpenAPI missing ${path}`);
    process.exit(1);
  }
}
const decide = identity.paths["/api/v1/identity/support/verification/decide"]?.post;
const decideText = JSON.stringify(decide ?? {});
if (!decideText.includes("bearer")) {
  console.error("identity decide operation is missing bearer security");
  process.exit(1);
}
if (!decideText.toLowerCase().includes("retired")) {
  console.error("public final decide must be marked retired");
  process.exit(1);
}
const command = identity.paths["/internal/identity/kyc/final-decision"]?.post;
const commandText = JSON.stringify(command ?? {});
if (!command || !commandText.includes("kycCommand")) {
  console.error("internal final KYC command is missing kycCommand security");
  process.exit(1);
}
const eligibility = identity.paths["/api/v1/auth/verification/eligibility"]?.get;
const eligibilityText = JSON.stringify(eligibility ?? {});
if (!eligibilityText.includes("x-session-id")) {
  console.error("eligibility operation does not document x-session-id");
  process.exit(1);
}

const adminPaths = [
  "/api/support/verification/queues",
  "/api/support/verification/decide",
  "/api/support/verification/cases/{id}/evidence",
];
for (const path of adminPaths) {
  if (!admin.paths?.[path]) {
    console.error(`admin KYC OpenAPI missing ${path}`);
    process.exit(1);
  }
}
const adminDecide = JSON.stringify(admin.paths["/api/support/verification/decide"] ?? {});
if (!adminDecide.includes("kycDecide")) {
  console.error("admin decide operation is missing kycDecide security");
  process.exit(1);
}
if (JSON.stringify(admin).includes("swagger-ui") || admin.info?.description?.includes("public Swagger")) {
  console.error("admin artifact must not publish Swagger UI");
  process.exit(1);
}

console.log("validate-kyc-openapi.mjs: ok");
