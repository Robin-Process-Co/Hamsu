const assert = require("assert");
const fs = require("fs");
const path = require("path");

const { register } = require("ts-node");
register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});

const policy = require("./config-admin-policy.ts");
const rbac = require("./admin-rbac.ts");
const nav = require("./admin-nav.ts");
const i18n = require("./config-i18n.ts");

const KEYS = ["config:view", "config:manage", "config:approve", "config:publish"];
assert.deepStrictEqual([...policy.CONFIG_PERMISSION_KEYS], KEYS);

// D-154: four approved, delegable, grantable keys. None is a default of any role, the Super Admin included.
for (const key of KEYS) {
  assert.strictEqual(rbac.classifyPermission(key), "delegable", key);
  assert.ok(rbac.hasGrantInterface(key), `${key} can be granted on the permissions page`);
  assert.ok(rbac.explicitGrantAllowed(key), key);
}
const superAdmin = rbac.effectivePermissions({ isSuperAdminSingleton: true, grants: [] });
assert.ok(!superAdmin.permissions.some((k) => k.startsWith("config:")), "the Super Admin holds no config key by default");
const titled = rbac.effectivePermissions({ isSuperAdminSingleton: false, grants: [] });
assert.ok(!titled.permissions.some((k) => k.startsWith("config:")));
// The keys are independent: holding one grants exactly that one.
for (const key of KEYS) {
  const held = rbac.effectivePermissions({ isSuperAdminSingleton: false, grants: [{ grantId: "g", permissionKey: key }] }).permissions;
  assert.deepStrictEqual(held.filter((k) => k.startsWith("config:")), [key], `${key} implies no other config key`);
}
for (const bad of ["config:*", "config", "config:admin", "Config:View", "config:view ", "config.view"]) {
  assert.ok(!rbac.isApprovedPermission(bad), `${bad} is not a key`);
  assert.ok(!rbac.effectivePermissions({ isSuperAdminSingleton: true, grants: [{ grantId: "g", permissionKey: bad }] }).permissions.includes(bad));
}

// Each action needs its own key.
assert.strictEqual(policy.actionPermission("edit"), "config:manage");
assert.strictEqual(policy.actionPermission("submit"), "config:manage");
assert.strictEqual(policy.actionPermission("withdraw"), "config:manage");
assert.strictEqual(policy.actionPermission("approve"), "config:approve");
assert.strictEqual(policy.actionPermission("reject"), "config:approve");

// Maker-checker.
const deny = (action, status, authors, actor) => policy.actionDenial(action, { status, authorIds: authors }, actor)?.code ?? null;
assert.strictEqual(deny("approve", "pending_approval", ["a"], "b"), null);
assert.strictEqual(deny("approve", "pending_approval", ["a"], "a"), "SELF_APPROVAL_REJECTED");
assert.strictEqual(deny("reject", "pending_approval", ["a"], "a"), "SELF_APPROVAL_REJECTED");
assert.strictEqual(deny("approve", "pending_approval", ["a", "c"], "c"), "SELF_APPROVAL_REJECTED", "an editor is an author too");
for (const status of ["draft", "approved", "rejected"]) assert.strictEqual(deny("approve", status, ["a"], "b"), "DRAFT_NOT_PENDING", status);
assert.strictEqual(deny("submit", "draft", ["a"], "a"), null);
for (const status of ["pending_approval", "approved", "rejected"]) assert.strictEqual(deny("submit", status, ["a"], "a"), "DRAFT_NOT_SUBMITTABLE");
for (const status of ["published", "superseded", "withdrawn"]) {
  for (const action of policy.DRAFT_ACTIONS) assert.strictEqual(deny(action, status, ["a"], "b"), "DRAFT_CLOSED", `${action} on ${status}`);
}
for (const status of policy.OPEN_DRAFT_STATUSES) assert.strictEqual(deny("edit", status, ["a"], "z"), null);
// An edit always returns the draft to `draft`.
assert.strictEqual(policy.statusAfter("edit"), "draft");
assert.strictEqual(policy.statusAfter("approve"), "approved");
assert.strictEqual(policy.statusAfter("withdraw"), "withdrawn");

// An approval counts only for the revision it was given on, by a non-author, on an approved draft.
const ok = { decision: "approved", draftRevision: 2, approverId: "b" };
assert.ok(policy.approvalIsValid({ status: "approved", revision: 2, authorIds: ["a"] }, ok));
assert.ok(!policy.approvalIsValid({ status: "approved", revision: 3, authorIds: ["a"] }, ok), "edited after approval");
assert.ok(!policy.approvalIsValid({ status: "draft", revision: 2, authorIds: ["a"] }, ok));
assert.ok(!policy.approvalIsValid({ status: "pending_approval", revision: 2, authorIds: ["a"] }, ok));
assert.ok(!policy.approvalIsValid({ status: "approved", revision: 2, authorIds: ["a", "b"] }, ok), "the approver later became an author");
assert.ok(!policy.approvalIsValid({ status: "approved", revision: 2, authorIds: ["a"] }, { ...ok, decision: "rejected" }));
assert.ok(!policy.approvalIsValid({ status: "approved", revision: 2, authorIds: ["a"] }, null));

