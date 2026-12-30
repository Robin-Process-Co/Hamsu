/** The client of the malware scanner against a stand-in that answers as clamd does. Runs against dist. */
const assert = require("node:assert/strict");
const { createServer } = require("node:net");
const { test } = require("node:test");
const { clamdHealth, clamdScanner } = require("../dist/index.js");

async function clamd(answers, work) {
  const asked = [];
  const server = createServer((socket) => {
    let seen = Buffer.alloc(0);
    socket.on("error", () => undefined);
    socket.on("data", (data) => {
      seen = Buffer.concat([seen, data]);
      const command = seen.toString("latin1", 0, seen.indexOf(0));
      const complete = command === "zVERSION" || (command === "zINSTREAM" && seen.subarray(-4).equals(Buffer.alloc(4)));
      if (!complete || asked.at(-1)?.socket === socket) return;
      asked.push({ socket, command });
      if (answers[command] !== undefined) socket.end(`${answers[command]}\0`);
    });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  try {
    await work(server.address().port, () => asked.map((a) => a.command));
  } finally {
    for (const { socket } of asked) socket.destroy();
    await new Promise((done) => server.close(done));
  }
}
const version = (at) => `ClamAV 1.5.5/27800/${at.toUTCString().replace(/^(\w+), (\d+) (\w+) (\d+) ([\d:]+) GMT$/, "$1 $3 $2 $5 $4")}`;
const hoursAgo = (hours) => new Date(Math.floor(Date.now() / 1000) * 1000 - hours * 3_600_000);
const file = Buffer.from("synthetic");

test("the age of the signatures is read as UTC", async () => {
  const at = hoursAgo(30);
  await clamd({ zVERSION: version(at) }, async (port) => {
    assert.deepEqual(await clamdHealth("127.0.0.1", port), { engine: "1.5.5", signatureVersion: 27800, signaturesAt: at });
  });
  await clamd({ zVERSION: "ClamAV 1.5.5" }, async (port) => {
    assert.deepEqual(await clamdHealth("127.0.0.1", port), { engine: "1.5.5", signatureVersion: null, signaturesAt: null });
  });
  await clamd({ zVERSION: "COMMAND UNAVAILABLE" }, async (port) => { await assert.rejects(clamdHealth("127.0.0.1", port), /gave no version/); });
});

test("a verdict counts only while the signatures are fresh", async () => {
  for (const [answer, limit, expected] of [
    [version(hoursAgo(5)), 24, "clean"], [version(hoursAgo(25)), 24, "out of date"], ["ClamAV 1.5.5", 24, "out of date"], [version(hoursAgo(9999)), undefined, "clean"],
  ]) {
    await clamd({ zVERSION: answer, zINSTREAM: "stream: OK" }, async (port, asked) => {
      const got = await clamdScanner("127.0.0.1", port, 2000, limit).scan(file).then((v) => (v.clean ? "clean" : "infected"), (err) => err.message);
      assert.match(got, new RegExp(expected));
      assert.equal(asked().includes("zINSTREAM"), expected === "clean", "no file is sent to a scanner that cannot judge it");
    });
  }
});

test("only a clear answer is a verdict", async () => {
  for (const [answer, expected] of [
    ["stream: OK", { clean: true }], ["stream: Synthetic.Test FOUND", { clean: false }], ["stream: Heuristics.Limits.Exceeded.MaxScanTime FOUND", { clean: false }],
    ["INSTREAM size limit exceeded. ERROR", null], ["", null], [undefined, null],
  ]) {
    await clamd({ zINSTREAM: answer }, async (port) => {
      const scan = clamdScanner("127.0.0.1", port, 300).scan(file);
      if (expected) assert.deepEqual(await scan, expected);
      else await assert.rejects(scan);
    });
  }
});
