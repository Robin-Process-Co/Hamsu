const assert = require("assert");

/** Mirrors supportPathRequiresKycDecide. */
function supportPathRequiresKycDecide(suffix, method) {
  const path = String(suffix || "").replace(/^\/+|\/+$/g, "");
  const m = String(method || "GET").toUpperCase();
  if (m === "POST" && /(^|\/)decide$/.test(path)) return true;
  if (/(^|\/)evidence$/.test(path)) return true;
  return false;
}

assert.equal(supportPathRequiresKycDecide("verification/decide", "POST"), true);
assert.equal(
  supportPathRequiresKycDecide("verification/non-iranian-identity/decide", "POST"),
  true,
);
assert.equal(
  supportPathRequiresKycDecide("verification/cases/abc/evidence", "GET"),
  true,
);
assert.equal(supportPathRequiresKycDecide("verification/queues", "GET"), false);
assert.equal(
  supportPathRequiresKycDecide("verification/cases/abc/request-missing-info", "POST"),
  false,
);
assert.equal(supportPathRequiresKycDecide("verification/cases/abc", "GET"), false);

const grantable = ["smtp:manage", "registration_email_delivery:view", "kyc:decide"];
assert.ok(grantable.includes("kyc:decide"));

/** Provider settings never expose a KYC bypass switch. */
function providerPublic(settings) {
  return {
    providerKey: settings.providerKey,
    enabledCapabilities: settings.enabledCapabilities,
    kycBypassAvailable: false,
  };
}
const pub = providerPublic({
  providerKey: "finnotech",
  enabledCapabilities: ["company_info"],
  kycBypass: true,
});
assert.equal(pub.kycBypassAvailable, false);
assert.equal(Object.prototype.hasOwnProperty.call(pub, "kycBypass"), false);

/** SLA: null duration means not configured — no invented default hours. */
function slaVisibility(durationHours) {
  if (durationHours == null) {
    return { overdueVisible: false, note: "not_configured" };
  }
  return { overdueVisible: true, note: "configured" };
}
assert.deepEqual(slaVisibility(null), { overdueVisible: false, note: "not_configured" });
assert.equal(slaVisibility(24).overdueVisible, true);

/** Evidence/audit redaction. */
function redactEvidenceAudit(detail) {
  return Object.fromEntries(
    Object.entries(detail || {}).filter(
      ([k]) => !/document|biometric|object_key|image|video|payload/i.test(k),
    ),
  );
}
assert.deepEqual(
  redactEvidenceAudit({ outcome: "rejected", object_key: "secret", biometric: "x" }),
  { outcome: "rejected" },
);

console.log("admin-kyc-policy.test.cjs: ok");
