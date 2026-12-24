/** What the panel says and allows after a write whose outcome is unknown. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
require("ts-node").register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});
const gate = require("./outcome-gate.ts");
const labels = require("./market-admin-labels.ts");
const { marketFetch } = require("./use-market-admin.ts");
const { panelWriteError, PANEL_OUTCOME_UNKNOWN } = require("./panel-write.ts");
const { classifySmtpTransportFailure, publicSmtpError } = require("./admin-smtp.ts");
const { publicFinnotechError } = require("./finnotech-settings.ts");
const { createVaultKvClient } = require("./vault-kv.ts");

const NOTHING_CHANGED = /تغییری (انجام نشد|اعمال نشد|نکرد)/;
const answer = (status, body) => ({ ok: status < 400, status, json: async () => { if (body === undefined) throw new Error("no JSON"); return body; } });

(async () => {
  // Texts: an unproven failure is never "nothing changed"; a read never speaks about a change.
  for (const [code, status] of [[null, 0], [null, 502], [null, 504], ["NEW_CODE", 500], ["COMMAND_OUTCOME_UNKNOWN", 504]]) {
    assert.ok(labels.isOutcomeUnknown(code, status), `${code} ${status}`);
    assert.doesNotMatch(labels.marketErrorLabel(code, status), NOTHING_CHANGED);
  }
  assert.equal(labels.isOutcomeUnknown("VERSION_CONFLICT", 409), false);
  assert.equal(labels.isOutcomeUnknown("MARKET_COMMAND_UNAVAILABLE", 503), false, "refused before it was sent");
  for (const code of [null, "MARKET_COMMAND_UNAVAILABLE", "COMMAND_OUTCOME_UNKNOWN"]) assert.doesNotMatch(labels.marketReadErrorLabel(code, 503), /تغییر|عملیات/);
  assert.equal(panelWriteError(502, undefined, "refused"), PANEL_OUTCOME_UNKNOWN);
  assert.equal(panelWriteError(400, undefined, "refused"), "refused");
  for (const code of ["VAULT_WRITE_UNCONFIRMED", "VAULT_RESPONSE_INVALID", "something else"]) {
    assert.doesNotMatch(publicFinnotechError(new Error(code)).message, /نکرد|ذخیره نشد/);
  }
  assert.equal(publicSmtpError(new Error("SMTP_SAVE_UNCONFIRMED")).message, PANEL_OUTCOME_UNKNOWN);
  assert.equal(classifySmtpTransportFailure(new Error("Connection closed unexpectedly")), "SMTP_TIMEOUT");
  assert.equal(classifySmtpTransportFailure({ code: "ESOCKET", message: "connect ECONNREFUSED 127.0.0.1:25" }), "SMTP_CONNECTION_FAILED");

  // Marketplace commands: one at a time, and after an unknown outcome none before every reader has read again.
  const realFetch = global.fetch;
  let events = 0;
  global.window = { dispatchEvent: () => { events += 1; }, location: { assign() {} } };
  let sent = 0;
  let next = answer(504, { code: "COMMAND_OUTCOME_UNKNOWN" });
  global.fetch = async () => { sent += 1; return next; };
  const record = {};
  const list = {};
  gate.readStarted(record)();
  gate.readStarted(list)();
  const olderRead = gate.readStarted(list);
  const post = (p = "/x/approve") => marketFetch(p, { method: "POST", body: {} });

  const [first, second] = await Promise.all([post(), post("/x/reject")]);
  assert.equal(sent, 1, "a second command is not sent while one is open");
  assert.equal(second.status, 409);
  assert.doesNotMatch(first.message, NOTHING_CHANGED);
  assert.equal(events, 1, "the page reads again");
  next = answer(200, {});
  assert.equal((await post()).ok, false);
  gate.readStarted(record); // a read that fails
  assert.equal((await post()).ok, false, "a failed read proves nothing");
  assert.ok(gate.awaitsRead(record));
  gate.readStarted(record)();
  olderRead();
  assert.equal((await post()).ok, false, "a read from before the command proves nothing");
  assert.equal(sent, 1);
  gate.readStarted(list)();
  assert.equal((await post()).ok, true, "allowed after the present state was read");
  assert.equal(sent, 2);
  global.fetch = async () => { throw new TypeError("network"); };
  assert.equal((await post()).ok, false);
  assert.ok(gate.commandsHeld(), "a lost connection is unknown as well");
  gate.readerGone(record);
  gate.readerGone(list);
  assert.equal(gate.commandsHeld(), false);

  // Vault: a write that was sent and never answered is not reported as "unavailable".
  global.fetch = realFetch;
  delete global.window;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "outcome-"));
  for (const f of ["role", "secret"]) fs.writeFileSync(path.join(dir, f), "synthetic");
  let writes = 0;
  const vault = http.createServer((req, res) => {
    if (req.url.includes("/auth/")) return res.end(JSON.stringify({ auth: { client_token: "synthetic", lease_duration: 60 } }));
    writes += 1;
    if (writes === 2) return res.writeHead(500).end("{}");
  });
  await new Promise((r) => vault.listen(0, "127.0.0.1", r));
  const kv = createVaultKvClient({ addr: `http://127.0.0.1:${vault.address().port}`, mount: "secret", roleIdFile: path.join(dir, "role"), secretIdFile: path.join(dir, "secret"), timeoutMs: 300 });
  await assert.rejects(kv.write("dev/x", {}, 0), /VAULT_WRITE_UNCONFIRMED/);
  await assert.rejects(kv.write("dev/x", {}, 0), /VAULT_WRITE_UNCONFIRMED/);
  vault.closeAllConnections();
  vault.close();
  fs.rmSync(dir, { recursive: true });
  console.log("unknown-outcome.test.cjs: ok");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
