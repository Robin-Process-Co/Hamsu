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

// Only catalogued keys are usable (D-075, D-149, D-191, D-192); every other command has no key and stays refused.
assert.equal(marketPermissionKey("opportunity.cancel"), "opportunity:cancel");
assert.equal(marketPermissionKey("opportunity.review"), "opportunity:review");
assert.equal(marketPermissionKey("competition.view"), "competition:monitor");
const CATALOGUED = ["opportunity.review", "competition.view", "opportunity.cancel", "catalog.read", "catalog.manage", "catalog.publish_template", "document.review",
  "result_confirmation.view", "result_confirmation.review", "result_confirmation.extend"];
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
// D-323: three separate keys; closing a case has no key here until what follows it is decided.
for (const name of ["view", "review", "extend"]) assert.equal(marketPermissionKey(`result_confirmation.${name}`), `result_confirmation:${name}`);
assert.equal(marketPermissionKey("result_confirmation.cancel"), null);
for (const command of MARKET_COMMANDS.filter((c) => c.startsWith("result_confirmation."))) assert.equal(marketCommandService(command), "competition", command);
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
// Resolver level, against the shared catalog on main (TASK 13F owns it; nothing is re-implemented here).
const rbacModule = require("./admin-rbac.ts");
const holds = (isSuperAdminSingleton, keys) => {
  const grants = keys.map((permissionKey, i) => ({ grantId: `g${i}`, permissionKey }));
  return rbacModule.effectivePermissions({ isSuperAdminSingleton, grants });
};
const marketKeys = MARKET_COMMANDS.map((c) => marketPermissionKey(c)).filter(Boolean);
assert.deepEqual([...new Set(marketKeys)].sort(), ["catalog:manage", "catalog:publish", "catalog:view", "competition:monitor", "opportunity:cancel", "opportunity:review", "opportunity_document:review",
  "result_confirmation:extend", "result_confirmation:review", "result_confirmation:view"]);
// Every key the marketplace asks about is one a valid explicit grant can carry.
for (const key of marketKeys) assert.equal(rbacModule.classifyPermission(key), "delegable", key);
// opportunity:cancel (D-075): default for the Super Admin, a grant for anyone else, nothing without or after one.
assert.ok(holds(true, []).permissions.includes("opportunity:cancel"), "default");
assert.ok(holds(false, ["opportunity:cancel"]).permissions.includes("opportunity:cancel"), "explicit grant");
assert.equal(holds(false, []).permissions.includes("opportunity:cancel"), false, "denied without a grant");
assert.equal(holds(false, ["catalog:view"]).permissions.includes("opportunity:cancel"), false, "another key is not this one");
// A revoked row is not an active grant: the resolver reads active rows only, so it is the "without a grant" case.
const rbacSource = fs.readFileSync(path.join(__dirname, "admin-rbac.ts"), "utf8");
const resolver = rbacSource.slice(rbacSource.indexOf("export async function resolveAdminPermissions"), rbacSource.indexOf("export async function sessionHasPermission"));
assert.ok(/FROM admin_permission_grant[\s\S]*revoked_at IS NULL/.test(resolver), "the resolver reads active grants only");
assert.ok(resolver.includes("effectivePermissions("), "the resolver applies the catalog");
// D-149: each key needs its own grant. D-189: the Super Admin holds them without one.
for (const key of Object.values(d149)) {
  assert.equal(holds(true, []).permissions.includes(key), true, `${key} is held by the Super Admin`);
  assert.equal(holds(false, []).permissions.includes(key), false, `${key} is no default of anyone else`);
  const one = holds(false, [key]).permissions;
  assert.ok(one.includes(key), `${key} by explicit grant`);
  for (const other of Object.values(d149).filter((k) => k !== key)) assert.equal(one.includes(other), false, `${key} does not imply ${other}`);
  assert.equal(rbacModule.hasGrantInterface(key), true, `${key} can be granted from the permissions page`);
}
// D-191, D-192, D-323: held by the Super Admin, by nobody else without a grant, and each brings nothing else.
for (const key of ["opportunity:review", "competition:monitor", "result_confirmation:view", "result_confirmation:review", "result_confirmation:extend"]) {
  assert.ok(holds(true, []).permissions.includes(key), key);
  assert.deepEqual(holds(false, []).permissions, []);
  assert.deepEqual(holds(false, [key]).permissions, [key]);
  assert.equal(rbacModule.hasGrantInterface(key), false, `${key} is not on the permissions page`);
}
// The closed commands: no key in the marketplace, and their names grant nothing when stored.
const unresolvedNames = ["opportunity:approve", "opportunity:reject", "competition:view", "offer:invalidate", "result_confirmation:cancel"];
const stored = holds(false, [...unresolvedNames, "*", "catalog:*", "super_admin", "Catalog:View", "catalog:view "]);
for (const key of [...unresolvedNames, "*", "catalog:*", "super_admin", "Catalog:View", "catalog:view "]) {
  assert.equal(stored.permissions.includes(key), false, `${key} must grant nothing`);
  assert.equal(rbacModule.explicitGrantAllowed(key), false, key);
}
assert.equal(stored.ineffective.length, 10);
for (const key of unresolvedNames) assert.equal(holds(true, [key]).permissions.includes(key), false, `${key}: the Super Admin neither`);
for (const key of unresolvedNames) assert.equal(rbacModule.isApprovedPermission(key), false, key);
assert.deepEqual(stored.permissions, [], "a misspelled key is not the key");