// Input shapes.
const id = "11111111-1111-4111-8111-111111111111";
const id2 = "22222222-2222-4222-8222-222222222222";
assert.deepStrictEqual(policy.publicationDraftIds([id2, id]), [id, id2]);
for (const bad of [[], [id, id], [id, "x"], "x", null, Array(51).fill(id)]) assert.strictEqual(policy.publicationDraftIds(bad), null);
assert.ok(policy.isSettingKey("fees.fixed_percent"));
for (const bad of ["fees", "Fees.x", "fees..x", "fees.x;drop", "", 5]) assert.ok(!policy.isSettingKey(bad), String(bad));
assert.ok(policy.configValueShape(4) && policy.configValueShape("1.0") && policy.configValueShape(["IRR"]));
for (const bad of [null, undefined, {}, [1], NaN, Infinity, true, "x".repeat(201)]) assert.ok(!policy.configValueShape(bad));
assert.strictEqual(policy.configRevision(1), 1);
for (const bad of [0, 1.5, "1", null]) assert.strictEqual(policy.configRevision(bad), null);
assert.strictEqual(policy.configText("  a \n b  "), "a b");
assert.strictEqual(policy.configText("   "), null);

// Navigation: the page appears only with config:view; another config key or the Super Admin title is not enough.
const ctx = (permissions, isSingletonSuperAdmin) => ({ phase: "ready", permissions, isSingletonSuperAdmin });
const hrefs = (c) => nav.visibleDestinations ? nav.visibleDestinations(c).map((d) => d.href) : null;
const entry = nav.ADMIN_DESTINATIONS.find((d) => d.id === "config");
assert.deepStrictEqual(entry.access, { type: "permission", key: "config:view" });
assert.strictEqual(entry.groupId, "system");
if (hrefs(ctx([], false))) {
  assert.ok(hrefs(ctx(["config:view"], false)).includes("/system/configuration"));
  assert.ok(!hrefs(ctx(["config:manage", "config:approve", "config:publish"], false)).includes("/system/configuration"));
  assert.ok(!hrefs(ctx([], true)).includes("/system/configuration"));
}

// The Admin backend never writes published configuration and reaches config-service only through its own client.
const lib = (name) => fs.readFileSync(path.join(__dirname, name), "utf8");
const workflow = lib("config-admin.ts");
assert.ok(!/(FROM|INTO|UPDATE|TABLE)\s+(published_config_version|published_config_entry)\b|config_local_read_model/.test(workflow), "no published-configuration table is touched by Admin");
const client = lib("config-command-client.ts");
assert.ok(client.includes("CONFIG_COMMAND_CLIENT_ID") && client.includes("CONFIG_COMMAND_CLIENT_SECRET_FILE"));
assert.ok(!/MARKET_COMMAND|KYC_COMMAND/.test(client), "no credential is shared with another command client");
assert.ok(!/console\.|logger/.test(client), "the client logs nothing");
// Every route is gated before it does anything.
const apiDir = path.join(__dirname, "../pages/api/config");
const routes = [];
(function walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) walk(full);
    else routes.push(full);
  }
})(apiDir);
assert.ok(routes.length >= 7);
for (const file of routes) {
  const source = fs.readFileSync(file, "utf8");
  assert.ok(source.includes("requireConfigAccess("), `${path.basename(file)} is gated`);
  assert.ok(!/req\.body[^;]*operatorId|x-admin-operator/.test(source), "the operator never comes from the browser");
}

// Both languages carry the same texts, and values keep their meaning in either.
assert.deepStrictEqual(Object.keys(i18n.CONFIG_TEXT.en).sort(), Object.keys(i18n.CONFIG_TEXT.fa).sort());
for (const lang of ["fa", "en"]) for (const [k, v] of Object.entries(i18n.CONFIG_TEXT[lang])) assert.ok(typeof v === "string" && (v || k === "unit_count"), `${lang}.${k}`);
const S = (type, unit, extra = {}) => ({ key: "k.k", type, unit, ...extra });
assert.strictEqual(i18n.displayValue("en", S("integer", "bytes"), 10485760), "10 MB");
assert.strictEqual(i18n.displayValue("fa", S("integer", "bytes"), 52428800), "۵۰ مگابایت");
assert.strictEqual(i18n.displayValue("fa", S("decimal", "percent"), "1.0"), "۱٫۰٪");
assert.strictEqual(i18n.displayValue("en", S("decimal", "percent"), "1.0"), "1.0%");
assert.strictEqual(i18n.displayValue("en", S("decimal", "hours"), 4), "4 h");
assert.strictEqual(i18n.displayValue("fa", S("integer", "seconds"), 120), "۱۲۰ ثانیه");
assert.ok(i18n.displayValue("fa", S("integer", "points"), -1).includes("−۱"));
assert.strictEqual(i18n.displayValue("fa", S("enum", null), "fixed"), "ثابت");
assert.strictEqual(i18n.displayValue("en", S("integer", "count"), 1234567), "1,234,567");
assert.strictEqual(i18n.editorValue(S("integer", "count"), "۱۲"), 12);
assert.strictEqual(i18n.editorValue(S("integer", "count"), "1.5"), null);
assert.strictEqual(i18n.editorValue(S("decimal", "percent"), "۱٫۵"), "1.5");
assert.strictEqual(i18n.editorValue(S("integer", "bytes"), "10"), 10485760);
assert.strictEqual(i18n.editorText(S("integer", "bytes"), 10485760), "10");
assert.strictEqual(i18n.editorValue(S("integer", "count"), "abc"), null);
assert.deepStrictEqual(i18n.editorValue(S("string_list", null), "irr، usd"), ["IRR", "USD"]);
assert.strictEqual(i18n.configErrorText("en", "NOPE"), i18n.CONFIG_TEXT.en.err_default);
assert.ok(i18n.configDate("en", "2026-12-23T10:00:00Z").includes("2026"));
assert.ok(/[۰-۹]/.test(i18n.configDate("fa", "2026-12-23T10:00:00Z")));

console.log("config-admin-policy.test.cjs: ok");
