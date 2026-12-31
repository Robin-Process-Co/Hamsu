/** The identification inquiry (D-344) on an isolated database, with a synthetic provider and synthetic identities. */
import { strict as assert } from "assert";
import { HttpException } from "@nestjs/common";
import { v4 as uuidv4 } from "uuid";
import { query } from "../db";
import { putFinnotechBundle, startFakeVault } from "../finnotech-fake-vault.test-helper";
import { clearIdentityFinnotechTokenCache } from "../finnotech-runtime";
import { closePool, resetIdentitySchemaForTests } from "../otp/otp-test-harness";
import { SupportService } from "../support.service";
import { setFinnotechKycFetch, type IdentificationInquiryFacts } from "./finnotech-kyc.client";
import { inquireIdentity, inquireWithVideo, judgeInquiry, type InquirySubject } from "./identity-inquiry";

const code = (work: Promise<unknown>) => work.then(() => "ok", (err) => {
  if (!(err instanceof HttpException)) throw err;
  return (err.getResponse() as { code: string }).code;
});
const support = new SupportService();

function judged() {
  const facts = (change: Partial<IdentificationInquiryFacts>) =>
    ({ outcome: "found" as const, trackId: "t", facts: { firstName: "نام", lastName: "نمونه", birthDate: "13710618", deathStatus: "زنده", ...change } });
  const of = (change: Partial<IdentificationInquiryFacts>) => judgeInquiry(facts(change), "1371/06/18");
  assert.deepEqual(of({}), { result: "matched", lifeStatus: "alive" });
  assert.equal(of({ birthDate: "۱۳۷۱/۰۶/۱۸" }).result, "matched");
  assert.equal(of({ birthDate: "13710619" }).result, "mismatched");
  assert.deepEqual(of({ deathStatus: "مرده" }), { result: "mismatched", lifeStatus: "deceased" });
  // What the answer does not say is not proven.
  assert.deepEqual(of({ deathStatus: null }), { result: "indeterminate", lifeStatus: null });
  assert.deepEqual(of({ deathStatus: "؟" }), { result: "indeterminate", lifeStatus: "unrecognized" });
  assert.equal(of({ birthDate: null }).result, "indeterminate");
  assert.equal(of({ birthDate: "1371" }).result, "indeterminate");
  assert.equal(judgeInquiry({ outcome: "not_conclusive", trackId: "t", errorCode: null }, "1371/06/18").result, "indeterminate");
  assert.equal(judgeInquiry({ outcome: "technical_failure", trackId: "t" }, "1371/06/18").result, "technical_failure");
}