assert.equal(isMarketUuid("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"), true);
for (const bad of ["", "x", "../cancel", "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee/approve", ["aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"], undefined]) {
  assert.equal(isMarketUuid(bad), false);
}

assert.equal(marketReason("  ok then "), "ok then");
for (const bad of ["", "  ", "ab", "x".repeat(2001), 5, null, undefined]) assert.equal(marketReason(bad), null);

assert.equal(marketListQuery({}), "");
assert.equal(marketListQuery({ state: "Pending approval", limit: "25", operatorId: "x", permission: "y" }), "?limit=25&state=Pending+approval");
assert.equal(marketListQuery({ cursor: ["a", "b"], phase: "" }), "?cursor=a");
assert.equal(marketListQuery({ attention: "unactivated_past_end" }), "?attention=unactivated_past_end");

// Source rules: no marketplace database access from Admin, a dedicated credential, no navigation change.
const lib = (name) => fs.readFileSync(path.join(__dirname, name), "utf8");
const client = lib("market-command-client.ts");
assert.equal(/KYC_COMMAND|hamsu-admin-kyc-command/.test(client), false, "market client must not reuse KYC credentials");
assert.match(client, /MARKET_COMMAND_CLIENT_SECRET_FILE/);
assert.match(client, /\/internal\/marketplace/);
assert.equal(/console\./.test(client), false, "the client never logs");
// No command client names the operator (D-161): the services take it from the operator token.
for (const name of ["market-command-client.ts", "kyc-command-client.ts", "support-api.ts", "operator-token.ts"]) {
  assert.equal(/operatorId|x-admin-operator-id/.test(lib(name)), false, `${name} must not state an operator`);
}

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
const deadLetterRoutes = files(path.join(root, "pages/api/marketplace/dead-letters"));
for (const file of files(path.join(root, "pages/api/marketplace")).filter((f) => !f.endsWith("capabilities.ts") && !deadLetterRoutes.includes(f))) {
  const text = fs.readFileSync(file, "utf8");
  const gate = text.indexOf("requireMarketCommand(");
  // A document download is relayed by its own audited forwarder.
  const forward = Math.max(text.indexOf("forwardMarketCommand(req"), text.indexOf("forwardMarketContent(req"));
  assert.ok(gate > 0 && forward > gate, `${file} must gate before forwarding`);
  assert.equal(/operatorId|x-admin-/.test(text), false, `${file} must not take operator context from the request`);
}
// The dead letters are for the Super Admin and not for a permission key, so their gate is another one. A route there only
// names its handler, and every handler that sends something passes that gate first. dead-letters-api.test.cjs calls them.
const deadLetterApi = lib("dead-letters-api.ts");
const deadLetterHandlers = deadLetterApi.split(/^(?=(?:export )?(?:async )?(?:function|const) )/m).filter((part) => /forwardForSuperAdmin\(|dispatchMarketCommand\(/.test(part));
assert.equal(deadLetterHandlers.length, 3, "the reads, the request and the confirmation");
for (const part of deadLetterHandlers) {
  assert.match(part, /const session = await requireSuperAdmin\(req, res,[^;]*;\s*if \(!session\) return;[\s\S]*forwardForSuperAdmin\(req, res, session,/, "the gate comes first");
  assert.equal(/(?:forwardForSuperAdmin|dispatchMarketCommand)\(/.test(part.split("requireSuperAdmin(")[0]), false, "nothing is sent before the gate");
}
// Every call to a service stands inside the audited forwarder: an extra one beside it would leave no record.
assert.equal(deadLetterApi.match(/dispatchMarketCommand\(/g).length, 3);
assert.equal(deadLetterApi.match(/call: \(requestId\) => dispatchMarketCommand\(\{/g).length, 3);
assert.equal(deadLetterRoutes.length, 3);
for (const file of deadLetterRoutes) {
  const text = fs.readFileSync(file, "utf8");
  const [, handler] = /\): Promise<void> \{\s*return (handleDeadLetter\w*)\(req, res\);\s*\}\s*$/.exec(text) ?? [];
  assert.ok(handler && new RegExp(`import \\{ ${handler} \\} from "[./]*lib/dead-letters-api"`).test(text), `${file} must only call its gated handler`);
  assert.equal(/operatorId|x-admin-|fetch\(|dispatch|forward/.test(text), false, `${file} must not send anything itself`);
}
// Each marketplace destination is gated by the key its own read needs.
assert.deepEqual(lib("admin-nav.ts").match(/"\/marketplace\/[a-z/-]*"/g), ['"/marketplace/opportunities"', '"/marketplace/competitions"', '"/marketplace/result-confirmations"', '"/marketplace/catalog"']);

console.log("market-admin-policy.test.cjs: ok");
