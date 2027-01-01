/** SIMULATED: a local fake of the answers in the Magfa guide. No call leaves the process. */
import { strict as assert } from "assert";
import { randomBytes } from "crypto";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { test } from "../harness";
import { createMagfaSms, magfaUid } from "../../src/delivery/magfa";

const password = randomBytes(12).toString("hex");
const file = join(mkdtempSync(join(tmpdir(), "magfa-")), "settings.json");
writeFileSync(file, JSON.stringify({ domain: "fake-domain", username: "fake-user", password }));
const senderLine = async () => "3000000000";
const message = { to: "+989000000000", subject: null, text: "sample", messageKey: "key-1" };

type Call = { url: string; method: string; body: string };
/** Runs `fn` with the adapter enabled and a fake that answers by path. */
async function withFake(
  answer: (path: string) => string | Error | [number, string],
  fn: (adapter: ReturnType<typeof createMagfaSms>, calls: Call[]) => Promise<void>,
): Promise<void> {
  const calls: Call[] = [];
  const fake = (async (url: string, init: RequestInit) => {
    calls.push({ url, method: String(init.method), body: String(init.body ?? "") });
    const result = answer(url.split("/sms/v2/")[1]);
    if (result instanceof Error) throw result;
    return Array.isArray(result) ? new Response(result[1], { status: result[0] }) : new Response(result);
  }) as unknown as typeof fetch;
  process.env.MAGFA_SMS_ENABLED = "true";
  process.env.MAGFA_SETTINGS_FILE = file;
  try {
    await fn(createMagfaSms(fake, senderLine), calls);
  } finally {
    delete process.env.MAGFA_SMS_ENABLED;
    delete process.env.MAGFA_SETTINGS_FILE;
  }
}
const sent = (status: number, message?: string) =>
  `{"status":${status},"messages":[${message ?? ""}]}`;

test("magfa: off by default, and no request is made", async () => {
  let called = false;
  const adapter = createMagfaSms((async () => { called = true; return new Response("{}"); }) as unknown as typeof fetch);
  assert.deepEqual(await adapter.send(message), { outcome: "unavailable", errorCode: "SMS_PROVIDER_NOT_CONFIGURED" });
  assert.equal(called, false);
});

test("magfa: accepted keeps the whole message id and sends a stable uid", () =>
  withFake(() => sent(0, '{"status":0,"id":9007199254740993}'), async (adapter, calls) => {
    assert.deepEqual(await adapter.send(message), { outcome: "accepted", providerMessageId: "9007199254740993" });
    const body = JSON.parse(calls[0].body);
    assert.deepEqual(body.uids, [magfaUid("key-1")]);
    assert.ok(Number.isSafeInteger(body.uids[0]));
    assert.equal(calls[0].method, "POST");
  }));

test("magfa: a definite error is refused; code 15, a lost answer and a timeout are unknown", async () => {
  const cases: Array<[string | Error | [number, string], string, string]> = [
    [[500, sent(19)], "unknown", "MAGFA_NO_ANSWER"],
    [[503, sent(0, '{"status":1}')], "unknown", "MAGFA_NO_ANSWER"],
    [[401, sent(18)], "refused", "MAGFA_18"],
    [sent(999), "unknown", "MAGFA_999"],
    [sent(0, '{"status":24}'), "unknown", "MAGFA_24"],
    [sent(19), "refused", "MAGFA_19"],
    [sent(0, '{"status":1}'), "refused", "MAGFA_1"],
    [sent(23), "refused", "MAGFA_23"],
    [sent(15), "unknown", "MAGFA_15"],
    [sent(0), "unknown", "MAGFA_NO_RESULT"],
    [sent(0, '{"status":0}'), "unknown", "MAGFA_NO_MESSAGE_ID"],
    ["<html>", "unknown", "MAGFA_NO_ANSWER"],
    [new Error(`timeout ${password} ${message.to}`), "unknown", "MAGFA_NO_ANSWER"],
    [Object.assign(new Error("x"), { cause: { code: "ECONNREFUSED" } }), "refused", "MAGFA_UNREACHABLE"],
  ];
  for (const [answer, outcome, errorCode] of cases) {
    await withFake(() => answer, async (adapter, calls) => {
      assert.deepEqual(await adapter.send(message), { outcome, errorCode });
      assert.equal(calls.length, 1);
    });
  }
});

test("magfa: a lost send is found by uid and never resent; not found stays unknown", async () => {
  await withFake(
    (path) => path.startsWith("mid/") ? '{"status":0,"mid":42}' : '{"status":0,"dlrs":[{"mid":42,"status":1}]}',
    async (adapter, calls) => {
      assert.deepEqual(await adapter.report!({ providerMessageId: null, messageKey: "key-1" }), { state: "delivered" });
      assert.ok(calls.every((c) => c.method === "GET"));
    },
  );
  await withFake(() => '{"status":0,"mid":-1}', async (adapter, calls) => {
    assert.deepEqual(await adapter.report!({ providerMessageId: null, messageKey: "key-1" }), { state: "unknown" });
    assert.equal(calls.length, 1);
  });
});

test("magfa: each delivery status maps to one state", async () => {
  for (const [status, state] of [[1, "delivered"], [2, "failed"], [16, "failed"], [8, "submitted"], [0, "submitted"], [-1, "unknown"]]) {
    await withFake(() => `{"status":0,"dlrs":[{"mid":7,"status":${status}}]}`, async (adapter) => {
      assert.deepEqual(await adapter.report!({ providerMessageId: "7", messageKey: "key-1" }), { state });
    });
  }
});

test("magfa: balance reads only, and keeps every digit", () =>
  withFake(() => '{"status":0,"balance":9007199254740993}', async (adapter, calls) => {
    assert.deepEqual(await adapter.balance(), { ok: true, balance: "9007199254740993" });
    assert.deepEqual(calls.map((c) => [c.method, c.url.split("/sms/v2/")[1]]), [["GET", "balance"]]);
  }));

test("magfa: without a sender line or with sending off, no request is made", async () => {
  let calls = 0;
  const fake = (async () => { calls++; return new Response("{}"); }) as unknown as typeof fetch;
  process.env.MAGFA_SETTINGS_FILE = file;
  try {
    assert.equal((await createMagfaSms(fake, senderLine).send(message)).outcome, "unavailable");
    process.env.MAGFA_SMS_ENABLED = "true";
    assert.equal((await createMagfaSms(fake, async () => null).send(message)).outcome, "unavailable");
    assert.equal(calls, 0);
  } finally {
    delete process.env.MAGFA_SMS_ENABLED;
    delete process.env.MAGFA_SETTINGS_FILE;
  }
});
