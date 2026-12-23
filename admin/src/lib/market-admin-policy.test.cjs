const assert = require("assert");
const fs = require("fs");
const path = require("path");

const { register } = require("ts-node");
register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});

const {
  MARKET_COMMANDS,
  marketPermissionKey,
  marketCommandService,
  isMarketUuid,
  marketReason,
  marketListQuery,
} = require("./market-admin-policy.ts");

// Only catalogued keys are usable (D-075, D-149); every other command has no key and stays refused.
assert.equal(marketPermissionKey("opportunity.cancel"), "opportunity:cancel");
const CATALOGUED = ["opportunity.cancel", "catalog.read", "catalog.manage", "catalog.publish_template", "document.review"];
for (const command of MARKET_COMMANDS.filter((c) => !CATALOGUED.includes(c))) {
  assert.equal(marketPermissionKey(command), null, command);
}
// No environment value activates an unresolved command or moves an approved one (TASK 14N).
const envName = (command) => `MARKET_COMMAND_KEY_${command.toUpperCase().replace(/\./g, "_")}`;
const before = MARKET_COMMANDS.map((c) => marketPermissionKey(c));
for (const command of MARKET_COMMANDS) process.env[envName(command)] = "opportunity:cancel";
process.env.MARKET_COMMAND_KEY_OPPORTUNITY_APPROVE = "opportunity:approve";
try {
  assert.deepEqual(MARKET_COMMANDS.map((c) => marketPermissionKey(c)), before);
  assert.equal(marketPermissionKey("opportunity.approve"), null);
} finally {
  for (const command of MARKET_COMMANDS) delete process.env[envName(command)];
}
// Names that are not commands, object keys included, have no key.
for (const name of ["constructor", "toString", "__proto__", "opportunity.approve ", ""]) assert.equal(marketPermissionKey(name), null, name);
// Neither the policy nor the gate reads the environment for a key, and the gate refuses a
// command without a key before any stored grant is looked at: an unknown persisted grant
// therefore cannot authorize a marketplace command.
const policySource = fs.readFileSync(path.join(__dirname, "market-admin-policy.ts"), "utf8");
assert.equal(/process\.env|MARKET_COMMAND_KEY/.test(policySource.replace(/\/\*[\s\S]*?\*\//g, "")), false);
const gateSource = fs.readFileSync(path.join(__dirname, "market-admin.ts"), "utf8");
assert.equal(gateSource.includes("MARKET_COMMAND_KEY"), false);
const keyCheck = gateSource.indexOf("if (!permission)");
const grantCheck = gateSource.indexOf("requireExplicitPermission(session, permission)");
assert.ok(keyCheck > 0 && grantCheck > keyCheck, "the key check precedes the grant lookup");
assert.ok(gateSource.slice(keyCheck, grantCheck).includes("return null"), "a command without a key returns before the grant lookup");

assert.equal(marketCommandService("opportunity.reject"), "opportunity");
assert.equal(marketCommandService("offer.invalidate"), "competition");
assert.equal(marketCommandService("competition.view"), "competition");
// Decision D-149: four independent keys; configuration cannot replace them.
const d149 = {
  "catalog.read": "catalog:view", "catalog.manage": "catalog:manage",
  "catalog.publish_template": "catalog:publish", "document.review": "opportunity_document:review",
};
for (const [command, key] of Object.entries(d149)) {
  assert.ok(MARKET_COMMANDS.includes(command));
  assert.equal(marketCommandService(command), "opportunity");
  assert.equal(marketPermissionKey(command), key);
}
assert.equal(new Set(Object.values(d149)).size, 4);
// The keys can be granted one by one, and no role receives them without a grant.
const rbac = fs.readFileSync(path.join(__dirname, "admin-rbac.ts"), "utf8");
const block = (name) => rbac.slice(rbac.indexOf(name), rbac.indexOf("];", rbac.indexOf(name)));
for (const constant of ["CATALOG_VIEW", "CATALOG_MANAGE", "CATALOG_PUBLISH", "OPPORTUNITY_DOCUMENT_REVIEW"]) {
  assert.ok(block("GRANTABLE_PERMISSION_KEYS").includes(constant), `${constant} must be grantable`);
  assert.ok(!block("SUPER_ADMIN_DAY_ONE_PERMISSIONS").includes(constant), `${constant} must not be a day-one default`);
}
for (const key of Object.values(d149)) assert.ok(rbac.includes(`"${key}"`), `${key} missing from the permission catalog`);
// Resolver level: a stored grant for a key outside the catalog must grant nothing. The shared
// resolver is corrected by TASK 13F; until that is on main this check cannot run here.
const rbacModule = require("./admin-rbac.ts");
if (typeof rbacModule.effectivePermissions === "function") {
  const unknown = ["opportunity:approve", "opportunity:review", "opportunity:reject", "competition:view", "offer:invalidate", "*", "catalog:*"];
  const grants = [...unknown, "catalog:view"].map((permissionKey, i) => ({ grantId: `g${i}`, permissionKey }));
  const result = rbacModule.effectivePermissions({ isSuperAdminSingleton: true, grants });
  const effective = result.permissions;
  for (const key of unknown) assert.equal(effective.includes(key), false, `${key} must grant nothing`);
  assert.equal(result.ineffectiveGrantIds.length, unknown.length);
  assert.ok(effective.includes("catalog:view"));
  for (const key of ["catalog:manage", "catalog:publish", "opportunity_document:review"]) assert.equal(effective.includes(key), false, `${key} needs its own grant`);
  console.log("market-admin-policy: resolver-level unknown-grant check ran");
} else {
  console.log("market-admin-policy: PENDING INTEGRATION - resolver-level unknown-grant check waits for TASK 13F on main");
}

assert.equal(isMarketUuid("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"), true);
for (const bad of ["", "x", "../cancel", "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee/approve", ["aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"], undefined]) {
  assert.equal(isMarketUuid(bad), false);
}

assert.equal(marketReason("  ok then "), "ok then");
for (const bad of ["", "  ", "ab", "x".repeat(2001), 5, null, undefined]) assert.equal(marketReason(bad), null);

assert.equal(marketListQuery({}), "");
assert.equal(marketListQuery({ state: "Pending approval", limit: "25", operatorId: "x", permission: "y" }), "?limit=25&state=Pending+approval");
assert.equal(marketListQuery({ cursor: ["a", "b"], phase: "" }), "?cursor=a");

// Source rules: no marketplace database access from Admin, a dedicated credential, no navigation change.
const lib = (name) => fs.readFileSync(path.join(__dirname, name), "utf8");
const client = lib("market-command-client.ts");
assert.equal(/KYC_COMMAND|hamsu-admin-kyc-command/.test(client), false, "market client must not reuse KYC credentials");
assert.match(client, /MARKET_COMMAND_CLIENT_SECRET_FILE/);
assert.match(client, /\/internal\/marketplace/);
assert.equal(/console\./.test(client), false, "the client never logs");

function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? files(full) : [full];
  });
}
const root = path.join(__dirname, "..");
const marketFiles = [
  ...files(path.join(root, "pages/api/marketplace")),
  ...files(path.join(root, "pages/marketplace")),
  ...files(path.join(root, "components/marketplace")),
  path.join(__dirname, "market-admin.ts"),
  path.join(__dirname, "market-command-client.ts"),
  path.join(__dirname, "use-market-admin.ts"),
];
for (const file of marketFiles) {
  const text = fs.readFileSync(file, "utf8");
  assert.equal(/from "pg"|identity-read-db|\bINSERT INTO\b|\bUPDATE\s+\w+\s+SET\b|\bDELETE FROM\b/.test(text), false, `${file} must not touch business tables`);
}
// Every command route passes the server-side gate before forwarding.
for (const file of files(path.join(root, "pages/api/marketplace")).filter((f) => !f.endsWith("capabilities.ts"))) {
  const text = fs.readFileSync(file, "utf8");
  const gate = text.indexOf("requireMarketCommand(");
  // A document download is relayed by its own audited forwarder.
  const forward = Math.max(text.indexOf("forwardMarketCommand(req"), text.indexOf("forwardMarketContent(req"));
  assert.ok(gate > 0 && forward > gate, `${file} must gate before forwarding`);
  assert.equal(/operatorId|x-admin-/.test(text), false, `${file} must not take operator context from the request`);
}
// The catalog is the only marketplace destination in the Admin navigation (D-149): the other
// screens have no approved key to gate an entry.
assert.deepEqual(lib("admin-nav.ts").match(/"\/marketplace\/[a-z/-]*"/g), ['"/marketplace/catalog"']);

console.log("market-admin-policy.test.cjs: ok");
