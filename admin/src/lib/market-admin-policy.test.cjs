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

// Only the catalogued key is usable; every other command has no key and stays refused.
assert.equal(marketPermissionKey("opportunity.cancel", {}), "opportunity:cancel");
for (const command of MARKET_COMMANDS.filter((c) => c !== "opportunity.cancel")) {
  assert.equal(marketPermissionKey(command, {}), null, command);
}
// An approved key arrives as configuration and must look like a catalog key.
assert.equal(marketPermissionKey("opportunity.approve", { MARKET_COMMAND_KEY_OPPORTUNITY_APPROVE: "opportunity:approve" }), "opportunity:approve");
for (const bad of ["*", "super_admin", "opportunity", "Opportunity:Approve", " ", "a:b c"]) {
  assert.equal(marketPermissionKey("opportunity.approve", { MARKET_COMMAND_KEY_OPPORTUNITY_APPROVE: bad }), null, bad);
}
// Configuration cannot replace the catalogued key of an approved command.
assert.equal(marketPermissionKey("opportunity.cancel", { MARKET_COMMAND_KEY_OPPORTUNITY_CANCEL: "kyc:decide" }), "opportunity:cancel");

assert.equal(marketCommandService("opportunity.reject"), "opportunity");
assert.equal(marketCommandService("offer.invalidate"), "competition");
assert.equal(marketCommandService("competition.view"), "competition");
for (const command of ["catalog.read", "catalog.manage", "catalog.publish_template", "document.review"]) {
  assert.ok(MARKET_COMMANDS.includes(command));
  assert.equal(marketCommandService(command), "opportunity");
  assert.equal(marketPermissionKey(command, {}), null, `${command} has no approved key`);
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
// The marketplace section adds no destination to the Admin navigation.
assert.equal(/\/marketplace\//.test(lib("admin-nav.ts")), false);

console.log("market-admin-policy.test.cjs: ok");
