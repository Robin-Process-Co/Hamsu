/* Decision D-168: static policy of the payment-confirmation correction. */
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const lib = (name) => fs.readFileSync(path.join(__dirname, name), "utf8");
const source = lib("finance-corrections.ts");
const client = lib("market-command-client.ts");
const route = fs.readFileSync(path.join(root, "pages/api/finance/payment-confirmations/withdraw.ts"), "utf8");

// The singleton check runs on the session of this request, before the body is read and before anything is sent.
const gate = source.indexOf("sessionIsSuperAdminSingleton(session)");
assert.ok(gate > 0 && gate < source.indexOf("correctionBody(req.body)"));
assert.ok(/if \(!superAdmin\)[\s\S]{0,300}res\.status\(403\)\.json\(\{ code: "SUPER_ADMIN_REQUIRED"/.test(source));
// A failed lookup refuses; it never falls through.
assert.ok(/catch \{\s*res\.status\(503\)\.json\(\{ code: "AUTHORITY_LOOKUP_FAILED"/.test(source));

// No Permission Catalog key is involved: it cannot be granted, delegated or implied by other keys.
assert.ok(!/requireExplicitPermission|resolveAdminPermissions|marketPermissionKey|permissionKey/.test(source));
assert.ok(!/permission:/.test(source));
const rbacSource = lib("admin-rbac.ts") + lib("permission-registry.ts");
assert.ok(!/payment_confirmation|finance:/.test(rbacSource), "no catalog key exists for the correction");

// CLOSED: nothing is dispatched, and no authority is stated in a header for the operator.
assert.ok(!/dispatchMarketCommand|fetch\(|market-command-client/.test(source));
assert.ok(/res\.status\(503\)\.json\(\{ code: "FINANCIAL_COMMAND_DISABLED"/.test(source));
assert.ok(!/x-admin-authority|super_admin_singleton|idempotency-key"\s*:/.test(client), "the command client states no authority");
assert.ok(!/x-admin-authority/.test(source));

// Writes need the Admin origin, a reason, evidence with a reference and an idempotency key; every outcome is audited.
assert.ok(source.indexOf("adminMutationOriginAllowed(req)") < gate);
assert.ok(/idempotencyKey\.length < 8/.test(source));
for (const status of ['"denied"', '"failure"']) assert.ok(source.includes(status), status);
// The Admin backend holds no financial table and writes none.
assert.ok(!/\bquery\(|withAdminTransaction|INSERT INTO|UPDATE /.test(source));
assert.ok(/handleWithdrawPaymentConfirmation\(req, res\)/.test(route));
// The route is outside the marketplace API folder, whose routes are all opened by catalog keys.
assert.ok(!fs.existsSync(path.join(root, "pages/api/marketplace/fees")));

console.log("finance-corrections-policy.test.cjs: ok");
