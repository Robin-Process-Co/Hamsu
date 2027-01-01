/** SIMULATED: a local fake of the answers in the public Finnotech API description. No call leaves the process. */
import { strict as assert } from "assert";
import { randomBytes } from "crypto";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { test } from "../harness";
import { createFinnotechSms, finnotechTrackId } from "../../src/delivery/finnotech";

const accessToken = randomBytes(12).toString("hex");
const file = join(mkdtempSync(join(tmpdir(), "finnotech-")), "token.json");
const usable = {
  accessToken,
  clientId: "fake-client",
  baseUrl: "https://sandboxapi.finnotech.ir",
  scopes: ["facility:finnotext:post", "facility:finnotext-inquiry:get"],
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
};
const message = { to: "+989000000000", subject: null, text: "sample", messageKey: "key-1" };
const done = (result: unknown) => [200, JSON.stringify({ status: "DONE", result })] as const;

type Call = { url: URL; method: string; body: string };
/** Runs `fn` with the adapter enabled, the given token file and a fake that answers. */
async function withFake(
  answer: readonly [number, string] | Error,
  fn: (adapter: ReturnType<typeof createFinnotechSms>, calls: Call[]) => Promise<void>,
  token: unknown = usable,
): Promise<void> {
  const calls: Call[] = [];
  const fake = (async (url: string, init: RequestInit) => {
    calls.push({ url: new URL(url), method: String(init.method), body: String(init.body ?? "") });
    if (answer instanceof Error) throw answer;
    return new Response(answer[1], { status: answer[0] });
  }) as unknown as typeof fetch;
  writeFileSync(file, JSON.stringify(token));
  process.env.FINNOTECH_SMS_ENABLED = "true";
  process.env.FINNOTECH_SMS_TOKEN_FILE = file;
  try {
    await fn(createFinnotechSms(fake, async () => "200000"), calls);
  } finally {
    delete process.env.FINNOTECH_SMS_ENABLED;
    delete process.env.FINNOTECH_SMS_TOKEN_FILE;
  }
}

test("finnotech sms: nothing is called while off, or without a usable token", async () => {
  let called = false;
  const off = createFinnotechSms((async () => { called = true; return new Response("{}"); }) as unknown as typeof fetch);
  const unavailable = { outcome: "unavailable", errorCode: "SMS_PROVIDER_NOT_CONFIGURED" };
  assert.deepEqual(await off.send(message), unavailable);
  assert.equal(called, false);
  for (const bad of [
    { ...usable, expiresAt: new Date(Date.now() - 1000).toISOString() },
    { ...usable, scopes: ["facility:finnotext-inquiry:get"] },
    { ...usable, baseUrl: "https://example.test" },
    { ...usable, clientId: "a/b" },
    { ...usable, accessToken: "" },
  ]) {
    await withFake(done({}), async (adapter, calls) => {
      assert.deepEqual(await adapter.send(message), unavailable);
      assert.equal(calls.length, 0);
    }, bad);
  }
});

test("finnotech sms: accepted sends one text to one number under a stable trackId", () =>
  withFake(done({ numberOfRecords: "1", numberOfParts: "1" }), async (adapter, calls) => {
    const trackId = finnotechTrackId("key-1");
    assert.match(trackId, /^[0-9a-f]{32}$/);
    assert.deepEqual(await adapter.send(message), { outcome: "accepted", providerMessageId: trackId });
    assert.equal(calls[0].method, "POST");
    assert.equal(calls[0].url.pathname, "/facility/v2/clients/fake-client/finnotext");
    assert.equal(calls[0].url.searchParams.get("trackId"), trackId);
    assert.deepEqual(JSON.parse(calls[0].body), { from: "200000", to: [message.to], message: ["sample"] });
  }));

test("finnotech sms: each answer has one outcome, and a doubtful one is never a refusal", async () => {
  const cases: [readonly [number, string] | Error, string, string][] = [
    [done({ numberOfRecords: "0" }), "refused", "FINNOTECH_NUMBER_REFUSED"],
    [[200, '{"status":"FAILED","error":{"code":"VALIDATION_ERROR"}}'], "refused", "FINNOTECH_VALIDATION_ERROR"],
    [[400, '{"status":"FAILED","error":{"code":"free text"}}'], "refused", "FINNOTECH_400"],
    [[401, "{}"], "unavailable", "FINNOTECH_ACCESS_REFUSED"],
    [[403, "<html>"], "unavailable", "FINNOTECH_ACCESS_REFUSED"],
    [[500, "{}"], "unknown", "FINNOTECH_NO_ANSWER"],
    [[500, '{"status":"FAILED","error":{"code":"SERVER_ERROR"}}'], "unknown", "FINNOTECH_NO_ANSWER"],
    [[200, "<html>"], "unknown", "FINNOTECH_NO_ANSWER"],
    [new Error(`timeout ${accessToken} ${message.to}`), "unknown", "FINNOTECH_NO_ANSWER"],
    [Object.assign(new Error("x"), { cause: { code: "ECONNREFUSED" } }), "refused", "FINNOTECH_UNREACHABLE"],
  ];
  for (const [answer, outcome, errorCode] of cases) {
    await withFake(answer, async (adapter) => {
      assert.deepEqual(await adapter.send(message), { outcome, errorCode });
    });
  }
});

test("finnotech sms: the status is read by the trackId of the send, and only read", async () => {
  const states: [number, string][] = [
    [24, "delivered"], [-1, "failed"], [0, "submitted"], [1, "submitted"], [10, "submitted"], [100, "unknown"],
  ];
  for (const [status, state] of states) {
    await withFake(done({ messages_status: [{ to_number: "+9890********", status }] }), async (adapter, calls) => {
      assert.deepEqual(await adapter.report!({ providerMessageId: null, messageKey: "key-1" }), { state });
      assert.equal(calls[0].method, "GET");
      assert.equal(calls[0].url.searchParams.get("inquiryTrackId"), finnotechTrackId("key-1"));
      assert.notEqual(calls[0].url.searchParams.get("trackId"), finnotechTrackId("key-1"));
    });
  }
});
