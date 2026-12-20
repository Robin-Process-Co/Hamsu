/**
 * Finnotech KYC adapter against a fake transport (D-139 / D-140). No live requests.
 * Synthetic identifiers only. Asserts that secrets and tokens never reach URLs or errors.
 */
import { strict as assert } from "assert";
import { chmodSync, mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { clearIdentityFinnotechTokenCache } from "../finnotech-runtime";
import {
  FinnotechServiceUnavailable,
  compareLiveVideoWithNationalCard,
  kybRequestPath,
  sendFinnotextOtp,
  setFinnotechKycFetch,
  shahkarVerify,
  toIranianDomesticMobile,
} from "./finnotech-kyc.client";

const SECRET = "synth-finnotech-secret-7731";
const TOKEN = "synth-access-token-5521";

type Call = { url: string; init?: RequestInit };

function writeSettings(dir: string, services: Record<string, boolean>, configVersion: number) {
  const settingsPath = join(dir, "settings.json");
  writeFileSync(
    settingsPath,
    JSON.stringify({
      clientId: "synthetic-client",
      nid: "0012345678",
      environment: "sandbox",
      configVersion,
      credentialVersion: 1,
      smsFrom: "30001234",
      templateId: "tpl-1",
      services: {
        shahkar: false,
        smsOtp: false,
        visualKyc: false,
        companyInfo: false,
        boardMembers: false,
        authorizedSignatories: false,
        membershipMatch: false,
        ...services,
      },
      secretFingerprint: "",
    }),
  );
  chmodSync(settingsPath, 0o640);
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function tokenResponse(scopes?: string[]): Response {
  return json({ status: "DONE", result: { value: TOKEN, lifeTime: 600_000, ...(scopes ? { scopes } : {}) } });
}

async function rejectsUnavailable(fn: () => Promise<unknown>, reason: string) {
  await assert.rejects(fn, (err: unknown) => err instanceof FinnotechServiceUnavailable && err.reason === reason);
}

async function run() {
  const dir = mkdtempSync(join(tmpdir(), "hamsu-kyc-client-"));
  process.env.FINNOTECH_SETTINGS_PATH = join(dir, "settings.json");
  process.env.FINNOTECH_CLIENT_SECRET_PATH = join(dir, "client-secret");
  writeFileSync(join(dir, "client-secret"), SECRET);
  chmodSync(join(dir, "client-secret"), 0o600);

  assert.equal(toIranianDomesticMobile("+989121234567"), "09121234567");
  assert.equal(toIranianDomesticMobile("+4915112345678"), null);
  assert.equal(toIranianDomesticMobile("09121234567"), null);
  assert.equal(kybRequestPath("companyInfo", "c", "10101010101"), "/kyb/v2/clients/c/companyInfo?companyId=10101010101");

  const calls: Call[] = [];
  let script: Array<(call: Call) => Response | Promise<Response>> = [];
  setFinnotechKycFetch(async (url, init) => {
    const call = { url, init };
    calls.push(call);
    const next = script.shift();
    if (!next) throw new Error("unexpected provider call");
    return next(call);
  });

  // Disabled service: no request is made.
  writeSettings(dir, {}, 1);
  clearIdentityFinnotechTokenCache();
  await rejectsUnavailable(() => shahkarVerify({ mobileE164: "+989121234567", nationalCode: "0012345678" }), "not_enabled");
  assert.equal(calls.length, 0);

  writeSettings(dir, { shahkar: true, smsOtp: true, visualKyc: true }, 2);
  clearIdentityFinnotechTokenCache();

  // Shahkar match: token request shape, then a GET with domestic mobile and trackId.
  script = [() => tokenResponse(["facility:shahkar:get"]), () => json({ trackId: "t", result: { isValid: true }, status: "DONE" })];
  const matched = await shahkarVerify({ mobileE164: "+989121234567", nationalCode: "0012345678" });
  assert.equal(matched.outcome, "matched");
  const tokenCall = calls[0];
  assert.equal(tokenCall.url, "https://sandboxapi.finnotech.ir/dev/v2/oauth2/token");
  const tokenBody = JSON.parse(String(tokenCall.init?.body));
  assert.deepEqual(tokenBody, { grant_type: "client_credentials", nid: "0012345678", scopes: "facility:shahkar:get" });
  const basic = (tokenCall.init?.headers as Record<string, string>).Authorization;
  assert.equal(basic, `Basic ${Buffer.from(`synthetic-client:${SECRET}`).toString("base64")}`);
  const shahkarUrl = new URL(calls[1].url);
  assert.equal(shahkarUrl.pathname, "/facility/v2/clients/synthetic-client/shahkar/verify");
  assert.equal(shahkarUrl.searchParams.get("mobile"), "09121234567");
  assert.equal(shahkarUrl.searchParams.get("trackId"), matched.trackId);
  assert.equal((calls[1].init?.headers as Record<string, string>).Authorization, `Bearer ${TOKEN}`);

  // Cached token: one provider call only. isValid=false is a mismatch.
  calls.length = 0;
  script = [() => json({ result: { isValid: false }, status: "DONE" })];
  assert.equal((await shahkarVerify({ mobileE164: "+989121234567", nationalCode: "0012345678" })).outcome, "mismatched");
  assert.equal(calls.length, 1);

  script = [() => json({ status: "FAILED", error: { code: "X" } })];
  assert.equal((await shahkarVerify({ mobileE164: "+989121234567", nationalCode: "0012345678" })).outcome, "indeterminate");
  script = [() => json({ result: { isValid: "yes" }, status: "DONE" })];
  assert.equal((await shahkarVerify({ mobileE164: "+989121234567", nationalCode: "0012345678" })).outcome, "indeterminate");
  script = [() => { throw new Error("ECONNRESET"); }];
  assert.equal((await shahkarVerify({ mobileE164: "+989121234567", nationalCode: "0012345678" })).outcome, "technical_failure");
  script = [() => json({}, 502)];
  assert.equal((await shahkarVerify({ mobileE164: "+989121234567", nationalCode: "0012345678" })).outcome, "technical_failure");

  // Token whose returned scope list lacks the operation scope is refused.
  clearIdentityFinnotechTokenCache();
  script = [() => tokenResponse(["kyc:other:get"])];
  await rejectsUnavailable(() => shahkarVerify({ mobileE164: "+989121234567", nationalCode: "0012345678" }), "token_rejected");
  script = [() => json({ status: "DONE", result: { value: TOKEN, lifeTime: 0 } })];
  await rejectsUnavailable(() => shahkarVerify({ mobileE164: "+989121234567", nationalCode: "0012345678" }), "token_rejected");
  script = [() => { throw new Error("ETIMEDOUT"); }];
  await rejectsUnavailable(() => shahkarVerify({ mobileE164: "+989121234567", nationalCode: "0012345678" }), "token_rejected");

  // Finnotext: JSON body with from/to/message/templateId; no retry on failure.
  clearIdentityFinnotechTokenCache();
  calls.length = 0;
  script = [() => tokenResponse(), () => json({ trackId: "t", result: { numberOfRecords: 1 }, status: "DONE" })];
  const sent = await sendFinnotextOtp({ mobileE164: "+989121234567", message: "code 123456" });
  assert.equal(sent.accepted, true);
  const smsUrl = new URL(calls[1].url);
  assert.equal(smsUrl.pathname, "/facility/v2/clients/synthetic-client/finnotextOtp");
  assert.equal(smsUrl.searchParams.get("trackId"), sent.trackId);
  assert.deepEqual(JSON.parse(String(calls[1].init?.body)), {
    from: "30001234",
    to: "09121234567",
    message: "code 123456",
    templateId: "tpl-1",
  });
  calls.length = 0;
  script = [() => { throw new Error("ETIMEDOUT"); }];
  assert.equal((await sendFinnotextOtp({ mobileE164: "+989121234567", message: "m" })).accepted, false);
  assert.equal(calls.length, 1, "a timed-out send is not retried");
  script = [() => json({ status: "FAILED" })];
  assert.equal((await sendFinnotextOtp({ mobileE164: "+989121234567", message: "m" })).accepted, false);

  // Visual KYC: multipart fields; scores kept as decimal strings; failure is unavailability.
  clearIdentityFinnotechTokenCache();
  calls.length = 0;
  script = [
    () => tokenResponse(),
    () =>
      json({
        status: "DONE",
        result: {
          faceVerification: 0.91,
          liveness: "0.88",
          speechSimilarity: "n/a",
          printLiveness: 0.1,
          replayLiveness: 0.05,
          trackingCode: "TRK-1",
        },
      }),
  ];
  const visual = await compareLiveVideoWithNationalCard({
    video: Buffer.from("synthetic-video"),
    contentType: "video/webm",
    nationalCode: "0012345678",
    birthDate: "1371/06/18",
    serialNumber: "ABC123456",
  });
  assert.equal(visual.outcome, "result_stored");
  if (visual.outcome === "result_stored") {
    assert.equal(visual.evidence.faceVerification, "0.91");
    assert.equal(visual.evidence.liveness, "0.88");
    assert.equal(visual.evidence.speechSimilarity, null);
    assert.equal(visual.evidence.trackingCode, "TRK-1");
  }
  const form = calls[1].init?.body as FormData;
  assert.ok(form instanceof FormData);
  assert.equal(form.get("nationalCode"), "0012345678");
  assert.equal(form.get("birthDate"), "1371/06/18");
  assert.equal(form.get("serialNumber"), "ABC123456");
  assert.ok(form.get("video") instanceof Blob);
  assert.equal(new URL(calls[1].url).pathname, "/kyc/v2/clients/synthetic-client/compareLiveVideoWithNationalCard");

  script = [() => json({ status: "FAILED" }, 500)];
  const down = await compareLiveVideoWithNationalCard({
    video: Buffer.from("v"),
    contentType: "video/webm",
    nationalCode: "0012345678",
    birthDate: "1371/06/18",
    serialNumber: "ABC123456",
  });
  assert.equal(down.outcome, "temporarily_unavailable");

  // Redaction: the secret is only in the Basic header of token calls; never in a URL.
  for (const call of calls) {
    assert.equal(call.url.includes(SECRET), false);
    assert.equal(call.url.includes(TOKEN), false);
  }

  setFinnotechKycFetch(null);
  console.log("finnotech-kyc.client.test.ts: ok");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
