/** Outcome of a failed command request, against real sockets. */
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
require("ts-node").register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});
const { answerIsProof, neverSent } = require("./command-delivery.ts");

const listen = (handler) => new Promise((resolve) => {
  const server = http.createServer(handler);
  server.listen(0, "127.0.0.1", () => resolve({ server, url: `http://127.0.0.1:${server.address().port}/` }));
});
const failure = (url, signal = AbortSignal.timeout(5000)) =>
  fetch(url, { method: "POST", body: "{}", signal }).then(() => assert.fail("must not answer"), (err) => err);

(async () => {
  let received = 0;
  // The time runs out once the command has arrived. A fixed 300 ms could end before a busy machine had sent it.
  const timeout = new AbortController();
  const silent = await listen(() => { received += 1; timeout.abort(new DOMException("The time ran out", "TimeoutError")); });
  assert.equal(neverSent(await failure(silent.url, timeout.signal)), false, "a timeout after sending");
  silent.server.closeAllConnections();
  await new Promise((r) => silent.server.close(r));
  assert.equal(neverSent(await failure(silent.url)), true, "nobody listens");

  const broken = await listen((req) => { received += 1; req.socket.destroy(); });
  assert.equal(neverSent(await failure(broken.url)), false, "a connection that broke");
  broken.server.close();
  assert.equal(received, 2, "both services had received the command");
  for (const other of [null, undefined, new Error("x"), { cause: {} }]) assert.equal(neverSent(other), false);
  for (const [status, body, proof] of [
    [200, {}, true], [409, {}, true], [503, { code: "SIGNING_KEYS_STALE" }, true],
    [500, { statusCode: 500, message: "Internal server error" }, false], [502, {}, false], [504, null, false], [307, {}, false],
  ]) assert.equal(answerIsProof(status, body), proof, String(status));
  console.log("command-delivery.test.cjs: ok");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
