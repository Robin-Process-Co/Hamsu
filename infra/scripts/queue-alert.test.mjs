/** What is mailed and when, with synthetic looks; then one real mail through the sender of notification-service. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer as http } from "node:http";
import { createServer as tcp } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { decide, look, waitAfter } from "./queue-alert.mjs";

const NOW = Date.parse("2030-01-10T12:00:00Z");
const MINUTE = 60_000;
const quiet = { day: "2030-01-10", open: {} };
const DEAD = "dead_letters:contract.allocations.dlq";
const dead = (n) => ({ failures: [DEAD], counts: { "contract.allocations.dlq": n } });
const none = { failures: [], counts: {} };
const down = { failures: ["broker_unreachable"], counts: {} };

test("the first look and the first one of each day write a mail, the others none", () => {
  const first = decide({}, none, NOW);
  assert.match(first.mail.subject, /all in order/);
  assert.equal(decide(first.sent, none, NOW + 5 * MINUTE).mail, null);
  assert.equal(decide(first.sent, none, Date.parse("2030-01-11T05:29:00Z")).mail, null);
  assert.match(decide(first.sent, none, Date.parse("2030-01-11T05:30:00Z")).mail.subject, /all in order/);
});

test("a dead-lettered message is mailed at once, again when more arrive, and not in between", () => {
  const one = decide(quiet, dead(1), NOW);
  assert.match(one.mail.subject, /action needed/);
  assert.match(one.mail.text, /contract\.allocations\.dlq: 1 message/);
  assert.equal(decide(one.sent, dead(1), NOW).mail, null);
  const two = decide(one.sent, dead(2), NOW);
  assert.match(two.mail.text, /: 2 message/);
  const fewer = decide(two.sent, dead(1), NOW);
  assert.equal(fewer.mail, null);
  assert.match(decide(fewer.sent, dead(2), NOW).mail.text, /: 2 message/);
  const over = decide(two.sent, none, NOW);
  assert.match(over.mail.subject, /has ended/);
  assert.match(over.mail.text, /is empty again/);
  assert.deepEqual(over.sent.open, {});
});

test("an interruption as short as a release is not mailed, a longer one is, and its end too", () => {
  let state = quiet;
  for (let i = 0; i < 2; i += 1) {
    const step = decide(state, down, NOW);
    assert.equal(step.mail, null);
    state = step.sent;
  }
  assert.equal(decide(state, none, NOW).mail, null);
  const third = decide(state, down, NOW);
  assert.match(third.mail.text, /broker cannot be read/);
  assert.match(decide(third.sent, none, NOW).mail.subject, /has ended/);
});

test("while the broker cannot be read, a dead letter is not reported as over", () => {
  const reported = decide(quiet, dead(3), NOW).sent;
  const blind = decide(reported, down, NOW);
  assert.equal(blind.mail, null);
  assert.equal(blind.sent.open[DEAD].reported, true);
  const daily = decide(blind.sent, down, NOW + 24 * 60 * MINUTE);
  assert.match(daily.mail.subject, /problems are open/);
  assert.match(daily.mail.text, /contract\.allocations\.dlq: 3 message/);
});

test("a mail that was not accepted is tried again, later each time; the end of a problem is not lost", async () => {
  const mails = [];
  let outcome = "refused";
  const step = (state, result, now) => look({
    state, result, now, to: "ops@example.test", log: () => {},
    send: async (mail) => { mails.push(mail); return { outcome, errorCode: "SMTP_550" }; },
  });
  const failed = await step(quiet, dead(1), NOW);
  assert.equal(failed.open[DEAD].reported, false);
  await step(failed, dead(1), NOW + 4 * MINUTE);
  assert.equal(mails.length, 1);
  const again = await step(failed, dead(1), NOW + 5 * MINUTE);
  assert.equal(mails.length, 2);
  assert.ok(again.notBefore - NOW > failed.notBefore - NOW);
  assert.equal(waitAfter(20), 60 * MINUTE);
  outcome = "accepted";
  const sent = await step(again, dead(1), again.notBefore);
  assert.deepEqual([sent.open[DEAD].reported, sent.notBefore], [true, undefined]);
  outcome = "unknown";
  const unsaid = await step(sent, none, again.notBefore);
  assert.equal(unsaid.open[DEAD].reported, true);
  outcome = "accepted";
  assert.deepEqual((await step(unsaid, none, unsaid.notBefore)).open, {});
  assert.match(mails.at(-1).subject, /has ended/);
});

test("an unaccepted mail hides neither a later message nor one that was gone before the next try", () => {
  const three = decide(quiet, dead(3), NOW).sent;
  const emptied = decide(three, none, NOW).kept;
  assert.match(decide(emptied, dead(1), NOW).mail.text, /: 1 message/);
  const unsaid = decide(quiet, dead(1), NOW).kept;
  const over = decide(unsaid, none, NOW);
  assert.match(over.mail.text, /is empty again/);
  assert.deepEqual(over.sent.open, {});
});

test("the daily mail does not call it all in order while an interruption has just begun", () => {
  const daily = decide({ day: "2030-01-09", open: {} }, down, NOW);
  assert.match(daily.mail.subject, /problems are open/);
  assert.match(daily.mail.text, /perhaps short/);
  assert.equal(daily.sent.open.broker_unreachable.reported, false);
});

test("without a recipient nothing is mailed and nothing counts as reported", async () => {
  const lines = [];
  const state = await look({ state: quiet, result: dead(1), to: "", now: NOW, log: (l) => lines.push(l), send: () => assert.fail("sent") });
  assert.equal(state.open[DEAD].reported, false);
  assert.match(lines[0], /mail=no_recipient/);
});

test("the process reads broker and service, mails through the compiled sender, and prints no recipient", async () => {
  const listen = (server) => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
  const api = http((req, res) => {
    const body = req.url.startsWith("/api/queues")
      ? [{ name: "notification.config-sync", messages: 0, consumers: 1 }, { name: "notification.config-sync.dlq", messages: 0 }, { name: "a.dlq", messages: 4 }]
      : { consumerConnected: true, deliveryHeartbeatAgeSeconds: 1, dueDeliveries: 0, oldestDueSeconds: null, unknownDeliveries: 0, marketConsumerConnected: null };
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(body));
  });
  let mail = "";
  let received;
  const arrived = new Promise((resolve) => { received = resolve; });
  const smtp = tcp((socket) => {
    let data = false;
    socket.on("error", () => {});
    socket.write("220 test\r\n");
    socket.on("data", (chunk) => {
      const text = chunk.toString();
      mail += text;
      if (data) {
        if (!mail.endsWith("\r\n.\r\n")) return;
        data = false;
        socket.write("250 ok\r\n");
        received();
      } else if (/^DATA/i.test(text)) { data = true; socket.write("354 go\r\n"); } else if (/^QUIT/i.test(text)) socket.end("221 bye\r\n");
      else socket.write("250 ok\r\n");
    });
  });
  const [apiPort, smtpPort] = [await listen(api), await listen(smtp)];
  const stateFile = join(mkdtempSync(join(tmpdir(), "alert-")), "state.json");
  const start = (...args) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL("./queue-alert.mjs", import.meta.url)), ...args], {
      env: {
        PATH: process.env.PATH, OPS_ALERT_EMAIL: "ops-private@example.test", ALERT_STATE_FILE: stateFile,
        ALERT_MAIL_MODULE: "../../services/notification-service/dist/delivery/email.js",
        MONITOR_SERVICE_URL: `http://127.0.0.1:${apiPort}`, MONITOR_BROKER_URL: `http://127.0.0.1:${apiPort}`,
        MONITOR_BROKER_USER: "u", MONITOR_BROKER_PASSWORD: "p", SMTP_HOST: "127.0.0.1", SMTP_PORT: String(smtpPort), SMTP_FROM: "from@example.test",
      },
    });
    const run = { child, out: "" };
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (c) => { run.out += c; });
    run.ended = new Promise((resolve) => child.on("close", resolve));
    return run;
  };
  const check = start("--check");
  assert.equal(await check.ended, 0, check.out);
  assert.equal(check.out.trim(), "alert: broker=yes service=yes mail=configured recipient=set");
  assert.equal(mail, "");

  const run = start();
  const timeout = setTimeout(() => run.child.kill("SIGKILL"), 20_000);
  await Promise.race([arrived, run.ended.then(() => assert.fail(run.out))]);
  for (let i = 0; i < 50 && !run.out.includes("mail=accepted"); i += 1) await new Promise((r) => setTimeout(r, 100));
  await new Promise((r) => setTimeout(r, 200));
  run.child.kill("SIGTERM");
  await run.ended;
  clearTimeout(timeout);
  api.close(); smtp.close();
  assert.match(mail, /RCPT TO:<ops-private@example\.test>/);
  assert.match(mail, /Dead-letter queue a\.dlq: 4 message/);
  assert.match(run.out, /mail=accepted/);
  assert.doesNotMatch(run.out + check.out, /ops-private/);
  assert.equal(JSON.parse(readFileSync(stateFile, "utf8")).open["dead_letters:a.dlq"].reported, true);
});
