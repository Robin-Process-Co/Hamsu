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
  ORGANIZATION_STATUS_LABELS: ["active", "disabled", "pending", "not_started", "under_review", "approved", "rejected"],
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
// Unknown values are marked as unrecognised, never shown as a known or successful state, and
// keep the machine value visible.
assert.equal(labels.adminLabel(labels.ACCOUNT_STATUS_LABELS, "future_value"), "مقدار ناشناخته (future_value)");
assert.equal(labels.adminLabel(labels.ACCOUNT_STATUS_LABELS, "toString"), "مقدار ناشناخته (toString)");
assert.equal(labels.adminLabel(labels.KYC_CASE_STATUS_FILTER_LABELS, "no_case"), "بدون پرونده");
// Free text (no map) stays as stored.
assert.equal(labels.adminLabel(null, "000001"), "000001");

// Audit history: the fixed BFF denial reason is translated; any other reason is never shown raw.
const denied = labels.auditHistoryNotice({ available: false, reason: "audit:view required" });
assert.match(denied, /مجوز/);
assert.doesNotMatch(denied, /audit:view|required/);
const other = labels.auditHistoryNotice({ available: false, reason: "Internal error: relation does not exist" });
assert.equal(other, "سابقهٔ ممیزی در دسترس نیست.");
assert.equal(labels.auditHistoryNotice(undefined), "سابقهٔ ممیزی در دسترس نیست.");
// Granted access returns only the source; the notice must not claim that no history exists.
const granted = labels.auditHistoryNotice({ available: true, source: "admin_panel_audit" });
assert.doesNotMatch(granted, /سابقه‌ای نیست|admin_panel_audit/);
for (const text of [denied, other, granted]) assert.doesNotMatch(text, /[a-z_]{3,}/);

// Visual KYC evidence: numeric provider scores as returned; anything else is not a score.
const kyc = require("./kyc-labels.ts");
assert.equal(kyc.providerScore("0.97"), "0.97");
assert.equal(kyc.providerScore("87"), "87");
assert.equal(kyc.providerScore(null), "—");
assert.equal(kyc.providerScore("passed"), "مقدار ناشناخته (passed)");
// Undocumented provider strings are labelled as provider-reported, never translated to pass/fail.
assert.equal(kyc.providerText("LIVE"), "مقدار گزارش‌شدهٔ ارائه‌دهنده: LIVE");
assert.doesNotMatch(kyc.providerText("passed"), /تأیید/);
assert.equal(kyc.label(kyc.KYC_RESULT_LABELS, "unexpected"), "مقدار ناشناخته (unexpected)");

// Every key the permissions page can grant has a Persian name (no raw key as the option label).
const { GRANTABLE_PERMISSION_KEYS } = require("./admin-rbac.ts");
for (const key of GRANTABLE_PERMISSION_KEYS) {
  assert.ok(labels.PERMISSION_LABELS[key], `missing Persian label for ${key}`);
  assert.doesNotMatch(labels.PERMISSION_LABELS[key], /[a-z]/);
}
// Every refusal code of /api/rbac/grants has a Persian explanation; unknown codes keep the fallback.
const grantsApi = require("fs").readFileSync(path.join(__dirname, "../pages/api/rbac/grants.ts"), "utf8");
const codes = new Set([...grantsApi.matchAll(/"([A-Z][A-Z_]{4,})"/g)].map((m) => m[1]).filter((c) => !["METHOD_NOT_ALLOWED", "GRANT_FAILED", "REVOKE_FAILED", "DELETE"].includes(c)));
for (const code of codes) assert.ok(labels.GRANT_ERROR_MESSAGES[code], `missing Persian message for ${code}`);
assert.match(labels.grantErrorMessage("CANNOT_GRANT_SELF", "x"), /حساب خودتان/);
assert.equal(labels.grantErrorMessage("SOMETHING_NEW", "fallback"), "fallback");
assert.equal(labels.grantErrorMessage(undefined, "fallback"), "fallback");

console.log("admin-labels tests passed");