async function run() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required for identity-inquiry.test.ts");
  judged();
  await resetIdentitySchemaForTests();
  const vault = await startFakeVault();
  const serve = (on: boolean) => {
    putFinnotechBundle(vault, { nid: "0099999999", secret: "synth-inquiry-secret", services: { identificationInquiry: on } });
    clearIdentityFinnotechTokenCache();
  };
  let asked = 0;
  let answer: () => Response = () => json({});
  const json = (result: object, status = 200) => new Response(JSON.stringify({ status: status === 200 ? "DONE" : "FAILED", result }), { status });
  const person = (change: object = {}) => () => json({ firstName: "نام", lastName: "نمونه", birthDate: "13710618", deathStatus: "زنده ", ...change });
  setFinnotechKycFetch(async (url) => {
    if (url.includes("/oauth2/token")) return json({ value: "synthetic", lifeTime: 600_000 });
    asked += 1;
    return answer();
  });

  let n = 0;
  const applicant = async (): Promise<InquirySubject & { id: string }> => {
    const [user, id, nationalCode] = [uuidv4(), uuidv4(), `00111111${String((n += 1)).padStart(2, "0")}`];
    await query(
      `INSERT INTO user_account (user_account_id, account_category, email, email_verified_at, password_set_at, password_hash,
         registration_lifecycle, status, is_foreign, created_at, updated_at)
       VALUES ($1,'iranian_individual',$2,NOW(),NOW(),'x','active_restricted','active',FALSE,NOW(),NOW())`, [user, `${user}@example.test`]);
    await query(`INSERT INTO iranian_national_identity (user_account_id, national_id_number, created_at) VALUES ($1,$2,NOW())`, [user, nationalCode]);
    await query(
      `INSERT INTO verification_case (verification_case_id, party_type, party_id, user_account_id, case_kind, status, created_at, updated_at)
       VALUES ($1,'natural_person',$2,$2,'iranian_individual_kyc','under_review',NOW(),NOW())`, [id, user]);
    return { userAccountId: user, caseKind: "iranian_individual_kyc", nationalCode, birthDate: "1371/06/18", id };
  };
  const results = async (s: { id: string }) => (await query<{ result: string }>(
    `SELECT result FROM verification_check WHERE verification_case_id = $1 AND check_purpose = 'national_identity' ORDER BY recorded_at`, [s.id])).rows.map((r) => r.result);
  const approve = (s: { id: string }) => code(support.decideVerificationCase("op", { verificationCaseId: s.id, outcome: "approved", reason: "Reviewed" }));
  const repeat = (s: { id: string }) => support.repeatIdentityInquiry("op", { verificationCaseId: s.id, reason: "Synthetic" });

  // Switched off: the video goes on, the check is due, and nobody is approved without it.
  const off = await applicant();
  assert.equal(await approve(off), "IDENTITY_NOT_CONFIRMED", "nothing was asked");
  assert.equal(await code(repeat(off)), "IDENTITY_INQUIRY_NOT_POSSIBLE", "no birth date is known");
  serve(false);
  await inquireWithVideo(off);
  assert.deepEqual([asked, await results(off)], [0, ["pending"]]);
  assert.equal(await approve(off), "IDENTITY_NOT_CONFIRMED");
  assert.equal(await code(repeat(off)), "PROVIDER_NOT_ENABLED");
  serve(true);
  answer = person();
  assert.deepEqual(await repeat(off), { result: "matched" });
  assert.deepEqual([asked, await results(off)], [1, ["pending", "matched"]]);
  assert.equal(await code(repeat(off)), "IDENTITY_INQUIRY_NOT_POSSIBLE", "it has matched");
  assert.deepEqual((await query(`SELECT action, outcome, reason, decided_by_actor_id AS actor FROM verification_decision_audit WHERE verification_case_id = $1 ORDER BY decided_at`, [off.id])).rows,
    [{ action: "status_change", outcome: "identity_inquiry_repeated", reason: "Synthetic", actor: "op" }], "only what was really asked is recorded");
  assert.equal(await approve(off), "ok");

  // Once per person: a clear answer is used again, also for a later video. A mismatch rejects nobody.
  const s = await applicant();
  asked = 0;
  answer = person({ birthDate: "13710619" });
  assert.equal(await inquireIdentity(s), "mismatched");
  assert.equal(await inquireIdentity(s), "mismatched");
  assert.equal(asked, 1);
  assert.equal(await approve(s), "IDENTITY_NOT_CONFIRMED");
  assert.equal((await query<{ status: string }>(`SELECT status FROM verification_case WHERE verification_case_id = $1`, [s.id])).rows[0].status, "under_review");
  // With the right date it is asked anew. The earlier date again is no new question, but it counts as the newest.
  const right = { ...s, birthDate: "1371/06/19" };
  assert.equal(await inquireIdentity(right), "matched");
  assert.equal(await inquireIdentity(s), "mismatched");
  assert.equal(await approve(s), "IDENTITY_NOT_CONFIRMED", "the newest birth date counts");
  assert.equal(await inquireIdentity(right), "matched");
  assert.deepEqual([asked, await results(s)], [2, ["mismatched", "matched", "mismatched", "matched"]]);
  // A match for another national code proves nothing for this one.
  await query(`UPDATE iranian_national_identity SET national_id_number = '0099999998' WHERE user_account_id = $1`, [s.userAccountId]);
  assert.equal(await approve(s), "IDENTITY_NOT_CONFIRMED");
  await query(`UPDATE iranian_national_identity SET national_id_number = $2 WHERE user_account_id = $1`, [s.userAccountId, s.nationalCode]);
  assert.equal(await approve(s), "ok");

  // A case that was submitted before the inquiry existed: returned to the applicant, whose next video brings the answer.
  const earlier = await applicant();
  assert.deepEqual([await approve(earlier), await code(repeat(earlier))], ["IDENTITY_NOT_CONFIRMED", "IDENTITY_INQUIRY_NOT_POSSIBLE"]);
  await support.requestMissingInformation("op", { verificationCaseId: earlier.id, reason: "A new video is needed", authorizationBasis: "kyc:preliminary:review" });
  answer = person();
  await inquireWithVideo(earlier);
  await query(`UPDATE verification_case SET status = 'under_review', updated_at = NOW() WHERE verification_case_id = $1`, [earlier.id]);
  assert.deepEqual([await results(earlier), await approve(earlier)], [["matched"], "ok"]);

  // An outage and a refusal are not used again.
  const later = await applicant();
  asked = 0;
  answer = () => json({}, 500);
  assert.equal(await inquireIdentity(later), "technical_failure");
  answer = () => json({}, 400);
  assert.equal(await inquireIdentity(later), "indeterminate");
  assert.equal(await approve(later), "IDENTITY_NOT_CONFIRMED");
  answer = person();
  assert.equal(await inquireIdentity(later), "matched");
  assert.equal(asked, 3);
  assert.equal(await code(support.decideVerificationCase("op", { verificationCaseId: later.id, outcome: "rejected", reason: "Reviewed" })), "ok");
  setFinnotechKycFetch(null);
}

run().then(async () => { console.log("identity-inquiry.test.ts OK"); await closePool(); process.exit(0); })
  .catch(async (err) => { console.error(err); await closePool(); process.exit(1); });
