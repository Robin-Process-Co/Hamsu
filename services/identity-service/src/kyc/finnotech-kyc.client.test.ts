/**
 * Finnotech KYC adapter against a fake transport (D-139 / D-140). No live requests.
 * Synthetic identifiers only. Asserts that secrets and tokens never reach URLs or errors.
 */
import { strict as assert } from "assert";
import {
  allowPendingFinnotechContractsForTests,
  clearIdentityFinnotechTokenCache,
  identityFinnotechServiceReady,
} from "../finnotech-runtime";
import {
  FINNOTECH_REFRESH_WIRE_PATH,
  FinnotechServiceUnavailable,
  authorizedSignatories,
  boardMembers,
  buildClientCredentialRefreshBody,
  companyInfo,
  compareLiveVideoWithNationalCard,
  deathStatusInquiry,
  foreignerIdInquiry,
  identificationInquiry,
  kybRequestPath,
  matchLegalIdWithMembers,
  ocrNationalCard,
  parseTokenResponse,
  sendFinnotextOtp,
  setFinnotechKycFetch,
  shahkarVerify,
  toIranianDomesticMobile,
} from "./finnotech-kyc.client";
import { putFinnotechBundle, startFakeVault, type FakeVault } from "../finnotech-fake-vault.test-helper";

const SECRET = "synth-finnotech-secret-7731";
const TOKEN = "synth-access-token-5521";

type Call = { url: string; init?: RequestInit };

let vault: FakeVault;

