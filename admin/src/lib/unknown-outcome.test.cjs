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
const command = require("./admin-command.ts");
const { commandOutcome } = require("./command-outcome.ts");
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
    assert.equal(commandOutcome(status, code), "unknown", `${code} ${status}`);
    assert.doesNotMatch(labels.marketErrorLabel(code, status), NOTHING_CHANGED);
  }
  assert.equal(commandOutcome(409, "VERSION_CONFLICT"), "refused");
  assert.equal(commandOutcome(503, "MARKET_COMMAND_UNAVAILABLE"), "refused", "refused before it was sent");
  for (const code of [null, "MARKET_COMMAND_UNAVAILABLE", "COMMAND_OUTCOME_UNKNOWN"]) assert.doesNotMatch(labels.marketReadErrorLabel(code, 503), /تغییر|عملیات/);
  assert.equal(panelWriteError(502, undefined, "refused"), PANEL_OUTCOME_UNKNOWN);
  assert.equal(panelWriteError(400, undefined, "refused"), "refused");
  for (const code of ["VAULT_WRITE_UNCONFIRMED", "VAULT_RESPONSE_INVALID", "something else"]) {
    assert.doesNotMatch(publicFinnotechError(new Error(code)).message, /نکرد|ذخیره نشد/);
  }
  assert.equal(publicSmtpError(new Error("SMTP_SAVE_UNCONFIRMED")).message, PANEL_OUTCOME_UNKNOWN);
  assert.equal(classifySmtpTransportFailure(new Error("Connection closed unexpectedly")), "SMTP_TIMEOUT");
  assert.equal(classifySmtpTransportFailure({ code: "ESOCKET", message: "connect ECONNREFUSED 127.0.0.1:25" }), "SMTP_CONNECTION_FAILED");

  // Commands: one at a time, and after an unknown outcome none before every reader of the page has
  // read again and the operator has confirmed the review. Leaving the page does not end that.
  const realFetch = global.fetch;
  const location = { pathname: "/x", assigned: [], replaced: [], assign(to) { this.assigned.push(to); }, replace(to) { this.replaced.push(to); } };
  global.window = { location };
  let sent = 0;
  let next = answer(504, { code: "COMMAND_OUTCOME_UNKNOWN" });
  let session = 200;
  global.fetch = async (url) => {
    if (url === "/api/auth/me") return answer(session, {});
    sent += 1;
    return next;
  };
  const settled = () => new Promise((r) => setTimeout(r, 0));
  const post = (p = "/x/approve") => marketFetch(p, { method: "POST", body: {} });
  const phase = () => command.currentHold().phase;
  /** Two readers of the page. Each read waits until the test answers it. */
  const reads = [];
  const reader = () => new Promise((r) => reads.push(r));
  const answerReads = async (...results) => { for (const r of results) reads.shift()(r); await settled(); };
  const removeRecord = command.addRefresher(reader);
  const removeList = command.addRefresher(reader);

  const [first, second, third] = await Promise.all([post(), post("/x/reject"), post()]);
  assert.equal(sent, 1, "a second command is not sent while one is open");
  assert.equal(second.status, 409);
  assert.equal(third.status, 409, "nor a repeated click");
  assert.doesNotMatch(first.message, NOTHING_CHANGED);
  assert.equal(reads.length, 2, "the page reads again by itself");
  next = answer(200, {});
  assert.equal((await post()).ok, false, "not while the reads are open");
  await answerReads(true, false);
  assert.equal(phase(), "unknown", "one failed read proves nothing");
  assert.equal(command.currentHold().failed, true);
  assert.equal((await post()).ok, false);
  const again = command.refreshHeldPage();
  await answerReads(true, true);
  await again;
  assert.equal(phase(), "review");
  assert.equal((await post()).ok, false, "not before the operator's confirmation");
  assert.equal(sent, 1, "nothing was repeated by itself");
  command.clearHold();
  assert.equal((await post()).ok, true, "allowed after the present state was read and confirmed");
  assert.equal(sent, 2);

  // A lost connection is unknown too. Leaving the page, or reading another one, proves nothing about it.
  global.fetch = async (url) => { if (url === "/api/auth/me") return answer(session, {}); sent += 1; throw new TypeError("network"); };
  assert.equal((await post()).ok, false);
  await answerReads(true, true);
  assert.equal(phase(), "review");
  command.leaveHeldPage();
  location.pathname = "/other";
  assert.equal(phase(), "unknown");
  assert.equal((await post()).ok, false, "another page or form does not lift the hold");
  await command.refreshHeldPage();
  assert.equal(reads.length, 0, "another page cannot show what became of the command");
  assert.equal(phase(), "unknown");
  command.holdSignedOut();
  await command.refreshHeldPage();
  assert.equal(phase(), "unknown", "a new sign-in does not lift it either");
  location.pathname = "/x";
  const back = command.refreshHeldPage();
  await answerReads(true, true);
  await back;
  assert.equal(phase(), "review");
  command.clearHold();
  assert.equal(sent, 3);

  // A redirect is not followed and proves nothing.
  let options;
  global.fetch = async (_url, init) => { options = init; return { ok: false, status: 0, type: "opaqueredirect", json: async () => { throw new Error("no body"); } }; };
  await post();
  assert.equal(options.redirect, "manual");
  assert.equal(phase(), "unknown");
  await answerReads(true, true);
  command.clearHold();

  // Ordinary expiry keeps the page; an operator the identity provider refused loses it.
  global.fetch = async (url) => (url === "/api/auth/me" ? answer(session, {}) : next);
  session = 401;
  next = answer(401, { code: "UNAUTHORIZED" });
  await post();
  assert.equal(phase(), "signed_out");
  command.clearHold();
  next = answer(401, { code: "OPERATOR_TOKEN_INVALID" });
  await post();
  assert.equal(phase(), "none");
  assert.deepEqual(location.replaced, ["/login?session=refused"]);
  session = 200;
  assert.equal((await post()).ok, false, "a service that refuses the token does not end a valid session");
  assert.equal(phase(), "none");
  assert.equal(location.replaced.length, 1);
  removeRecord();
  removeList();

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
