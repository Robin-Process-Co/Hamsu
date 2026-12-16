import assert from "assert";
import { BadRequestException, ForbiddenException } from "@nestjs/common";
import type { AdminActor } from "./admin-auth";
import { assertCanDecideKyc, assertCanAccessRestrictedEvidence, mergeTrustedAdminBffPermissions } from "./admin-auth";
import { VERIFICATION_QUEUE_KINDS } from "./support.service";

const noDecide: AdminActor = { actorId: "op-1", roles: ["operator"], permissions: [] };
const withDecide: AdminActor = {
  actorId: "sa-1",
  roles: ["super_admin"],
  permissions: ["kyc:decide"],
};

assert.throws(() => assertCanDecideKyc(noDecide), (err: unknown) => err instanceof ForbiddenException);
assert.doesNotThrow(() => assertCanDecideKyc(withDecide));
assert.throws(
  () => assertCanAccessRestrictedEvidence(noDecide),
  (err: unknown) => err instanceof ForbiddenException,
);
assert.doesNotThrow(() => assertCanAccessRestrictedEvidence(withDecide));

process.env.HAMSU_TRUST_ADMIN_BFF_PERMISSIONS = "1";
const bridged = mergeTrustedAdminBffPermissions(noDecide, "kyc:decide,smtp:manage");
assert.ok(bridged.permissions.includes("kyc:decide"));
assert.doesNotThrow(() => assertCanDecideKyc(bridged));

process.env.HAMSU_TRUST_ADMIN_BFF_PERMISSIONS = "0";
const untrusted = mergeTrustedAdminBffPermissions(noDecide, "kyc:decide");
assert.equal(untrusted.permissions.includes("kyc:decide"), false);

assert.ok(VERIFICATION_QUEUE_KINDS.includes("non_iranian_identity"));
assert.ok(VERIFICATION_QUEUE_KINDS.includes("non_iranian_mobile"));
assert.ok(VERIFICATION_QUEUE_KINDS.includes("representative_change"));
assert.equal(
  VERIFICATION_QUEUE_KINDS.includes("non_iranian_identity") &&
    VERIFICATION_QUEUE_KINDS.includes("non_iranian_mobile"),
  true,
  "foreign identity and mobile remain separate queue kinds",
);

/** Audit payload must never carry document/biometric fields. */
function sanitizeDecisionAuditDetail(detail: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(detail).filter(
      ([k]) =>
        !/document|biometric|object_key|passport|national_card|image|video|payload/i.test(k),
    ),
  );
}
const dirty = sanitizeDecisionAuditDetail({
  outcome: "approved",
  reason: "matched",
  object_key: "s3://secret/doc.pdf",
  biometricTemplate: "raw",
});
assert.deepEqual(dirty, { outcome: "approved", reason: "matched" });
assert.equal(JSON.stringify(dirty).includes("s3://"), false);

function requireReason(reason: string) {
  if (!reason.trim()) {
    throw new BadRequestException({ code: "VALIDATION", message: "Reason required" });
  }
}
assert.throws(() => requireReason("  "), (err: unknown) => err instanceof BadRequestException);
assert.doesNotThrow(() => requireReason("documents incomplete"));

console.log("support.kyc-ops.test.ts: ok");
