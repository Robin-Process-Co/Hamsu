/** Reading and warnings of the malware scan page (D-206). */
const assert = require("assert");
const path = require("path");
const { register } = require("ts-node");
register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});
const { parseScanStatus, scanAlerts, signatureAgeHours } = require("./scan-status.ts");

const good = {
  checkedAt: "2026-12-30T12:00:00.000Z", accepting: true, oldestWaitingAt: null,
  scanner: { condition: "ready", engine: "1.5.5", signatureVersion: 27800, signaturesAt: "2026-12-29T08:30:00.000Z", maxSignatureAgeHours: 72 },
  files: { pending: 0, failed: 0, clean: 4, infected: 0 },
};
const scanner = (part) => ({ ...good, scanner: { ...good.scanner, ...part } });
const files = (part) => ({ ...good, files: { ...good.files, ...part } });
const ids = (status) => scanAlerts(parseScanStatus(status)).map((a) => `${a.tone}:${a.id}`);

assert.deepEqual(parseScanStatus({ ...good, extra: "x", files: { ...good.files, name: "x" } }), good, "only the known fields");
for (const wrong of [
  null, {}, { ...good, files: undefined }, files({ infected: undefined }), files({ pending: -1 }), files({ clean: "4" }),
  scanner({ condition: "fine" }), scanner({ signaturesAt: "yesterday" }), { ...good, accepting: "yes" }, { ...good, checkedAt: null },
]) assert.equal(parseScanStatus(wrong), null, JSON.stringify(wrong));

assert.equal(signatureAgeHours(good), 27);
assert.equal(signatureAgeHours(scanner({ signaturesAt: null })), null);

assert.deepEqual(ids(good), []);
assert.deepEqual(ids(files({ infected: 3 })), [], "a refused file is no fault");
assert.deepEqual(ids(scanner({ condition: "not_configured" })), ["warning:not_configured"]);
assert.deepEqual(ids(scanner({ condition: "unreachable" })), ["error:unreachable"]);
assert.deepEqual(ids({ ...scanner({ condition: "outdated" }), files: { ...good.files, failed: 2, infected: 1 } }), ["error:outdated", "warning:failed"]);
assert.match(scanAlerts(scanner({ condition: "outdated" }))[0].text, /۷۲ ساعت/);
assert.match(scanAlerts(scanner({ condition: "outdated", signaturesAt: null }))[0].text, /معلوم نیست/);
console.log("scan-status.test.cjs: ok");
