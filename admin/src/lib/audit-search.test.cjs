/** Audit search: refused filters, the page cursor, and a label and a group for every action code the panel writes. */
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const { register } = require("ts-node");
register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});

const { auditFilterNames, parseAuditSearch } = require("./audit-search.ts");
const { AUDIT_SECTIONS, AUDIT_STATUS_LABELS, auditActionLabel } = require("./audit-labels.ts");
const { MARKET_COMMANDS } = require("./market-admin-policy.ts");

const ID = "00000000-0000-4000-8000-000000000001";
const AT = "2026-12-30T08:00:00.123456Z";
assert.deepEqual(parseAuditSearch({}), { range: "7", section: null, status: null, text: null, before: null, limit: 25 });
assert.deepEqual(
  parseAuditSearch({ range: "all", section: "identity", status: "denied", q: ` ${ID} `, cursor: `${AT}_${ID}`, limit: "10" }),
  { range: "all", section: "identity", status: "denied", text: ID, before: { at: AT, id: ID }, limit: 10 },
);
for (const bad of [
  { range: "8" }, { range: ["7", "30"] }, { section: "constructor" }, { section: "x" }, { status: "ok" }, { status: "toString" },
  { q: "x".repeat(201) }, { cursor: AT }, { cursor: `${AT}_${"-".repeat(36)}` }, { cursor: `2026-13-45T99:00:00.000000Z_${ID}` },
  { limit: "0" }, { limit: "101" }, { limit: "1.5" }, { limit: "many" },
]) {
  assert.throws(() => parseAuditSearch(bad), { code: "VALIDATION" }, JSON.stringify(bad));
}
// The record of a read names its filters and never repeats what was searched for.
const names = auditFilterNames(parseAuditSearch({ q: "someone", status: "denied" }));
assert.deepEqual(names, ["range:7", "status", "text"]);

// Codes written with a fixed text, and the commands whose code is composed.
function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}
const codes = new Set(MARKET_COMMANDS.map((command) => `admin.marketplace.${command}`));
for (const name of ["activate_representative", "deactivate_representative", "request_new_video", "repeat_identity_inquiry"]) codes.add(`admin.kyc.case.${name}`);
for (const dir of ["lib", "pages/api"]) {
  for (const file of files(path.join(__dirname, "..", dir)).filter((f) => f.endsWith(".ts") && !f.endsWith("audit-labels.ts"))) {
    const text = fs.readFileSync(file, "utf8");
    for (const [, code] of text.matchAll(/"(admin\.[a-z_]+(?:\.[a-z_-]+)*)"/g)) codes.add(code);
    for (const [, action] of text.matchAll(/requireConfigAccess\(req, res, [A-Z_]+, "[A-Z]+", "([a-z._]+)"\)/g)) codes.add(`admin.config.${action}`);
  }
}
assert.ok(codes.size > 45, `expected the panel's codes, found ${codes.size}`);
for (const code of codes) {
  assert.ok(auditActionLabel(code), `no label for ${code}`);
  assert.equal(Object.values(AUDIT_SECTIONS).filter((s) => s.prefixes.some((p) => code.startsWith(p))).length, 1, `one group for ${code}`);
}
assert.equal(auditActionLabel("admin.login.denied"), auditActionLabel("admin.login"));
assert.equal(auditActionLabel("admin.something.new"), null);
assert.equal(auditActionLabel("constructor"), null);
// Every status that the writer accepts can be filtered and named.
const writer = fs.readFileSync(path.join(__dirname, "admin-audit.ts"), "utf8");
const statuses = [...writer.match(/status: ("[a-z]+"(?: \| "[a-z]+")*);/)[1].matchAll(/"([a-z]+)"/g)].map((m) => m[1]);
assert.deepEqual(Object.keys(AUDIT_STATUS_LABELS).sort(), statuses.sort());

console.log("audit-search.test.cjs: ok");
