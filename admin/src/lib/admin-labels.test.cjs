const assert = require("assert");
const path = require("path");

const { register } = require("ts-node");
register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});

const labels = require("./admin-labels.ts");

// Value sets from Docs/data-models.md and the identity-service CHECK constraints.
const VALUE_SETS = {
  ACCOUNT_CATEGORY_LABELS: ["iranian_individual", "non_iranian_individual", "legal_entity_operator"],
  REGISTRATION_LIFECYCLE_LABELS: ["pending_email", "pending_password", "active_restricted", "active", "deactivated_incomplete"],
  ACCOUNT_STATUS_LABELS: ["active", "disabled", "pending"],
  MOBILE_OWNERSHIP_LABELS: ["not_checked", "matched", "mismatched", "indeterminate", "technical_failure"],
  MEMBERSHIP_STATUS_LABELS: ["active", "inactive"],
  CEO_LINK_STATUS_LABELS: ["pending", "established", "rejected", "superseded"],
  AUTHORITY_STATUS_LABELS: ["pending", "active", "rejected", "superseded"],
  SIGNING_AUTHORITY_LABELS: ["not_established", "pending", "established", "rejected"],
  SUPPORT_TICKET_STATUS_LABELS: ["open", "under_review", "resolved", "rejected"],
  SUPPORT_TICKET_TYPE_LABELS: ["email_replace", "method_reset_assist", "incomplete_registration_deactivation", "duplicate_identifier_conflict", "passport_association", "foreign_verification"],
  KYC_STATUS_LABELS: ["not_started", "in_progress", "under_review", "correction_required", "approved", "rejected", "technical_failure"],
  KYC_RESULT_LABELS: ["pending", "matched", "mismatched", "passed", "failed", "indeterminate", "technical_failure", "approved", "rejected", "under_review"],
  KYC_ACTION_LABELS: ["approve", "reject", "request_missing_info", "status_change"],
};

for (const [mapName, values] of Object.entries(VALUE_SETS)) {
  const map = labels[mapName];
  assert.ok(map, mapName);
  for (const value of values) {
    const text = map[value];
    assert.ok(text, `${mapName}.${value} has no Persian label`);
    assert.doesNotMatch(text, /[a-z_]{3,}/, `${mapName}.${value} label is not Persian: ${text}`);
  }
}

assert.equal(labels.adminLabel(labels.ACCOUNT_STATUS_LABELS, "active"), "فعال");
assert.equal(labels.adminLabel(labels.ACCOUNT_STATUS_LABELS, null), "ثبت نشده");
assert.equal(labels.adminLabel(null, true), "بله");
// Unknown values stay visible as stored rather than being hidden.
assert.equal(labels.adminLabel(labels.ACCOUNT_STATUS_LABELS, "future_value"), "future_value");

console.log("admin-labels tests passed");
