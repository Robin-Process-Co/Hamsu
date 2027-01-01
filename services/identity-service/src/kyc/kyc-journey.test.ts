/**
 * Applicant → reviewer KYC/KYB journeys on an isolated database (DATABASE_URL).
 * Fake Finnotech transport and synthetic identities only: no SMS, no live provider,
 * no real documents or biometrics. Verifies persistence, correction and resubmission,
 * duplicates, concurrency, outages, audit rows, and secret / OTP redaction.
 */
import { strict as assert } from "assert";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { createServer } from "http";
import type { AddressInfo } from "net";
import { tmpdir } from "os";
import { join } from "path";
import { HttpException } from "@nestjs/common";
import { v4 as uuidv4 } from "uuid";
import { query } from "../db";
import { clearIdentityFinnotechTokenCache } from "../finnotech-runtime";
import { putFinnotechBundle, startFakeVault, type FakeVault } from "../finnotech-fake-vault.test-helper";
import { OtpChallengeService } from "../otp/otp-challenge.service";
import { closePool, resetIdentitySchemaForTests } from "../otp/otp-test-harness";
import { everyAccountConsents } from "../legal/legal-text.test-helper";
import { endIdentityTest, openIdentityTest } from "../participation/identity-test-window";
import { noSmsForTestAccount } from "../sms/test-account-guard";
import { SupportService } from "../support.service";
import { VerificationStatusService } from "../verification-status.service";
import { setFinnotechKycFetch } from "./finnotech-kyc.client";
import { KycService } from "./kyc.service";
import { IDENTITY_DOCUMENT_LIMITS, scanNextDocument, setIdentityDocumentPipeline } from "./identity-documents";

const SECRET = "synth-journey-secret-4410";
const SMS_CLIENT_SECRET = "synth-journey-sms-client-5521";
const NATIONAL_ID = "0012345678";
/** Permission Catalog key for preliminary review (D-144 amendment). */
const BASIS = "kyc:preliminary:review";
const COMPANY_ID = "10101010101";
/** What a synthetic passport states besides its country and number. */
const PASSPORT = { legalName: " Synthetic  Holder ", nationalities: ["de", "TR", "DE"], birthDate: "1990-05-20", expiresOn: "2090-01-31" };
const CEO_CODE = "0087654321";

function code(err: unknown): string {
  if (!(err instanceof HttpException)) return `not-http:${String(err)}`;
  const body = err.getResponse() as { code?: string };
  return body?.code ?? "";
}