function writeSettings(_dir: string, services: Record<string, boolean>, _configVersion: number, credentialVersion = 1, secret = SECRET) {
  putFinnotechBundle(vault, { services, credentialVersion, secret });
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
  const dir = "";
  vault = await startFakeVault();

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
  // A refusal of the request says nothing about the service, and a refusal of our own account nothing about the request.
  for (const [status, expected] of [[400, "refused"], [200, "refused"], [402, "temporarily_unavailable"], [403, "temporarily_unavailable"], [429, "temporarily_unavailable"]] as const) {
    script = [() => json({ status: "FAILED", error: { code: "SYNTHETIC" } }, status)];
    const answer = await compareLiveVideoWithNationalCard({
      video: Buffer.from("v"), contentType: "video/webm", nationalCode: "0012345678", birthDate: "1371/06/18", serialNumber: "ABC123456" });
    assert.equal(answer.outcome, expected, String(status));
  }

  // ---- Token contract helpers (D-139). Refresh has no confirmed wire path and is never sent.
  assert.equal(FINNOTECH_REFRESH_WIRE_PATH, null);
  assert.deepEqual(buildClientCredentialRefreshBody("r-1"), {
    grant_type: "refresh_token",
    token_type: "CLIENT-CREDENTIAL",
    refresh_token: "r-1",
  });
  assert.equal(parseTokenResponse(true, { status: "DONE", result: { value: "v", lifeTime: 1000, scopes: ["s"] } }, "s")?.value, "v");
  assert.equal(parseTokenResponse(true, { status: "DONE", result: { value: "v", lifeTime: 1000 } }, "s")?.value, "v");
  assert.equal(parseTokenResponse(true, { status: "DONE", result: { value: "v", lifeTime: "x" } }, "s"), null);
  assert.equal(parseTokenResponse(false, { status: "DONE", result: { value: "v", lifeTime: 1000 } }, "s"), null);
  assert.equal(parseTokenResponse(true, { status: "FAILED", error: { code: "INVALID_CLIENT" } }, "s"), null);
  assert.equal(parseTokenResponse(true, "not-json", "s"), null);

  // ---- KYB and prepared KYC operations, all enabled.
  writeSettings(dir, Object.fromEntries([
    "shahkar", "smsOtp", "visualKyc", "companyInfo", "boardMembers", "authorizedSignatories",
    "membershipMatch", "identificationInquiry", "ocr", "deathStatusInquiry", "foreignerIdInquiry",
  ].map((k) => [k, true])), 3);
  clearIdentityFinnotechTokenCache();
  calls.length = 0;

  // companyInfo: GET ?companyId&trackId, scope kyb:company-info:get; companyId (int) kept as string.
  script = [
    () => tokenResponse(["kyb:company-info:get"]),
    () => json({ status: "DONE", trackId: "t", result: { companyId: 10101010101, registrationNo: "12345", title: "شرکت نمونه", status: "فعال", persianRegistrationDate: "1390/01/01" } }),
  ];
  const company = await companyInfo("10101010101");
  assert.equal(company.outcome, "found");
  if (company.outcome === "found") {
    assert.equal(company.facts.companyId, "10101010101");
    assert.equal(company.facts.title, "شرکت نمونه");
  }
  assert.equal(JSON.parse(String(calls[0].init?.body)).scopes, "kyb:company-info:get");
  const companyUrl = new URL(calls[1].url);
  assert.equal(companyUrl.pathname, "/kyb/v2/clients/synthetic-client/companyInfo");
  assert.equal(companyUrl.searchParams.get("companyId"), "10101010101");
  assert.equal(companyUrl.searchParams.get("trackId"), company.trackId);
  assert.equal(calls[1].init?.method, "GET");

  // boardMembers: CEO listed by nationalId; shareholders only counted.
  calls.length = 0;
  script = [
    () => tokenResponse(["kyb:board-members:get"]),
    () => json({ status: "DONE", result: { boardMembers: [{ nationalId: "0012345678", firstName: "الف", lastName: "ب", roleCode: 1, roleName: "مدیرعامل" }, { firstName: "no-id" }], shareHolders: [{ nationalId: "1" }] } }),
  ];
  const board = await boardMembers("10101010101");
  assert.equal(board.outcome, "found");
  if (board.outcome === "found") {
    assert.deepEqual(board.facts.boardMembers.map((m) => m.nationalId), ["0012345678"]);
    assert.equal(board.facts.boardMembers[0].roleName, "مدیرعامل");
    assert.equal(board.facts.shareHolderCount, 1);
  }
  assert.equal(new URL(calls[1].url).pathname, "/kyb/v2/clients/synthetic-client/boardMembers");

  // authorizedSignatories: three signature groups mapped to categories.
  calls.length = 0;
  script = [
    () => tokenResponse(["kyb:authorized-signatories:get"]),
    () => json({ status: "DONE", result: {
      companyTitle: "شرکت نمونه", newspaperDate: "1402/01/01", lastNewspaperDate: "1403/02/02",
      signholdersStatus: {
        obligatorySignature: { holders: [{ name: "الف", title: "مدیرعامل", nationalId: "0012345678" }] },
        normalSignature: { holders: [{ name: "ج", title: "عضو", nationalId: "0099999999" }] },
        obligatoryAndNormalSignature: { holders: [] },
      },
    } }),
  ];
  const signers = await authorizedSignatories("10101010101");
  assert.equal(signers.outcome, "found");
  if (signers.outcome === "found") {
    assert.deepEqual(signers.facts.holders.map((h) => [h.nationalId, h.category]), [["0012345678", "obligatory"], ["0099999999", "normal"]]);
    assert.equal(signers.facts.lastNewspaperDate, "1403/02/02");
  }
  assert.equal(new URL(calls[1].url).pathname, "/kyb/v2/clients/synthetic-client/authorizedSignatories");

  // matchLegalIdWithMembers is pending provider confirmation of legalId: even when the
  // published file enables it, it is not ready and makes no provider call.
  calls.length = 0;
  assert.equal(await identityFinnotechServiceReady("membershipMatch"), false);
  await assert.rejects(
    () => matchLegalIdWithMembers({ nationalCode: "0012345678", legalId: "10101010101" }),
    (e: unknown) => e instanceof FinnotechServiceUnavailable && e.reason === "contract_pending",
  );
  assert.equal(calls.length, 0, "a pending contract is never called");
  // Contract shape (test seam only): nationalCode + legalId; isMatched must be boolean.
  allowPendingFinnotechContractsForTests(true);
  script = [
    () => tokenResponse(["kyb:match-legal-id-with-members:get"]),
    () => json({ status: "DONE", result: { isMatched: true, positions: [{ positionName: "مدیرعامل", rrkNewsPaperDate: "1403/02/02", rrkNewsPaperNumber: "123" }] } }),
  ];
  const member = await matchLegalIdWithMembers({ nationalCode: "0012345678", legalId: "10101010101" });
  assert.equal(member.outcome, "found");
  if (member.outcome === "found") assert.equal(member.facts.positions[0].newspaperDate, "1403/02/02");
  const memberUrl = new URL(calls[1].url);
  assert.equal(memberUrl.pathname, "/kyb/v2/clients/synthetic-client/matchLegalIdWithMembers");
  assert.equal(memberUrl.searchParams.get("nationalCode"), "0012345678");
  assert.equal(memberUrl.searchParams.get("legalId"), "10101010101");
  assert.equal(memberUrl.searchParams.has("companyId"), false);
  script = [() => json({ status: "DONE", result: { isMatched: "true" } })];
  assert.equal((await matchLegalIdWithMembers({ nationalCode: "0012345678", legalId: "10101010101" })).outcome, "technical_failure");
  allowPendingFinnotechContractsForTests(false);

  // Lookup failure classes: a provider refusal is not conclusive; malformed, 5xx and network are technical.
  script = [() => json({ status: "FAILED", error: { code: "COMPANY_NOT_FOUND", message: "x" } }, 400)];
  const refused = await companyInfo("10101010101");
  assert.equal(refused.outcome, "not_conclusive");
  if (refused.outcome === "not_conclusive") assert.equal(refused.errorCode, "COMPANY_NOT_FOUND");
  script = [() => new Response("<html>gateway</html>", { status: 200 })];
  assert.equal((await companyInfo("10101010101")).outcome, "technical_failure");
  script = [() => json({ status: "DONE", result: "oops" })];
  assert.equal((await companyInfo("10101010101")).outcome, "technical_failure");
  script = [() => json({}, 503)];
  assert.equal((await boardMembers("10101010101")).outcome, "technical_failure");
  script = [() => { throw new DOMException("timeout", "TimeoutError"); }];
  assert.equal((await authorizedSignatories("10101010101")).outcome, "technical_failure");

  // 401 evicts the cached token; the request is not replayed; the next call re-authenticates.
  calls.length = 0;
  script = [() => json({ status: "FAILED", error: { code: "UNAUTHORIZED" } }, 401)];
  assert.equal((await companyInfo("10101010101")).outcome, "technical_failure");
  assert.equal(calls.length, 1);
  script = [() => tokenResponse(["kyb:company-info:get"]), () => json({ status: "DONE", result: { title: "T" } })];
  assert.equal((await companyInfo("10101010101")).outcome, "found");
  assert.equal(calls[1].url, "https://sandboxapi.finnotech.ir/dev/v2/oauth2/token");

  // identificationInquiry (prepared): nationalCode + birthDate + trackId.
  calls.length = 0;
  script = [
    () => tokenResponse(["kyc:identification-inquiry:get"]),
    () => json({ status: "DONE", result: { firstName: "الف", lastName: "ب", birthDate: "13710618", deathStatus: "زنده" } }),
  ];
  const inquiry = await identificationInquiry({ nationalCode: "0012345678", birthDate: "1371/06/18" });
  assert.equal(inquiry.outcome, "found");
  const inquiryUrl = new URL(calls[1].url);
  assert.equal(inquiryUrl.pathname, "/kyc/v2/clients/synthetic-client/identificationInquiry");
  assert.equal(inquiryUrl.searchParams.get("birthDate"), "1371/06/18");

  // OCR (prepared): multipart cardImage (jpg) + type.
  calls.length = 0;
  script = [
    () => tokenResponse(["kyc:ocr-verification:post"]),
    () => json({ status: "DONE", result: { docType: "national-card-front", nationalCode: "0012345678", serial: "S1" } }),
  ];
  const ocr = await ocrNationalCard({ cardImage: Buffer.from("jpg"), type: "uploadCardFront" });
  assert.equal(ocr.outcome, "found");
  const ocrForm = calls[1].init?.body as FormData;
  assert.equal(ocrForm.get("type"), "uploadCardFront");
  assert.equal((ocrForm.get("cardImage") as Blob).type, "image/jpeg");
  assert.equal(new URL(calls[1].url).pathname, "/kyc/v2/clients/synthetic-client/ocr");

  // Death-status inquiry: nationalCode + birthDate + trackId; provider text mapped, never a decision.
  calls.length = 0;
  script = [
    () => tokenResponse(["kyc:death-status-inquiry:get"]),
    () => json({ status: "DONE", responseCode: "FN-KCFH-20002500000", result: { deathStatus: "زنده", trackingCode: "123" } }),
  ];
  const alive = await deathStatusInquiry({ nationalCode: "0012345678", birthDate: "1371/06/18" });
  assert.equal(alive.outcome, "found");
  assert.deepEqual(alive.outcome === "found" && alive.facts, { status: "alive", providerText: "زنده", registryTrackingCode: "123" });
  const deathUrl = new URL(calls[1].url);
  assert.equal(deathUrl.pathname, "/kyc/v2/clients/synthetic-client/deathStatusInquiry");
  assert.equal(deathUrl.searchParams.get("nationalCode"), "0012345678");
  assert.equal(deathUrl.searchParams.get("birthDate"), "1371/06/18");
  assert.ok(deathUrl.searchParams.get("trackId"));
  script = [() => json({ status: "DONE", result: { deathStatus: "مرده" } })];
  const deceased = await deathStatusInquiry({ nationalCode: "0012345678", birthDate: "1371/06/18" });
  assert.equal(deceased.outcome === "found" && deceased.facts.status, "deceased");
  script = [() => json({ status: "DONE", result: { deathStatus: "نامشخص" } })];
  const odd = await deathStatusInquiry({ nationalCode: "0012345678", birthDate: "1371/06/18" });
  assert.equal(odd.outcome === "found" && odd.facts.status, "unrecognized");
  // Malformed body, provider refusal and outage stay distinguishable.
  script = [() => json({ status: "DONE", result: {} })];
  assert.equal((await deathStatusInquiry({ nationalCode: "0012345678", birthDate: "1371/06/18" })).outcome, "technical_failure");
  script = [() => json({ status: "FAILED", error: { code: "SERVICE_UNAVAILABLE_AT_NIGHT" } })];
  const deathRefused = await deathStatusInquiry({ nationalCode: "0012345678", birthDate: "1371/06/18" });
  assert.equal(deathRefused.outcome, "not_conclusive");
  script = [() => json({ status: "FAILED" }, 503)];
  assert.equal((await deathStatusInquiry({ nationalCode: "0012345678", birthDate: "1371/06/18" })).outcome, "technical_failure");

  // Foreign-national inquiry: foreignerId + birthDate + trackId.
  calls.length = 0;
  script = [
    () => tokenResponse(["kyc:foreigner-id-inquiry:get"]),
    () => json({ status: "DONE", result: { firstName: "الف", lastName: "ب", nationality: "Afghanistan", identificationDocumentTypeTitle: "کارت آمایش", identificationDocumentNumber: "9975248674" } }),
  ];
  const foreigner = await foreignerIdInquiry({ foreignerId: "9975248674", birthDate: "1370/01/01" });
  assert.equal(foreigner.outcome, "found");
  assert.equal(foreigner.outcome === "found" && foreigner.facts.documentNumber, "9975248674");
  const foreignUrl = new URL(calls[1].url);
  assert.equal(foreignUrl.pathname, "/kyc/v2/clients/synthetic-client/foreignerIdInquiry");
  assert.equal(foreignUrl.searchParams.get("foreignerId"), "9975248674");
  script = [() => json({ status: "DONE", result: { gender: "مرد" } })];
  assert.equal((await foreignerIdInquiry({ foreignerId: "9975248674", birthDate: "1370/01/01" })).outcome, "technical_failure");

  // Visual KYC optional speechText; a body without numeric scores is not evidence.
  calls.length = 0;
  script = [() => tokenResponse(), () => json({ status: "DONE", result: { liveness: 0.5 } })];
  const partial = await compareLiveVideoWithNationalCard({
    video: Buffer.from("v"),
    contentType: "video/webm",
    nationalCode: "0012345678",
    birthDate: "1371/06/18",
    serialNumber: "ABC123456",
    speechText: "سلام",
  });
  assert.equal(partial.outcome, "temporarily_unavailable");
  assert.equal((calls[1].init?.body as FormData).get("speechText"), "سلام");

  // Finnotext: non-integer counters are not accepted (D-140 §2).
  script = [() => tokenResponse(), () => json({ status: "DONE", result: { numberOfRecords: "1", numberOfParts: 1 } })];
  assert.equal((await sendFinnotextOtp({ mobileE164: "+989121234567", message: "m" })).accepted, false);

  // Expiry: a short-lived token is renewed by a new client-credentials request.
  clearIdentityFinnotechTokenCache();
  calls.length = 0;
  script = [
    () => json({ status: "DONE", result: { value: "short", lifeTime: 400 } }),
    () => json({ status: "DONE", result: { isValid: true } }),
  ];
  await shahkarVerify({ mobileE164: "+989121234567", nationalCode: "0012345678" });
  await new Promise((resolve) => setTimeout(resolve, 300));
  script = [() => tokenResponse(), () => json({ status: "DONE", result: { isValid: true } })];
  await shahkarVerify({ mobileE164: "+989121234567", nationalCode: "0012345678" });
  assert.equal(calls.filter((c) => c.url.endsWith("/dev/v2/oauth2/token")).length, 2);
  assert.equal(calls.some((c) => c.url.includes("/refresh")), false);

  // Credential rotation through Vault: no restart, new secret used at once.
  const ROTATED = "synth-finnotech-secret-rotated-9902";
  writeSettings(dir, { shahkar: true }, 4, 2, ROTATED);
  calls.length = 0;
  script = [() => tokenResponse(), () => json({ status: "DONE", result: { isValid: true } })];
  await shahkarVerify({ mobileE164: "+989121234567", nationalCode: "0012345678" });
  assert.equal(
    (calls[0].init?.headers as Record<string, string>).Authorization,
    `Basic ${Buffer.from(`synthetic-client:${ROTATED}`).toString("base64")}`,
  );
  // A service switched off by the owner stops at once.
  await rejectsUnavailable(() => companyInfo("10101010101"), "not_enabled");

  // Redaction: the secret is only in the Basic header of token calls; never in a URL.
  for (const call of calls) {
    assert.equal(call.url.includes(SECRET), false);
    assert.equal(call.url.includes(TOKEN), false);
    assert.equal(call.url.includes("synth-finnotech-secret"), false);
  }

  // Direct-token mode: the Admin-entered token is used as is; no token request is made.
  const DIRECT = "synth-direct-access-4410";
  putFinnotechBundle(vault, {
    services: { shahkar: true },
    credentialVersion: 3,
    authMode: "direct_token",
    secret: "",
    nid: "",
    accessToken: DIRECT,
    refreshToken: "synth-refresh-1",
    accessTokenExpiresAt: Date.now() + 3_600_000,
    accessTokenScopes: ["facility:shahkar:get"],
  });
  clearIdentityFinnotechTokenCache();
  calls.length = 0;
  script = [() => json({ status: "DONE", result: { isValid: true } })];
  assert.equal((await shahkarVerify({ mobileE164: "+989121234567", nationalCode: "0012345678" })).outcome, "matched");
  assert.equal(calls.length, 1);
  assert.equal((calls[0].init?.headers as Record<string, string>).Authorization, `Bearer ${DIRECT}`);
  // A scope the stored token does not carry, with no client secret, fails closed without a call.
  putFinnotechBundle(vault, {
    services: { shahkar: true, companyInfo: true },
    credentialVersion: 3,
    authMode: "direct_token",
    secret: "",
    nid: "",
    accessToken: DIRECT,
    accessTokenScopes: ["facility:shahkar:get"],
  });
  calls.length = 0;
  await rejectsUnavailable(() => companyInfo("10101010101"), "token_expired");
  assert.equal(calls.length, 0);
  // An expired direct token does not switch to client credentials implicitly, even with a secret.
  putFinnotechBundle(vault, {
    services: { shahkar: true },
    credentialVersion: 4,
    authMode: "direct_token",
    accessToken: DIRECT,
    refreshToken: "synth-refresh-1",
    accessTokenExpiresAt: Date.now() - 1_000,
  });
  calls.length = 0;
  await rejectsUnavailable(() => shahkarVerify({ mobileE164: "+989121234567", nationalCode: "0012345678" }), "token_expired");
  assert.equal(calls.length, 0);
  // With the Admin fallback setting it acquires a client-credentials token (refresh path unapproved).
  putFinnotechBundle(vault, {
    services: { shahkar: true },
    credentialVersion: 4,
    authMode: "direct_token",
    clientCredentialsFallback: true,
    accessToken: DIRECT,
    refreshToken: "synth-refresh-1",
    accessTokenExpiresAt: Date.now() - 1_000,
  });
  calls.length = 0;
  script = [() => tokenResponse(["facility:shahkar:get"]), () => json({ status: "DONE", result: { isValid: true } })];
  await shahkarVerify({ mobileE164: "+989121234567", nationalCode: "0012345678" });
  assert.equal(calls[0].url, "https://sandboxapi.finnotech.ir/dev/v2/oauth2/token");
  assert.equal(calls.some((c) => c.url.includes("refresh")), false);
  // A stored token the provider refuses (401) is not reused; with fallback enabled the next call
  // acquires a new token, without it the service closes.
  putFinnotechBundle(vault, {
    services: { shahkar: true },
    credentialVersion: 6,
    authMode: "direct_token",
    accessToken: DIRECT,
    accessTokenExpiresAt: Date.now() + 3_600_000,
  });
  clearIdentityFinnotechTokenCache();
  calls.length = 0;
  script = [() => json({ status: "FAILED" }, 401)];
  assert.equal((await shahkarVerify({ mobileE164: "+989121234567", nationalCode: "0012345678" })).outcome, "technical_failure");
  await rejectsUnavailable(() => shahkarVerify({ mobileE164: "+989121234567", nationalCode: "0012345678" }), "token_expired");
  assert.equal(calls.length, 1);
  putFinnotechBundle(vault, {
    services: { shahkar: true },
    credentialVersion: 5,
    authMode: "direct_token",
    clientCredentialsFallback: true,
    accessToken: DIRECT,
    accessTokenExpiresAt: Date.now() + 3_600_000,
  });
  clearIdentityFinnotechTokenCache();
  calls.length = 0;
  script = [() => json({ status: "FAILED" }, 401)];
  assert.equal((await shahkarVerify({ mobileE164: "+989121234567", nationalCode: "0012345678" })).outcome, "technical_failure");
  script = [() => tokenResponse(["facility:shahkar:get"]), () => json({ status: "DONE", result: { isValid: true } })];
  assert.equal((await shahkarVerify({ mobileE164: "+989121234567", nationalCode: "0012345678" })).outcome, "matched");
  assert.equal((calls[1].init?.headers as Record<string, string>).Authorization.startsWith("Basic "), true);

  // Vault outage: Finnotech calls fail closed with no provider request.
  vault.setDown(true);
  calls.length = 0;
  await rejectsUnavailable(() => shahkarVerify({ mobileE164: "+989121234567", nationalCode: "0012345678" }), "not_enabled");
  assert.equal(calls.length, 0);
  vault.setDown(false);

  setFinnotechKycFetch(null);
  await vault.close();
  console.log("finnotech-kyc.client.test.ts: ok");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
