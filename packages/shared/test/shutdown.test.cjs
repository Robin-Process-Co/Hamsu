/** stopOnSignals with a real process and a real SIGTERM. Runs against dist. */
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { spawn } = require("node:child_process");
const path = require("node:path");

const dist = path.join(__dirname, "..", "dist", "index.js");

/** Starts a child that stops in `stopMs`, signals it as told, and resolves with its exit and output. */
function run(body, signals) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["-e", `const { stopOnSignals } = require(${JSON.stringify(dist)});\n${body}\nsetInterval(() => undefined, 1000);\nconsole.log("ready");`], { stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    let signalled = 0;
    child.stdout.on("data", (chunk) => {
      out += chunk;
      if (!signalled && out.includes("ready")) {
        signalled = Date.now();
        for (const [afterMs, signal] of signals) setTimeout(() => child.kill(signal), afterMs);
      }
    });
    child.on("error", reject);
    child.on("exit", (code, signal) => resolve({ code, signal, out, tookMs: Date.now() - signalled }));
  });
}

test("SIGTERM: the process ends only when the stop has finished, with code 0; further signals do not cut it", { skip: process.platform === "win32" }, async () => {
  const result = await run(
    `stopOnSignals(async () => { console.log("stopping"); await new Promise((r) => setTimeout(r, 800)); console.log("drained"); });`,
    [[0, "SIGTERM"], [150, "SIGTERM"], [300, "SIGINT"]],
  );
  assert.deepEqual([result.code, result.signal], [0, null]);
  assert.equal(result.out.match(/stopping/g).length, 1, "the stop runs once");
  assert.match(result.out, /drained/);
  assert.ok(result.tookMs >= 750, `the process ended after ${result.tookMs} ms`);
});

test("SIGINT is handled the same way; a stop that fails ends the process with code 1 and is reported", { skip: process.platform === "win32" }, async () => {
  const interrupted = await run(`stopOnSignals(async () => { await new Promise((r) => setTimeout(r, 300)); console.log("drained"); });`, [[0, "SIGINT"]]);
  assert.deepEqual([interrupted.code, /drained/.test(interrupted.out)], [0, true]);
  const failed = await run(`stopOnSignals(async () => { throw new Error("the pool did not close"); }, (err) => console.log("reported: " + err.message));`, [[0, "SIGTERM"]]);
  assert.deepEqual([failed.code, /reported: the pool did not close/.test(failed.out)], [1, true]);
});