async function rejectsCode(fn: () => Promise<unknown>, expected: string) {
  await assert.rejects(fn, (err: unknown) => {
    assert.equal(code(err), expected);
    return true;
  });
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

let providerMode: "ok" | "down" = "ok";
let videoRefused = false;
let inquiries = 0;
let shahkarValid: boolean | "throw" = true;
/** What the stand-in of notification-service answers to the next access code, and what it was sent. */
let smsOutcome = "accepted";
const smsSent: Array<{ message_key: string; recipient: string; code: string }> = [];
/** Runs while a send is under way. */
let duringSms: () => Promise<void> = async () => undefined;

/** Keycloak and notification-service, as identity-service sees them. */
async function startFakeSms(): Promise<{ close: () => void }> {
  const dir = mkdtempSync(join(tmpdir(), "journey-sms-"));
  writeFileSync(join(dir, "client_secret"), SMS_CLIENT_SECRET);
  const server = createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += String(chunk);
    let body: unknown = { access_token: "synthetic-service-token", expires_in: 300 };
    if (req.url !== "/token") {
      smsSent.push(JSON.parse(text));
      await duringSms();
      body = { outcome: smsOutcome };
    }
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  Object.assign(process.env, {
    NOTIFICATION_INTERNAL_URL: base, SERVICE_TOKEN_URL: `${base}/token`, SERVICE_CLIENT_ID: "svc-identity-service",
    SERVICE_CLIENT_SECRET_FILE: join(dir, "client_secret"),
  });
  return {
    close: () => {
      server.close();
      server.closeAllConnections();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
let providerCalls = 0;
/** KYB operation names (path tail) that fail with a transport error. */
const kybDown = new Set<string>();
const kybCalls: string[] = [];

function installFakeProvider() {
  setFinnotechKycFetch(async (url) => {
    providerCalls += 1;
    const path = new URL(url).pathname;
    if (path.endsWith("/oauth2/token")) {
      return json({ status: "DONE", result: { value: "synthetic-token", lifeTime: 600_000 } });
    }
    if (providerMode === "down") throw new Error("ECONNREFUSED");
    if (path.endsWith("/shahkar/verify")) {
      if (shahkarValid === "throw") throw new Error("ETIMEDOUT");
      return json({ status: "DONE", result: { isValid: shahkarValid } });
    }
    if (path.endsWith("/identificationInquiry")) {
      inquiries += 1;
      return json({ status: "DONE", result: { firstName: "نام", lastName: "نمونه", birthDate: "13710618", deathStatus: "زنده " } });
    }
    if (path.endsWith("/compareLiveVideoWithNationalCard")) {
      if (videoRefused) return json({ status: "FAILED", error: { code: "SYNTHETIC" } }, 400);
      return json({ status: "DONE", result: { faceVerification: 0.93, liveness: 0.9, trackingCode: "TRK" } });
    }
    const kyb = /\/kyb\/v2\/clients\/[^/]+\/(\w+)$/.exec(path)?.[1];
    if (kyb) {
      kybCalls.push(kyb);
      if (kybDown.has(kyb)) throw new Error("ETIMEDOUT");
      const q = new URL(url).searchParams;
      if (kyb === "companyInfo") {
        return json({ status: "DONE", result: { companyId: Number(q.get("companyId")), title: "شرکت نمونه", registrationNo: "555", status: "فعال" } });
      }
      if (kyb === "boardMembers") {
        return json({ status: "DONE", result: { boardMembers: [{ nationalId: CEO_CODE, roleName: "مدیرعامل" }], shareHolders: [] } });
      }
      if (kyb === "authorizedSignatories") {
        return json({ status: "DONE", result: { companyTitle: "شرکت نمونه", lastNewspaperDate: "1403/02/02", signholdersStatus: { obligatorySignature: { holders: [{ nationalId: CEO_CODE, title: "مدیرعامل" }] } } } });
      }
      if (kyb === "matchLegalIdWithMembers") {
        return json({ status: "DONE", result: { isMatched: q.get("nationalCode") === CEO_CODE && q.get("legalId") === COMPANY_ID, positions: [{ positionName: "مدیرعامل" }] } });
      }
    }
    throw new Error(`unexpected ${path}`);
  });
}

let vault: FakeVault;

function writeSettings(_dir: string, services: Record<string, boolean>, _version: number) {
  putFinnotechBundle(vault, {
    nid: "0099999999",
    secret: SECRET,
    services: { shahkar: true, smsOtp: true, visualKyc: true, identificationInquiry: true, ...services },
  });
  clearIdentityFinnotechTokenCache();
}

async function seedUser(category: string, label: string): Promise<string> {
  const id = uuidv4();
  await query(
    `INSERT INTO user_account (
       user_account_id, account_category, email, email_verified_at, password_set_at, password_hash,
       first_name, last_name, registration_lifecycle, status, is_foreign, created_at, updated_at
     ) VALUES ($1,$2,$3,NOW(),NOW(),'x','Synthetic',$4,'active_restricted','active',$5,NOW(),NOW())`,
    [id, category, `${label}@example.test`, label, category === "non_iranian_individual"],
  );
  return id;
}

async function seedMobile(userId: string, e164: string) {
  await query(
    `INSERT INTO mobile_contact (mobile_contact_id, user_account_id, e164_number, country_code, is_primary, recorded_at)
     VALUES ($1,$2,$3,'IR',TRUE,NOW())`,
    [uuidv4(), userId, e164],
  );
}

async function caseRow(userId: string, kind: string) {
  const { rows } = await query<{ verification_case_id: string; status: string; decision_reason: string | null }>(
    `SELECT verification_case_id, status, decision_reason FROM verification_case
     WHERE user_account_id = $1 AND case_kind = $2 ORDER BY created_at DESC`,
    [userId, kind],
  );
  return rows;
}

// A WebM container with one VP8 picture track and one empty block after three seconds; no picture.
const WEBM = Buffer.from(
  "1a45dfa3874282847765626d" + "1853806701ffffffffffffff" + "1654ae6b8cae8a8381018685565f565038" + "1f43b67501ffffffffffffff" + "e78100" + "a385810bb88000", "hex",
);
const video = () => ({ video: WEBM, contentType: "video/webm;codecs=vp8", filename: "synthetic.webm", birthDate: "1371/06/18", serialNumber: "abc123456" });

async function run() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required for kyc-journey.test.ts");
  await resetIdentitySchemaForTests();
  await everyAccountConsents();

  const dir = "";
  vault = await startFakeVault();
  writeSettings(dir, {}, 1);
  installFakeProvider();
  const sms = await startFakeSms();

  // Capture service output to prove no secret, OTP, or national ID is logged.
  const logged: string[] = [];
  const origOut = process.stdout.write.bind(process.stdout);
  const origErr = process.stderr.write.bind(process.stderr);
  process.stdout.write = ((chunk: unknown, ...rest: unknown[]) => {
    logged.push(String(chunk));
    return (origOut as (...a: unknown[]) => boolean)(chunk, ...rest);
  }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: unknown, ...rest: unknown[]) => {
    logged.push(String(chunk));
    return (origErr as (...a: unknown[]) => boolean)(chunk, ...rest);
  }) as typeof process.stderr.write;

  const otp = new OtpChallengeService();
  const kyc = new KycService(otp);
  /** 12:00 in Tehran, whatever the time of the run. */
  const noon = () => new Date("2026-12-31T08:30:00Z");
  kyc.now = noon;
  const support = new SupportService();
  const status = new VerificationStatusService();

  // ---------- Iranian individual ----------
  const ir = await seedUser("iranian_individual", "ir1");
  await query(`INSERT INTO iranian_national_identity (user_account_id, national_id_number, created_at) VALUES ($1,$2,NOW())`, [ir, NATIONAL_ID]);
  await seedMobile(ir, "+989121234567");

  await rejectsCode(() => kyc.submitVisualKyc(ir, video()), "PREREQUISITES_INCOMPLETE");
  await rejectsCode(() => kyc.startMobilePossession(ir), "OWNERSHIP_REQUIRED");
  await rejectsCode(() => kyc.submitPassport(ir, { countryOfIssuance: "DE", passportNumber: "C01X00T47", ...PASSPORT }), "CATEGORY_MISMATCH");

  // Disabled provider: nothing is called and nothing changes.
  writeSettings(dir, { shahkar: false }, 2);
  providerCalls = 0;
  await rejectsCode(() => kyc.startOwnershipMatch(ir), "PROVIDER_NOT_ENABLED");
  assert.equal(providerCalls, 0);
  writeSettings(dir, {}, 3);

  // Provider outage is a technical failure, not a mismatch; retry later matches.
  shahkarValid = "throw";
  assert.equal((await kyc.startOwnershipMatch(ir)).ownershipMatchStatus, "technical_failure");
  shahkarValid = true;
  assert.equal((await kyc.startOwnershipMatch(ir)).ownershipMatchStatus, "matched");
  assert.equal((await kyc.startOwnershipMatch(ir)).alreadyMatched, true);
  let cases = await caseRow(ir, "iranian_individual_kyc");
  assert.equal(cases.length, 1, "one case per applicant journey");
  assert.equal(cases[0].status, "in_progress");

  // SMS possession: email resend is refused; a wrong code fails; the right code verifies.
  const smsRows = async () =>
    (await query<{ challenge_id: string; status: string }>(
      `SELECT challenge_id, status FROM auth_challenge WHERE purpose = 'sms_access' AND user_account_id = $1 ORDER BY created_at DESC`, [ir],
    )).rows;
  /** Past the wait between two codes, still inside the hourly count. */
  const waitForNextCode = () =>
    query(`UPDATE auth_challenge SET created_at = created_at - INTERVAL '3 minutes' WHERE purpose = 'sms_access' AND user_account_id = $1`, [ir]);
  // Switched off, whatever Finnotech allows: nothing is stored and nothing is sent.
  delete process.env.ACCESS_CODE_SMS_ENABLED;
  assert.equal((await status.forUser(ir))?.providers.smsOtp, false);
  await rejectsCode(() => kyc.startMobilePossession(ir), "PROVIDER_NOT_ENABLED");
  assert.deepEqual([(await smsRows()).length, smsSent.length], [0, 0]);
  process.env.ACCESS_CODE_SMS_ENABLED = "true";
  assert.equal((await status.forUser(ir))?.providers.smsOtp, true);

  // A test account's number is invented, so nothing is stored or sent: on Stage a test mailbox makes one, and so does a
  // missing list; anywhere a listing does, also one that has ended.
  const { rows: [{ email }] } = await query<{ email: string }>("SELECT email FROM user_account WHERE user_account_id = $1", [ir]);
  process.env.HAMSU_APP_ENV = "stage";
  for (const list of ["", email]) {
    process.env.REGISTRATION_TEST_MAILBOXES = list;
    await rejectsCode(() => kyc.startMobilePossession(ir), "SMS_NOT_SENT");
  }
  assert.deepEqual([(await smsRows()).length, smsSent.length], [0, 0]);
  process.env.REGISTRATION_TEST_MAILBOXES = "somebody-else@example.test";
  assert.equal(await noSmsForTestAccount(ir), false);
  await rejectsCode(() => kyc.startMobilePossession(ir), "IDENTITY_TEST_CLOSED");
  assert.deepEqual([(await smsRows()).length, smsSent.length], [0, 0], "no code on Stage without an open window");
  delete process.env.HAMSU_APP_ENV;
  delete process.env.REGISTRATION_TEST_MAILBOXES;
  const listedBefore = await seedUser("iranian_individual", "sms-listed");
  await query(
    `INSERT INTO synthetic_test_account (user_account_id, reason, added_by, added_at, ends_at)
     VALUES ($1, 'synthetic', 'test', NOW() - INTERVAL '3 days', NOW() - INTERVAL '1 day')`, [listedBefore]);
  assert.equal(await noSmsForTestAccount(listedBefore), true);

  // Not sent: said so, the code is closed, and the attempt counts towards the limits.
  smsOutcome = "refused";
  await rejectsCode(() => kyc.startMobilePossession(ir), "SMS_NOT_SENT");
  assert.equal((await smsRows())[0].status, "expired");
  await rejectsCode(() => kyc.startMobilePossession(ir), "RATE_LIMITED");
  assert.equal(smsSent.length, 1, "a limit refuses before anything is sent");
  await waitForNextCode();

  // Unknown: not reported as a failure, and the code stays valid. The challenge is committed before the
  // send, so another connection sees it while the send is under way, and no transaction waits for it.
  smsOutcome = "unknown";
  let seenDuringSend = "";
  duringSms = async () => {
    seenDuringSend = (await smsRows())[0].status;
  };
  const uncertain = await kyc.startMobilePossession(ir);
  assert.equal(uncertain.alreadyVerified === false && uncertain.sendOutcome, "unknown");
  assert.equal(seenDuringSend, "open");
  assert.equal((await smsRows())[0].status, "open");
  await waitForNextCode();

  smsOutcome = "accepted";
  const sent = await kyc.startMobilePossession(ir);
  assert.equal(sent.alreadyVerified, false);
  if (sent.alreadyVerified) throw new Error("unreachable");
  assert.equal(sent.sendOutcome, "accepted");
  const last = smsSent[smsSent.length - 1];
  assert.deepEqual([last.message_key, last.recipient], [sent.challengeId, "09121234567"]);
  assert.equal(new Set(smsSent.map((s) => s.message_key)).size, smsSent.length, "every code has its own key");
  const smsCode = last.code;
  assert.equal(smsCode.length, 6);
  await rejectsCode(() => otp.resend(sent.challengeId), "VALIDATION");
  const wrong = smsCode === "000000" ? "111111" : "000000";
  await assert.rejects(() => kyc.completeMobilePossession(ir, sent.challengeId, wrong));
  const other = await seedUser("iranian_individual", "ir-other");
  await rejectsCode(() => kyc.completeMobilePossession(other, sent.challengeId, smsCode), "VALIDATION");
  await kyc.completeMobilePossession(ir, sent.challengeId, smsCode);
  await assert.rejects(() => kyc.completeMobilePossession(ir, sent.challengeId, smsCode), "a code is single-use");

  // On Stage an open window lets two codes out, also when two requests come at once, and no third.
  const windowed = await seedUser("iranian_individual", "ir-window");
  await seedMobile(windowed, "+989121234568");
  await query(`UPDATE mobile_contact SET ownership_match_status = 'matched' WHERE user_account_id = $1`, [windowed]);
  Object.assign(process.env, { HAMSU_APP_ENV: "stage", IDENTITY_TEST_WINDOW_ENABLED: "true", REGISTRATION_TEST_MAILBOXES: "somebody-else@example.test" });
  const opened = await openIdentityTest("sa", { userAccountId: windowed, hours: 1, costApproval: "Synthetic", reason: "Synthetic" });
  const sentBefore = smsSent.length;
  for (const round of [1, 2]) {
    const answers = await Promise.allSettled([kyc.startMobilePossession(windowed), kyc.startMobilePossession(windowed)]);
    assert.deepEqual(answers.map((answer) => (answer.status === "fulfilled" ? "sent" : code(answer.reason))).sort(), ["RATE_LIMITED", "sent"]);
    assert.equal(smsSent.length - sentBefore, round);
    await query(`UPDATE auth_challenge SET created_at = created_at - INTERVAL '3 minutes' WHERE user_account_id = $1`, [windowed]);
  }
  await rejectsCode(() => kyc.startMobilePossession(windowed), "IDENTITY_TEST_CODES_USED");
  await endIdentityTest("sa", opened.id, "Synthetic");
  await rejectsCode(() => kyc.startMobilePossession(windowed), "IDENTITY_TEST_CLOSED");
  assert.equal(smsSent.length - sentBefore, 2);
  for (const name of ["HAMSU_APP_ENV", "IDENTITY_TEST_WINDOW_ENABLED", "REGISTRATION_TEST_MAILBOXES"]) delete process.env[name];

  // Visual KYC outage: temporary unavailability, case stays open (D-120).
  providerMode = "down";
  process.env.IDENTITY_NOTICE_EVENTS_ENABLED = "true";
  await rejectsCode(() => kyc.submitVisualKyc(ir, video()), "VISUAL_KYC_TEMPORARILY_UNAVAILABLE");
  // The same failure in the provider's closed hours, and a refusal of the details, are no outage: nobody is told of one.
  kyc.now = () => new Date("2026-12-31T21:00:00Z");
  await query(`DELETE FROM outbox_message WHERE event_type = 'identity.service_disrupted'`);
  await rejectsCode(() => kyc.submitVisualKyc(ir, video()), "VISUAL_KYC_CLOSED_HOURS");
  kyc.now = noon;
  providerMode = "ok";
  videoRefused = true;
  await rejectsCode(() => kyc.submitVisualKyc(ir, video()), "VISUAL_KYC_NOT_COMPARED");
  videoRefused = false;
  assert.equal((await status.forUser(ir))?.visualKyc, "not_submitted", "nothing was compared");
  assert.equal((await query(`SELECT 1 FROM outbox_message WHERE event_type LIKE 'identity.%'`)).rowCount, 0);
  providerMode = "down";
  await rejectsCode(() => kyc.submitVisualKyc(ir, video()), "VISUAL_KYC_TEMPORARILY_UNAVAILABLE");
  await rejectsCode(() => kyc.submitVisualKyc(ir, video()), "VISUAL_KYC_TEMPORARILY_UNAVAILABLE");
  delete process.env.IDENTITY_NOTICE_EVENTS_ENABLED;
  providerMode = "ok";
  assert.deepEqual((await query(`SELECT event_type, payload FROM outbox_message WHERE event_type LIKE 'identity.%'`)).rows,
    [{ event_type: "identity.service_disrupted", payload: { account_id: ir } }], "an outage is told as an outage, not as a refusal, and once a day");
  let me = await status.forUser(ir);
  assert.equal(me?.visualKyc, "temporarily_unavailable");
  assert.equal((await caseRow(ir, "iranian_individual_kyc"))[0].status, "in_progress");

  await rejectsCode(() => kyc.submitVisualKyc(ir, { ...video(), video: Buffer.alloc(5 * 1024 * 1024 + 1) }), "VIDEO_TOO_LARGE");
  for (const wrong of [{ video: Buffer.from("synthetic") }, { contentType: "video/mp4" }, { filename: "synthetic.exe" }]) {
    await rejectsCode(() => kyc.submitVisualKyc(ir, { ...video(), ...wrong }), "VIDEO_INVALID");
  }
  await rejectsCode(() => kyc.submitVisualKyc(ir, { ...video(), birthDate: "1990-01-01" }), "VALIDATION");

  // Concurrent duplicate submissions: one is processed, the other is refused or sees review.
  const both = await Promise.allSettled([kyc.submitVisualKyc(ir, video()), kyc.submitVisualKyc(ir, video())]);
  assert.equal(both.filter((r) => r.status === "fulfilled").length, 1);
  cases = await caseRow(ir, "iranian_individual_kyc");
  assert.equal(cases.length, 1);
  assert.equal(cases[0].status, "under_review");
  await rejectsCode(() => kyc.submitVisualKyc(ir, video()), "CASE_UNDER_REVIEW");
  const caseId = cases[0].verification_case_id;

  // Resume after re-login: status is read from persistence only.
  me = await status.forUser(ir);
  assert.equal(me?.participationBlocked, true);
  assert.equal(me?.mobile.ownershipMatchStatus, "matched");
  assert.equal(me?.mobile.accessVerified, true);
  assert.equal(me?.verificationCases.find((c) => c.caseKind === "iranian_individual_kyc")?.status, "under_review");

  // Visual KYC: provider track reference on the check; scores in typed fields (D-144 amendment).
  const refs = await query<{ provider_payload_ref: string | null; face_verification: string; liveness: string; speech_similarity: string | null }>(
    `SELECT k.provider_payload_ref, v.face_verification::text AS face_verification, v.liveness::text AS liveness,
            v.speech_similarity::text AS speech_similarity
     FROM verification_check k JOIN visual_kyc_result v USING (verification_check_id)
     WHERE k.verification_case_id = $1 AND k.check_purpose = 'visual_kyc' AND k.result = 'pending'`,
    [caseId],
  );
  assert.equal(refs.rows.length, 1);
  assert.match(String(refs.rows[0].provider_payload_ref), /^[A-Za-z0-9-]{8,64}$/, "reference only, no JSON");
  assert.equal(refs.rows[0].face_verification, "0.93");
  assert.equal(refs.rows[0].liveness, "0.9");
  assert.equal(refs.rows[0].speech_similarity, null);

  // Preliminary review (D-144 amendment): only the recorded key is accepted as basis;
  // the correction reason is visible to the applicant.
  await rejectsCode(
    () => support.requestMissingInformation("op-prelim", { verificationCaseId: caseId, reason: "x", authorizationBasis: "kyc:decide" }),
    "VALIDATION",
  );
  await support.requestMissingInformation("op-prelim", { verificationCaseId: caseId, reason: "Video is too dark", authorizationBasis: BASIS });
  me = await status.forUser(ir);
  const corr = me?.verificationCases.find((c) => c.caseKind === "iranian_individual_kyc");
  assert.equal(corr?.status, "correction_required");
  assert.equal(corr?.correctionReason, "Video is too dark");
  await rejectsCode(() => support.decideVerificationCase("op-decider", { verificationCaseId: caseId, outcome: "approved", reason: "ok" }), "CASE_NOT_SUBMITTED");

  // Resubmission returns the same case to review.
  await kyc.submitVisualKyc(ir, video());
  assert.equal((await caseRow(ir, "iranian_individual_kyc"))[0].status, "under_review");

  assert.equal(inquiries, 1, "one clear answer serves every video of the same person");

  // Final decision (D-141 command path) and replay protection.
  await support.decideVerificationCase("op-decider", { verificationCaseId: caseId, outcome: "approved", reason: "Evidence reviewed" });
  await rejectsCode(
    () => support.decideVerificationCase("op-decider", { verificationCaseId: caseId, outcome: "rejected", reason: "again" }),
    "CASE_ALREADY_DECIDED",
  );
  me = await status.forUser(ir);
  assert.equal(me?.participationBlocked, true, "identity approval never unlocks participation");
  await rejectsCode(() => kyc.submitVisualKyc(ir, video()), "CASE_APPROVED");

  const audit = await query<{ action: string; permission_key_used: string; decided_by_actor_id: string; new_status: string }>(
    `SELECT action, permission_key_used, decided_by_actor_id, new_status FROM verification_decision_audit
     WHERE verification_case_id = $1 ORDER BY decided_at ASC`,
    [caseId],
  );
  assert.deepEqual(
    audit.rows.map((r) => [r.action, r.permission_key_used, r.decided_by_actor_id, r.new_status]),
    [
      ["request_missing_info", BASIS, "op-prelim", "correction_required"],
      ["approve", "kyc:decide", "op-decider", "approved"],
    ],
  );
  for (const change of [
    `UPDATE verification_decision_audit SET reason = 'other'`, `DELETE FROM verification_decision_audit`, `TRUNCATE verification_decision_audit`,
  ]) {
    await assert.rejects(query(change), /verification_decision_audit rows are permanent/, change);
  }
  const checks = await query<{ check_purpose: string; result: string }>(
    `SELECT check_purpose, result FROM verification_check WHERE verification_case_id = $1 ORDER BY recorded_at ASC`,
    [caseId],
  );
  const purposes = checks.rows.map((r) => `${r.check_purpose}:${r.result}`);
  for (const expected of [
    "national_id_mobile_ownership:technical_failure",
    "national_id_mobile_ownership:matched",
    "sms_access:passed",
    "visual_kyc:technical_failure",
    "visual_kyc:pending",
    "visual_kyc:approved",
    "national_identity:technical_failure",
    "national_identity:matched",
  ]) {
    assert.ok(purposes.includes(expected), `missing check ${expected}`);
  }

  // ---------- Non-Iranian individual ----------
  const ni = await seedUser("non_iranian_individual", "ni1");
  await seedMobile(ni, "+4915112345678");
  const ni2 = await seedUser("non_iranian_individual", "ni2");
  const passport = { countryOfIssuance: "de", passportNumber: "c01x00t47", ...PASSPORT };
  const tehran = (days: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tehran" }).format(Date.now() + days * 86_400_000);
  for (const [field, values, expected] of [
    ["countryOfIssuance", ["DEU", "IR", "ZZ", ""], "VALIDATION"],
    ["passportNumber", ["1234", "C01-X00"], "VALIDATION"],
    ["legalName", ["", "  ", "...", "Holder 2", "<b>Holder</b>", "Hol\u202eder", "x".repeat(201)], "VALIDATION"],
    ["nationalities", [[], ["DEU"], ["DE", "ZZ"], ["DE", "TR", "FR", "GB", "IT", "ES"]], "VALIDATION"],
    ["nationalities", [["IR"], ["IR", "DE"], ["DE", "IR"], ["DE", "TR", " ir "]], "IRANIAN_PATH_REQUIRED"],
    ["birthDate", ["", "20/05/1990", "1990-02-30", tehran(3)], "VALIDATION"],
    ["expiresOn", ["", "2090-02-30", "1990-05-20"], "VALIDATION"],
    ["expiresOn", [tehran(-1), "2020-01-01"], "PASSPORT_EXPIRED"],
  ] as const) {
    for (const value of values) {
      await assert.rejects(() => kyc.submitPassport(ni, { ...passport, [field]: value }), (err: any) => {
        assert.deepEqual([err.getStatus(), err.getResponse().code, err.getResponse().field], [400, expected, field], `${field} ${JSON.stringify(value)}`);
        return true;
      });
    }
  }
  assert.equal((await query(`SELECT 1 FROM passport_document`)).rowCount, 0, "a refused passport is not recorded");
  const pass = await kyc.submitPassport(ni, passport);
  assert.deepEqual((await query(
    `SELECT country_of_issuance, passport_number, legal_name, nationality_country_codes, birth_date::text, expires_on::text
       FROM passport_document WHERE user_account_id = $1 AND is_current`, [ni])).rows,
    [{ country_of_issuance: "DE", passport_number: "C01X00T47", legal_name: "Synthetic Holder", nationality_country_codes: ["DE", "TR"], birth_date: "1990-05-20", expires_on: "2090-01-31" }]);
  // The last day of validity still counts, and a row is never half filled.
  const lastDay = await seedUser("non_iranian_individual", "ni3");
  await kyc.submitPassport(lastDay, { ...passport, passportNumber: "LASTDAY1", expiresOn: tehran(0) });
  await assert.rejects(query(`UPDATE passport_document SET birth_date = NULL WHERE user_account_id = $1`, [lastDay]), { constraint: "passport_document_details_check" });
  assert.deepEqual(pass, { identityStatus: "under_review", mobileStatus: "under_review" });
  await rejectsCode(() => kyc.submitPassport(ni2, passport), "DUPLICATE_PASSPORT");
  await rejectsCode(() => kyc.submitPassport(ni, passport), "CASE_UNDER_REVIEW");
  const niCase = (await caseRow(ni, "non_iranian_identity"))[0].verification_case_id;
  await rejectsCode(
    () => support.requestMissingInformation("op-prelim", { verificationCaseId: niCase, reason: "x", authorizationBasis: BASIS }),
    "CASE_KIND_NOT_REVIEWABLE",
  );
  await rejectsCode(
    () => support.decideVerificationCase("op-decider", { verificationCaseId: niCase, outcome: "approved", reason: "x" }),
    "CASE_KIND_NOT_REVIEWABLE",
  );

  // ---------- Passport image (D-209 item 3, D-086) ----------
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const image = { bytes: png, declaredType: "image/png", filename: "synthetic.png" };
  const images = async (user: string) =>
    (await query<{ object_key: string; scan_status: string; scan_attempts: number; is_current: boolean; document_code: string; size_bytes: string }>(
      `SELECT d.object_key, d.scan_status, d.scan_attempts, d.document_code, d.size_bytes, p.is_current
         FROM verification_document d JOIN passport_document p USING (passport_document_id)
        WHERE p.user_account_id = $1 ORDER BY d.uploaded_at`, [user])).rows;
  const makeDue = () => query(`UPDATE verification_document SET scan_after = NOW() - INTERVAL '1 second'`);
  // Nothing is configured in this process, as on every host without a scanner.
  await rejectsCode(() => kyc.submitPassportImage(ni, image), "DOCUMENT_STORAGE_UNAVAILABLE");
  assert.equal(await scanNextDocument(), "none");
  const files = new Map<string, Buffer>();
  let storeDown = false;
  let storeWaits: (() => Promise<void>) | null = null;
  let verdict: "clean" | "infected" | "throw" = "clean";
  let scans = 0;
  setIdentityDocumentPipeline({
    storage: {
      put: async (key, bytes) => { if (storeDown) throw new Error("down"); await storeWaits?.(); files.set(key, bytes); },
      get: async (key) => { const found = files.get(key); if (!found) throw new Error("missing"); return found; },
    },
    scanner: { scan: async () => { scans += 1; if (verdict === "throw") throw new Error("down"); return { clean: verdict === "clean" } as { clean: true } | { clean: false }; } },
  });
  await rejectsCode(() => kyc.submitPassportImage(ir, image), "CATEGORY_MISMATCH");
  await rejectsCode(() => kyc.submitPassportImage(ni2, image), "PASSPORT_REQUIRED");
  for (const wrong of [
    { ...image, bytes: Buffer.from("<svg/>") },
    { ...image, declaredType: "image/jpeg" },
    { ...image, filename: "synthetic.png.exe" },
    { bytes: Buffer.from("GIF89a synthetic"), declaredType: "image/gif", filename: "synthetic.gif" },
  ]) await rejectsCode(() => kyc.submitPassportImage(ni, wrong), "DOCUMENT_TYPE_NOT_ALLOWED");
  await rejectsCode(() => kyc.submitPassportImage(ni, { ...image, bytes: png.subarray(0, 50) }), "DOCUMENT_UNREADABLE");
  const largest = Buffer.concat([png, Buffer.alloc(IDENTITY_DOCUMENT_LIMITS.maxBytes - png.length)]);
  await rejectsCode(() => kyc.submitPassportImage(ni, { ...image, bytes: Buffer.concat([largest, Buffer.alloc(1)]) }), "DOCUMENT_TOO_LARGE");
  storeDown = true;
  await rejectsCode(() => kyc.submitPassportImage(ni, image), "DOCUMENT_STORAGE_UNAVAILABLE");
  storeDown = false;
  assert.deepEqual([(await images(ni)).map((d) => d.scan_status), files.size], [["lost"], 0], "the attempt is on record, and is no image");
  assert.equal(await scanNextDocument(), "none");
  await query(`DELETE FROM verification_document WHERE scan_status = 'lost'`);

  // The store hangs: no database connection waits with it, and a decision made meanwhile counts.
  const slow = await seedUser("non_iranian_individual", "ni4");
  await kyc.submitPassport(slow, { ...passport, passportNumber: "SLOW0001" });
  const setSlow = (status: string) =>
    query(`UPDATE verification_case SET status = $2 WHERE user_account_id = $1 AND case_kind = 'non_iranian_identity'`, [slow, status]);
  for (const [status, answer] of [["approved", "CASE_APPROVED"], ["correction_required", "PASSPORT_REQUIRED"], ["under_review", "pending"]]) {
    let reached = () => {};
    let release = () => {};
    const atStore = new Promise<void>((done) => { reached = done; });
    storeWaits = () => new Promise<void>((done) => { release = done; reached(); });
    const sending = kyc.submitPassportImage(slow, image).then((r) => r.scanStatus as string, code);
    await atStore;
    const { rows: open } = await query<{ n: string }>(
      `SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND state = 'idle in transaction'`);
    assert.equal(open[0].n, "0", "nothing is held while the store writes");
    assert.equal(await scanNextDocument(), "none", "a file that is still coming is not scanned");
    await rejectsCode(() => kyc.submitPassportImage(slow, image), "CASE_UNDER_REVIEW");
    await setSlow(status);
    release();
    assert.equal(await sending, answer);
    await setSlow("under_review");
  }
  storeWaits = null;
  assert.deepEqual((await images(slow)).map((d) => d.scan_status), ["lost", "lost", "pending"]);
  // Corrected while the file was on its way: the image of the earlier passport is not the image of the new one.
  const corrected = await seedUser("non_iranian_individual", "ni5");
  await kyc.submitPassport(corrected, { ...passport, passportNumber: "CORRECT1" });
  storeWaits = async () => {
    await query(`UPDATE verification_case SET status = 'correction_required' WHERE user_account_id = $1 AND case_kind = 'non_iranian_identity'`, [corrected]);
    await kyc.submitPassport(corrected, { ...passport, passportNumber: "CORRECT2" });
  };
  await rejectsCode(() => kyc.submitPassportImage(corrected, image), "PASSPORT_REQUIRED");
  storeWaits = null;
  assert.deepEqual((await images(corrected)).map((d) => [d.scan_status, d.is_current]), [["lost", false]]);

  // The service stopped while a file was coming: after a while the person can send it again.
  await query(`UPDATE verification_document SET scan_status = 'receiving' WHERE scan_status = 'pending'`);
  await rejectsCode(() => kyc.submitPassportImage(slow, image), "CASE_UNDER_REVIEW");
  await query(`UPDATE verification_document SET uploaded_at = NOW() - INTERVAL '6 minutes' WHERE scan_status = 'receiving'`);
  await kyc.submitPassportImage(slow, image);
  assert.deepEqual((await images(slow)).map((d) => d.scan_status).sort(), ["lost", "lost", "lost", "pending"]);
  assert.equal(await scanNextDocument(), "clean");
  files.clear();
  scans = 0;

  // Two requests at once: one file, in quarantine.
  const uploads = await Promise.allSettled([kyc.submitPassportImage(ni, { ...image, bytes: largest }), kyc.submitPassportImage(ni, image)]);
  assert.deepEqual(uploads.map((r) => (r.status === "fulfilled" ? r.value.scanStatus : code(r.reason))).sort(), ["CASE_UNDER_REVIEW", "pending"]);
  const [kept] = await images(ni);
  assert.deepEqual([(await images(ni)).length, files.size, kept.scan_status, kept.document_code], [1, 1, "pending", "passport_image"]);
  assert.match(kept.object_key, /^identity\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, "the key says nothing about the person or the file");
  await assert.rejects(query(`UPDATE verification_document SET scan_status = 'clean'`), { constraint: "verification_document_scan_check" });

  // Without a verdict the file stays in quarantine and is tried again later, not at once.
  verdict = "throw";
  assert.equal(await scanNextDocument(), "failed");
  assert.equal(await scanNextDocument(), "none");
  // Other bytes than the uploaded ones are never scanned as this file.
  const original = files.get(kept.object_key)!;
  files.set(kept.object_key, Buffer.from("exchanged"));
  verdict = "clean";
  await makeDue();
  const before = scans;
  assert.deepEqual([await scanNextDocument(), scans], ["failed", before]);
  files.set(kept.object_key, original);
  await makeDue();
  // Two copies of the service: one scan.
  assert.deepEqual((await Promise.all([scanNextDocument(), scanNextDocument()])).sort(), ["clean", "none"]);
  assert.equal(scans, before + 1);
  await makeDue();
  assert.equal(await scanNextDocument(), "none", "a clean file is final");
  assert.deepEqual((await images(ni)).map((d) => [d.scan_status, d.scan_attempts]), [["clean", 3]]);
  await rejectsCode(() => kyc.submitPassportImage(ni, image), "CASE_UNDER_REVIEW");

  // An infected file is final and stays on record; the person may send another one.
  const shownImage = async (user: string) => (await status.forUser(user))?.passportImage;
  assert.deepEqual([await shownImage(ir), await shownImage(lastDay), await shownImage(ni)], [null, "missing", "clean"]);
  verdict = "infected";
  await kyc.submitPassportImage(lastDay, image);
  assert.equal(await shownImage(lastDay), "scanning");
  assert.equal(await scanNextDocument(), "infected");
  assert.equal(await shownImage(lastDay), "infected");
  verdict = "clean";
  await kyc.submitPassportImage(lastDay, image);
  assert.equal(await scanNextDocument(), "clean");
  assert.equal(await shownImage(lastDay), "clean");
  assert.deepEqual((await images(lastDay)).map((d) => d.scan_status), ["infected", "clean"]);

  // A corrected passport needs its own image; the file of the earlier one is kept (D-221 item 5).
  await query(`UPDATE verification_case SET status = 'correction_required' WHERE user_account_id = $1 AND case_kind = 'non_iranian_identity'`, [lastDay]);
  await rejectsCode(() => kyc.submitPassportImage(lastDay, image), "PASSPORT_REQUIRED");
  await kyc.submitPassport(lastDay, { ...passport, passportNumber: "LASTDAY2" });
  assert.equal(await shownImage(lastDay), "missing", "the image of the earlier passport is not one of this");
  await kyc.submitPassportImage(lastDay, image);
  assert.deepEqual((await images(lastDay)).map((d) => d.is_current), [false, false, true]);
  assert.equal(files.size, 4, "no file is removed");
  await query(`UPDATE verification_case SET status = 'approved' WHERE user_account_id = $1 AND case_kind = 'non_iranian_identity'`, [lastDay]);
  await rejectsCode(() => kyc.submitPassportImage(lastDay, image), "CASE_APPROVED");
  setIdentityDocumentPipeline(undefined);

  // ---------- Legal entity ----------
  const le = await seedUser("legal_entity_operator", "le1");
  const org = uuidv4();
  await query(
    `INSERT INTO organization (organization_id, legal_name, country_of_incorporation, company_registration_info, created_at, updated_at)
     VALUES ($1,'Synthetic Oil Co','IR','synthetic',NOW(),NOW())`,
    [org],
  );
  await query(
    `INSERT INTO organization_operator (user_account_id, organization_id, ceo_full_name, ceo_identity_info, created_at)
     VALUES ($1,$2,'Synthetic CEO','synthetic',NOW())`,
    [le, org],
  );
  // Corporate KYB (D-140 §4, D-144 amendment): provider-backed checks on three independent cases.
  providerCalls = 0;
  await rejectsCode(() => kyc.submitCompanyVerification(le, { companyNationalId: COMPANY_ID, ceoNationalCode: CEO_CODE }), "PROVIDER_NOT_ENABLED");
  assert.equal(providerCalls, 0, "disabled KYB makes no provider call");
  await rejectsCode(() => kyc.submitCompanyVerification(ir, { companyNationalId: COMPANY_ID, ceoNationalCode: CEO_CODE }), "CATEGORY_MISMATCH");
  writeSettings(dir, { companyInfo: true, boardMembers: true, authorizedSignatories: true, membershipMatch: true }, 4);
  await rejectsCode(() => kyc.submitCompanyVerification(le, { companyNationalId: "123", ceoNationalCode: CEO_CODE }), "VALIDATION");
  await rejectsCode(() => kyc.submitCompanyVerification(le, { companyNationalId: COMPANY_ID, ceoNationalCode: "12" }), "VALIDATION");

  // One service that is not available holds back its own case and no other, and is not asked.
  const alone = await seedUser("legal_entity_operator", "le-alone");
  const aloneOrg = uuidv4();
  await query(
    `INSERT INTO organization (organization_id, legal_name, country_of_incorporation, company_registration_info, created_at, updated_at)
     VALUES ($1,'Synthetic Alone Co','IR','synthetic',NOW(),NOW())`,
    [aloneOrg],
  );
  await query(
    `INSERT INTO organization_operator (user_account_id, organization_id, ceo_full_name, ceo_identity_info, created_at)
     VALUES ($1,$2,'Synthetic CEO','synthetic',NOW())`,
    [alone, aloneOrg],
  );
  const aloneForm = { companyNationalId: "30303030303", ceoNationalCode: CEO_CODE };
  writeSettings(dir, { companyInfo: true, boardMembers: true, authorizedSignatories: false }, 4);
  assert.equal((await status.forUser(alone))?.providers.corporateKyb, true);
  kybCalls.length = 0;
  assert.deepEqual(await kyc.submitCompanyVerification(alone, aloneForm), {
    companyKybStatus: "under_review", ceoStatus: "in_progress", authorityStatus: "in_progress", temporarilyUnavailable: false,
    servicesNotAvailable: ["authorizedSignatories"],
  });
  assert.deepEqual(kybCalls, ["companyInfo", "boardMembers"]);
  const authorityChecks = async () => (await query(
    `SELECT 1 FROM verification_check k JOIN verification_case c USING (verification_case_id) WHERE c.user_account_id = $1 AND c.case_kind = 'authority'`, [alone],
  )).rowCount;
  assert.equal(await authorityChecks(), 0, "a check that did not run is not recorded");
  // Of the open cases none can be checked: nothing is asked and nothing changes.
  writeSettings(dir, { companyInfo: true, boardMembers: false, authorizedSignatories: false }, 4);
  kybCalls.length = 0;
  await rejectsCode(() => kyc.submitCompanyVerification(alone, aloneForm), "PROVIDER_NOT_ENABLED");
  assert.deepEqual(kybCalls, []);
  // The service arrives: only its case is still to be checked, and it goes to review.
  writeSettings(dir, { companyInfo: true, boardMembers: false, authorizedSignatories: true }, 4);
  assert.deepEqual(await kyc.submitCompanyVerification(alone, aloneForm), {
    companyKybStatus: "under_review", ceoStatus: "in_progress", authorityStatus: "under_review", temporarilyUnavailable: false,
    servicesNotAvailable: [],
  }, "the board listing is there; the CEO case waits for the person and not for the service");
  assert.deepEqual([kybCalls, await authorityChecks()], [["authorizedSignatories"], 1]);
  // Everything has been asked: the same form changes nothing and costs nothing.
  kybCalls.length = 0;
  assert.deepEqual(await kyc.submitCompanyVerification(alone, aloneForm), {
    companyKybStatus: "under_review", ceoStatus: "in_progress", authorityStatus: "under_review", temporarilyUnavailable: false, servicesNotAvailable: [],
  });
  assert.deepEqual(kybCalls, []);
  // A request for correction stays readable while its service is not available.
  await support.requestMissingInformation("op-prelim", {
    verificationCaseId: (await caseRow(alone, "authority"))[0].verification_case_id, reason: "Signing notice unclear", authorizationBasis: BASIS,
  });
  await support.requestMissingInformation("op-prelim", {
    verificationCaseId: (await caseRow(alone, "company_kyb"))[0].verification_case_id, reason: "Registry status unclear", authorizationBasis: BASIS,
  });
  writeSettings(dir, { companyInfo: true, boardMembers: true, authorizedSignatories: false }, 4);
  assert.equal((await kyc.submitCompanyVerification(alone, aloneForm)).authorityStatus, "correction_required");
  assert.deepEqual(kybCalls, ["companyInfo"]);
  assert.equal((await caseRow(alone, "authority"))[0].decision_reason, "Signing notice unclear");
  writeSettings(dir, { companyInfo: true, boardMembers: true, authorizedSignatories: true, membershipMatch: true }, 4);

  // Other identifiers while the board listing cannot be asked: the listing for the earlier ones counts for nothing.
  const moved = await seedUser("legal_entity_operator", "le-moved");
  const movedOrg = uuidv4();
  await query(
    `INSERT INTO organization (organization_id, legal_name, country_of_incorporation, company_registration_info, created_at, updated_at)
     VALUES ($1,'Synthetic Moved Co','IR','synthetic',NOW(),NOW())`, [movedOrg]);
  await query(
    `INSERT INTO organization_operator (user_account_id, organization_id, ceo_full_name, ceo_identity_info, created_at)
     VALUES ($1,$2,'Synthetic CEO','synthetic',NOW())`, [moved, movedOrg]);
  const listed = async () => (await status.forUser(moved))?.representative?.boardListingFinished;
  const openAll = () => query(`UPDATE verification_case SET status = 'correction_required' WHERE user_account_id = $1`, [moved]);
  const prove = async (mobile: string) => {
    shahkarValid = true;
    await query(`UPDATE auth_challenge SET created_at = created_at - INTERVAL '3 minutes' WHERE user_account_id = $1`, [moved]);
    await kyc.startOwnershipMatch(moved, mobile);
    const issued = await kyc.startMobilePossession(moved);
    if (issued.alreadyVerified) throw new Error("unreachable");
    await kyc.completeMobilePossession(moved, issued.challengeId, smsSent[smsSent.length - 1].code);
    return (await kyc.submitVisualKyc(moved, video())).caseStatus;
  };
  const firstForm = { companyNationalId: "40404040404", ceoNationalCode: CEO_CODE };
  await kyc.submitCompanyVerification(moved, firstForm);
  assert.equal(await listed(), true);
  await openAll();
  writeSettings(dir, { companyInfo: true, boardMembers: false, authorizedSignatories: true }, 4);
  const anotherCeo = { ...firstForm, ceoNationalCode: NATIONAL_ID };
  assert.deepEqual((await kyc.submitCompanyVerification(moved, anotherCeo)).servicesNotAvailable, ["boardMembers"]);
  assert.equal(await listed(), false, "another CEO");
  assert.equal(await prove("09120000011"), "in_progress", "the person's steps alone do not bring the case to review");
  assert.equal((await caseRow(moved, "ceo_kyc"))[0].status, "in_progress");
  writeSettings(dir, { companyInfo: true, boardMembers: true, authorizedSignatories: true }, 4);
  assert.equal((await kyc.submitCompanyVerification(moved, anotherCeo)).ceoStatus, "under_review");
  assert.equal(await listed(), true);
  await openAll();
  await query(`UPDATE organization_operator SET ceo_identity_evidence_at = NULL WHERE user_account_id = $1`, [moved]);
  writeSettings(dir, { companyInfo: true, boardMembers: false, authorizedSignatories: true }, 4);
  await kyc.submitCompanyVerification(moved, { ...anotherCeo, companyNationalId: "50505050505" });
  assert.equal(await listed(), false, "another company");
  assert.deepEqual(await kyc.submitVisualKyc(moved, video()), { caseStatus: "in_progress" });
  writeSettings(dir, { companyInfo: true, boardMembers: true, authorizedSignatories: true, membershipMatch: true }, 4);

  // Board listing outage: only the CEO case stays open for a retry (D-120).
  kybDown.add("boardMembers");
  const first = await kyc.submitCompanyVerification(le, { companyNationalId: COMPANY_ID, ceoNationalCode: CEO_CODE });
  kybDown.clear();
  assert.deepEqual(first, { companyKybStatus: "under_review", ceoStatus: "in_progress", authorityStatus: "under_review", temporarilyUnavailable: true, servicesNotAvailable: [] });
  const companyCaseOf = { ceo: (await caseRow(le, "ceo_kyc"))[0].verification_case_id };
  await rejectsCode(
    () => kyc.submitCompanyVerification(le, { companyNationalId: "20202020202", ceoNationalCode: CEO_CODE }),
    "IDENTIFIERS_LOCKED",
  );
  kybCalls.length = 0;
  const retry = await kyc.submitCompanyVerification(le, { companyNationalId: COMPANY_ID, ceoNationalCode: CEO_CODE });
  assert.deepEqual(retry, { companyKybStatus: "under_review", ceoStatus: "in_progress", authorityStatus: "under_review", temporarilyUnavailable: false, servicesNotAvailable: [] });
  assert.deepEqual(kybCalls, ["boardMembers"], "only the open case is re-checked; membership matching stays off while its contract is pending");

  // ---------- The person named as CEO proves their own identity on the CEO case (D-282, TD-041) ----------
  const ceoStatus = async () => (await caseRow(le, "ceo_kyc"))[0].status;
  const half = async () => (await status.forUser(le))?.representative;
  assert.deepEqual(await half(), { boardListingFinished: true, identityEvidenceRecorded: false });
  assert.equal((await status.forUser(ir))?.representative, null);
  await rejectsCode(() => support.decideVerificationCase("op-decider", { verificationCaseId: companyCaseOf.ceo, outcome: "approved", reason: "x" }), "CASE_NOT_SUBMITTED");
  await rejectsCode(() => kyc.startOwnershipMatch(le), "MOBILE_NOT_RECORDED");
  await rejectsCode(() => kyc.startOwnershipMatch(le, "0912"), "VALIDATION");
  await rejectsCode(() => kyc.startOwnershipMatch(other, "09120000009"), "VALIDATION");
  await rejectsCode(() => kyc.startMobilePossession(le), "OWNERSHIP_REQUIRED");
  await rejectsCode(() => kyc.submitVisualKyc(le, video()), "PREREQUISITES_INCOMPLETE");

  // Trying numbers against one national code is limited.
  shahkarValid = false;
  for (let i = 0; i < 5; i += 1) assert.equal((await kyc.startOwnershipMatch(le, `0912000010${i}`)).ownershipMatchStatus, "mismatched");
  providerCalls = 0;
  await rejectsCode(() => kyc.startOwnershipMatch(le, "09120000106"), "TOO_MANY_ATTEMPTS");
  assert.equal(providerCalls, 0);
  assert.equal((await status.forUser(le))?.mobile.recorded, false, "a number that did not match is not kept");
  await query(`UPDATE verification_check SET recorded_at = recorded_at - INTERVAL '25 hours' WHERE result = 'mismatched'`);
  shahkarValid = true;

  // The person may use the number of their own account; that one keeps its proof.
  assert.equal((await kyc.startOwnershipMatch(le, "۰۹۱۲۱۲۳۴۵۶۷")).ownershipMatchStatus, "matched");
  const early = await kyc.startMobilePossession(le);
  if (early.alreadyVerified) throw new Error("unreachable");
  const earlyCode = smsSent[smsSent.length - 1].code;
  // A code for the earlier number does not confirm the new one.
  assert.equal((await kyc.startOwnershipMatch(le, "09120000001")).ownershipMatchStatus, "matched");
  await rejectsCode(() => kyc.completeMobilePossession(le, early.challengeId, earlyCode), "IDENTITY_DATA_CHANGED");
  assert.equal((await status.forUser(le))?.mobile.accessVerified, false);
  assert.equal((await status.forUser(ir))?.mobile.accessVerified, true);
  await query(`UPDATE auth_challenge SET created_at = created_at - INTERVAL '3 minutes' WHERE user_account_id = $1`, [le]);
  // The same when the number changes while the message is on its way.
  duringSms = async () => {
    duringSms = async () => undefined;
    await kyc.startOwnershipMatch(le, "09120000002");
  };
  const overtaken = await kyc.startMobilePossession(le);
  if (overtaken.alreadyVerified) throw new Error("unreachable");
  await rejectsCode(() => kyc.completeMobilePossession(le, overtaken.challengeId, smsSent[smsSent.length - 1].code), "IDENTITY_DATA_CHANGED");
  await query(`UPDATE auth_challenge SET created_at = created_at - INTERVAL '3 minutes' WHERE user_account_id = $1`, [le]);

  const confirm = async () => {
    const issued = await kyc.startMobilePossession(le);
    if (issued.alreadyVerified) throw new Error("unreachable");
    assert.equal(smsSent[smsSent.length - 1].recipient, "09120000002");
    await kyc.completeMobilePossession(le, issued.challengeId, smsSent[smsSent.length - 1].code);
  };
  await confirm();
  assert.equal(await ceoStatus(), "in_progress");
  shahkarValid = false;
  assert.equal((await kyc.startOwnershipMatch(le, "09120000005")).ownershipMatchStatus, "mismatched");
  shahkarValid = true;
  assert.equal((await status.forUser(le))?.mobile.accessVerified, true, "a wrong second number leaves the confirmed one");
  assert.deepEqual(await kyc.submitVisualKyc(le, video()), { caseStatus: "under_review" });
  assert.equal(await ceoStatus(), "under_review");
  assert.deepEqual(await half(), { boardListingFinished: true, identityEvidenceRecorded: true });
  await rejectsCode(() => kyc.startOwnershipMatch(le, "09120000003"), "CASE_UNDER_REVIEW");
  // A returned case needs a new video; the company form alone does not bring it back to review.
  await support.requestMissingInformation("op-prelim", { verificationCaseId: companyCaseOf.ceo, reason: "Dark video", authorizationBasis: BASIS });
  assert.deepEqual(await half(), { boardListingFinished: true, identityEvidenceRecorded: false });
  assert.equal((await kyc.submitCompanyVerification(le, { companyNationalId: COMPANY_ID, ceoNationalCode: CEO_CODE })).ceoStatus, "in_progress");
  await rejectsCode(() => support.decideVerificationCase("op-decider", { verificationCaseId: companyCaseOf.ceo, outcome: "approved", reason: "x" }), "CASE_NOT_SUBMITTED");
  assert.equal((await status.forUser(le))?.mobile.accessVerified, true, "the confirmed number stays");
  assert.deepEqual(await kyc.submitVisualKyc(le, video()), { caseStatus: "under_review" });
  assert.deepEqual(await half(), { boardListingFinished: true, identityEvidenceRecorded: true });

  const kybEvidence = async (kind: string) =>
    (
      await query<{ purpose: string; result: string; operation: string | null; listed: boolean | null; roles: string[] | null; cats: string[] | null }>(
        `SELECT k.check_purpose AS purpose, k.result, b.operation, b.subject_listed AS listed, b.subject_roles AS roles,
                b.signature_categories AS cats
         FROM verification_check k JOIN verification_case c USING (verification_case_id)
         LEFT JOIN kyb_check_result b USING (verification_check_id)
         WHERE c.user_account_id = $1 AND c.case_kind = $2 ORDER BY k.recorded_at ASC`,
        [le, kind],
      )
    ).rows;
  const companyEvidence = await kybEvidence("company_kyb");
  assert.deepEqual(companyEvidence.map((r) => [r.purpose, r.result, r.operation]), [["company_registration", "passed", "company_info"]]);
  const ceoEvidence = await kybEvidence("ceo_kyc");
  assert.deepEqual(
    ceoEvidence.filter((r) => r.purpose.startsWith("ceo_")).map((r) => [r.purpose, r.result]),
    [["ceo_board_listing", "technical_failure"], ["ceo_board_listing", "matched"], ["ceo_board_listing", "matched"]],
  );
  assert.equal(ceoEvidence.filter((r) => r.purpose === "ceo_board_listing")[1].listed, true);
  const authorityEvidence = await kybEvidence("authority");
  assert.deepEqual(authorityEvidence.map((r) => [r.purpose, r.result, r.listed]), [["authorized_signatory_listing", "matched", true]]);
  assert.deepEqual(authorityEvidence[0].cats, ["obligatory"]);

  // Independent review: correction on the company case, resubmission re-runs only company info.
  const companyCase = (await caseRow(le, "company_kyb"))[0].verification_case_id;
  const ceoCase = (await caseRow(le, "ceo_kyc"))[0].verification_case_id;
  const authorityCase = (await caseRow(le, "authority"))[0].verification_case_id;
  await support.requestMissingInformation("op-prelim", { verificationCaseId: companyCase, reason: "Registry status unclear", authorizationBasis: BASIS });
  kybCalls.length = 0;
  const resubmitted = await kyc.submitCompanyVerification(le, { companyNationalId: COMPANY_ID, ceoNationalCode: CEO_CODE });
  assert.equal(resubmitted.companyKybStatus, "under_review");
  assert.deepEqual(kybCalls, ["companyInfo"]);

  // An approval of a company case takes two people, and the first one counts only for the case that person saw.
  const AWAITING = { decided: false, outcome: "awaiting_second_approval" };
  const approve = (operator: string, id: string) => support.decideVerificationCase(operator, { verificationCaseId: id, outcome: "approved", reason: "Listing reviewed" });
  assert.deepEqual(await approve("op-one", companyCase), AWAITING);
  await rejectsCode(() => approve("op-one", companyCase), "SECOND_APPROVER_REQUIRED");
  assert.equal((await caseRow(le, "company_kyb"))[0].status, "under_review");
  assert.equal((await query(`SELECT 1 FROM organization WHERE organization_id = $1 AND trading_party_id IS NOT NULL`, [org])).rowCount, 0, "a first approval creates nothing");
  assert.equal((await query(`SELECT 1 FROM verification_check WHERE verification_case_id = $1 AND provider_operation = 'support_final_decision'`, [companyCase])).rowCount, 0);
  await support.requestMissingInformation("op-prelim", { verificationCaseId: companyCase, reason: "Once more", authorizationBasis: BASIS });
  await kyc.submitCompanyVerification(le, { companyNationalId: COMPANY_ID, ceoNationalCode: CEO_CODE });
  assert.deepEqual(await approve("op-two", companyCase), AWAITING, "the earlier approval ended with the return of the case");

  // Decisions are independent: signing authority approved, CEO relationship rejected by one person.
  assert.deepEqual(await approve("op-one", authorityCase), AWAITING);
  assert.deepEqual(await approve("op-decider", authorityCase), { decided: true, outcome: "approved" });
  await support.decideVerificationCase("op-decider", { verificationCaseId: ceoCase, outcome: "rejected", reason: "Not the registered CEO" });
  assert.equal((await caseRow(le, "company_kyb"))[0].status, "under_review");
  const authorityRow = await query<{ signing_authority_status: string; is_active_v1: boolean; status: string }>(
    `SELECT ra.signing_authority_status, ra.is_active_v1, ra.status FROM representative_authority ra
     JOIN verification_case c ON c.party_id = ra.representative_authority_id
     WHERE c.verification_case_id = $1`,
    [authorityCase],
  );
  // The CEO case was rejected, so an established signing authority alone activates nobody.
  assert.deepEqual(authorityRow.rows[0], { signing_authority_status: "established", is_active_v1: false, status: "pending" });
  await rejectsCode(() => kyc.submitCompanyVerification(le, { companyNationalId: COMPANY_ID, ceoNationalCode: CEO_CODE }), "CASE_UNDER_REVIEW");

  me = await status.forUser(le);
  assert.equal(me?.participationBlocked, true);
  assert.equal(me?.companyIdentifiersRecorded, true);
  assert.equal(me?.providers.corporateKyb, true);
  assert.equal(JSON.stringify(me).includes(CEO_CODE), false, "status never echoes identifiers");
  assert.equal(JSON.stringify(me).includes(COMPANY_ID), false, "status never echoes identifiers");

  // ---------- Another CEO starts the personal proof again ----------
  const le2 = await seedUser("legal_entity_operator", "le2");
  const org2 = uuidv4();
  await query(
    `INSERT INTO organization (organization_id, legal_name, country_of_incorporation, company_registration_info, created_at, updated_at)
     VALUES ($1,'Synthetic Second Co','IR','synthetic',NOW(),NOW())`, [org2]);
  await query(
    `INSERT INTO organization_operator (user_account_id, organization_id, ceo_full_name, ceo_identity_info, created_at)
     VALUES ($1,$2,'Synthetic CEO','synthetic',NOW())`, [le2, org2]);
  await rejectsCode(() => kyc.startOwnershipMatch(le2, "09120000004"), "COMPANY_IDENTIFIERS_REQUIRED");
  for (const name of ["companyInfo", "boardMembers", "authorizedSignatories"]) kybDown.add(name);
  const company2 = { companyNationalId: "20202020202", ceoNationalCode: CEO_CODE };
  await kyc.submitCompanyVerification(le2, company2);
  await kyc.startOwnershipMatch(le2, "09120000004");
  const issued2 = await kyc.startMobilePossession(le2);
  if (issued2.alreadyVerified) throw new Error("unreachable");
  await kyc.completeMobilePossession(le2, issued2.challengeId, smsSent[smsSent.length - 1].code);
  assert.deepEqual(await kyc.submitVisualKyc(le2, video()), { caseStatus: "in_progress" }, "the board listing is still missing");
  assert.deepEqual((await status.forUser(le2))?.representative, { boardListingFinished: false, identityEvidenceRecorded: true });
  await kyc.submitCompanyVerification(le2, company2);
  assert.equal((await status.forUser(le2))?.representative?.identityEvidenceRecorded, true, "a retry for the same person keeps the evidence");
  await kyc.submitCompanyVerification(le2, { ...company2, ceoNationalCode: NATIONAL_ID });
  kybDown.clear();
  me = await status.forUser(le2);
  assert.deepEqual([me?.representative?.identityEvidenceRecorded, me?.mobile.ownershipMatchStatus, me?.mobile.accessVerified], [false, "not_recorded", false]);
  assert.equal((await kyc.submitCompanyVerification(le2, { ...company2, ceoNationalCode: NATIONAL_ID })).ceoStatus, "in_progress");

  // ---------- A CEO case approved before the personal steps existed (D-290) ----------
  await query(`UPDATE verification_case SET status = 'approved' WHERE user_account_id = $1`, [le2]);
  assert.equal((await kyc.startOwnershipMatch(le2, "09120000004")).ownershipMatchStatus, "matched");
  await query(`UPDATE auth_challenge SET created_at = created_at - INTERVAL '3 minutes' WHERE user_account_id = $1`, [le2]);
  const issued3 = await kyc.startMobilePossession(le2);
  if (issued3.alreadyVerified) throw new Error("unreachable");
  await kyc.completeMobilePossession(le2, issued3.challengeId, smsSent[smsSent.length - 1].code);
  assert.deepEqual(await kyc.submitVisualKyc(le2, video()), { caseStatus: "approved" });
  assert.equal((await caseRow(le2, "ceo_kyc"))[0].status, "approved", "the approval stays as it was");
  assert.equal((await status.forUser(le2))?.representative?.identityEvidenceRecorded, true);
  await rejectsCode(() => kyc.submitVisualKyc(le2, video()), "CASE_APPROVED");
  await rejectsCode(() => kyc.startOwnershipMatch(le2, "09120000006"), "CASE_APPROVED");
  await rejectsCode(() => kyc.submitCompanyVerification(le2, company2), "CASE_APPROVED");
  // A reviewer asks for another video: the applicant sees why, and the step closes again with the new one.
  const ceoView = async () => (await status.forUser(le2))?.verificationCases.find((c) => c.caseKind === "ceo_kyc");
  assert.equal((await ceoView())?.correctionReason, null);
  await support.requestNewVideo("op-decider", { verificationCaseId: (await caseRow(le2, "ceo_kyc"))[0].verification_case_id, reason: "Face not visible" });
  assert.deepEqual([(await ceoView())?.status, (await ceoView())?.correctionReason], ["approved", "Face not visible"]);
  assert.deepEqual(await kyc.submitVisualKyc(le2, video()), { caseStatus: "approved" });
  assert.equal((await ceoView())?.correctionReason, null);

  // A rejected case of the company closes the personal steps of an approved, a returned and an open CEO case.
  await support.requestNewVideo("op-decider", { verificationCaseId: (await caseRow(le2, "ceo_kyc"))[0].verification_case_id, reason: "Face not visible" });
  const setCase = async (kind: string, next: string) =>
    query(`UPDATE verification_case SET status = $3 WHERE user_account_id = $1 AND case_kind = $2`, [le2, kind, next]);
  const form2 = { ...company2, ceoNationalCode: NATIONAL_ID };
  for (const refused of ["authority", "company_kyb"]) {
    await setCase(refused, "rejected");
    assert.equal((await ceoView())?.correctionReason, null);
    for (const ceo of ["approved", "correction_required", "in_progress"]) {
      await setCase("ceo_kyc", ceo);
      await rejectsCode(() => kyc.submitVisualKyc(le2, video()), "CASE_REJECTED");
      await rejectsCode(() => kyc.startOwnershipMatch(le2, "09120000006"), "CASE_REJECTED");
      await rejectsCode(() => kyc.startMobilePossession(le2), "CASE_REJECTED");
      if (ceo !== "approved") await rejectsCode(() => kyc.submitCompanyVerification(le2, form2), "CASE_REJECTED");
      assert.equal((await ceoView())?.status, ceo, `${refused} rejected: the CEO case stays ${ceo}`);
      assert.equal((await status.forUser(le2))?.representative?.identityEvidenceRecorded, false);
    }
    await setCase("ceo_kyc", "approved");
    await setCase(refused, "approved");
  }
  // The company form still serves the other open case, and leaves the CEO case where it is.
  await setCase("company_kyb", "rejected");
  await setCase("ceo_kyc", "in_progress");
  await setCase("authority", "correction_required");
  await query(`UPDATE organization_operator SET ceo_identity_evidence_at = NOW() WHERE user_account_id = $1`, [le2]);
  const partly = await kyc.submitCompanyVerification(le2, form2);
  assert.deepEqual([partly.companyKybStatus, partly.ceoStatus, partly.authorityStatus], ["rejected", "in_progress", "under_review"]);
  await setCase("company_kyb", "approved");
  await query(`UPDATE organization_operator SET ceo_identity_evidence_at = NULL WHERE user_account_id = $1`, [le2]);
  // The newest case of a kind counts: a later one opens the steps again.
  await setCase("authority", "rejected");
  await setCase("ceo_kyc", "correction_required");
  await rejectsCode(() => kyc.submitVisualKyc(le2, video()), "CASE_REJECTED");
  await query(
    `INSERT INTO verification_case (verification_case_id, party_type, party_id, user_account_id, case_kind, status, created_at, updated_at)
     VALUES ($1,'representative_authority',$2,$3,'authority','under_review',clock_timestamp(),clock_timestamp())`, [uuidv4(), uuidv4(), le2]);
  assert.deepEqual(await kyc.submitVisualKyc(le2, video()), { caseStatus: "under_review" });
  await setCase("ceo_kyc", "in_progress");
  assert.equal((await kyc.submitCompanyVerification(le2, form2)).ceoStatus, "under_review");

  // Without the consent of the step nothing is asked, stored or counted: the mobile match and the Iranian company form.
  await query(`ALTER TABLE user_account DISABLE TRIGGER synthetic_consent`);
  const silent = await seedUser("iranian_individual", "silent");
  await query(`INSERT INTO iranian_national_identity (user_account_id, national_id_number, created_at) VALUES ($1,'0011111111',NOW())`, [silent]);
  await seedMobile(silent, "+989121111111");
  const silentCompany = await seedUser("legal_entity_operator", "silent-company");
  await query(`ALTER TABLE user_account ENABLE TRIGGER synthetic_consent`);
  providerCalls = 0;
  await rejectsCode(() => kyc.startOwnershipMatch(silent), "CONSENT_REQUIRED");
  await rejectsCode(() => kyc.submitCompanyVerification(silentCompany, { companyNationalId: "70707070707", ceoNationalCode: CEO_CODE }), "CONSENT_REQUIRED");
  assert.equal(providerCalls, 0);
  assert.equal((await query(`SELECT 1 FROM verification_case WHERE user_account_id = ANY($1)`, [[silent, silentCompany]])).rowCount, 0);
  assert.equal((await query(`SELECT 1 FROM provider_call_attempt WHERE user_account_id = ANY($1)`, [[silent, silentCompany]])).rowCount, 0);
  await query(`UPDATE mobile_contact SET ownership_match_status = 'matched' WHERE user_account_id = $1`, [silent]);
  assert.equal((await kyc.startOwnershipMatch(silent)).alreadyMatched, true, "a finished match is not asked for again");

  // ---------- Redaction ----------
  process.stdout.write = origOut;
  process.stderr.write = origErr;
  const dump = await query<{ t: string }>(
    `SELECT COALESCE((SELECT string_agg(row_to_json(c)::text, ' ') FROM verification_check c), '') || ' ' ||
            COALESCE((SELECT string_agg(row_to_json(a)::text, ' ') FROM verification_decision_audit a), '') || ' ' ||
            COALESCE((SELECT string_agg(row_to_json(v)::text, ' ') FROM verification_case v), '') AS t`,
  );
  const stored = dump.rows[0]?.t ?? "";
  const challenges = await query<{ t: string }>(`SELECT string_agg(row_to_json(a)::text, ' ') AS t FROM auth_challenge a`);
  const all = `${stored} ${challenges.rows[0]?.t ?? ""}`;
  for (const needle of [SECRET, SMS_CLIENT_SECRET, "synthetic-service-token", smsCode, NATIONAL_ID, CEO_CODE, "synthetic-token", "synthetic-video-bytes"]) {
    assert.equal(all.includes(needle), false, `stored data must not contain ${needle === SECRET ? "the secret" : "a sensitive value"}`);
    assert.equal(logged.join("").includes(needle), false, "logs must not contain sensitive values");
  }

  setFinnotechKycFetch(null);
  await vault.close();
  sms.close();
  await closePool();
  console.log("kyc-journey.test.ts: ok");
}

run().catch(async (err) => {
  console.error(err);
  await closePool().catch(() => undefined);
  process.exit(1);
});
