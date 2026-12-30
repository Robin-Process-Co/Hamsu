/** Identity notices (D-329) on an isolated database: passports, submissions, the switch and the sending. Synthetic records only. */
import { strict as assert } from "assert";
import { v4 as uuidv4 } from "uuid";
import { query, withTransaction } from "../db";
import { KycService } from "../kyc/kyc.service";
import { everyAccountConsents } from "../legal/legal-text.test-helper";
import { OtpChallengeService } from "../otp/otp-challenge.service";
import { closePool, resetIdentitySchemaForTests } from "../otp/otp-test-harness";
import { publishPending } from "./event-worker";
import { IDENTITY_NOTICE_EVENTS, IdentityNoticeWorker, recordPassportNotices } from "./identity-notice";

const kyc = new KycService(new OtpChallengeService());

let seq = 0;
/** The day in Tehran, `days` from today. */
const day = async (days: number) =>
  (await query<{ d: string }>(`SELECT ((clock_timestamp() AT TIME ZONE 'Asia/Tehran')::date + $1::int)::text AS d`, [days])).rows[0].d;
async function account(category: string, status = "active"): Promise<string> {
  const id = uuidv4();
  await query(
    `INSERT INTO user_account (user_account_id, account_category, email, email_verified_at, password_set_at, password_hash,
       registration_lifecycle, status, is_foreign, created_at, updated_at)
     VALUES ($1,$2,$3,NOW(),NOW(),'x','active_restricted',$4,TRUE,NOW(),NOW())`, [id, category, `notice${(seq += 1)}@example.test`, status]);
  return id;
}
async function passport(user: string, days: number, current = true): Promise<void> {
  await query(
    `INSERT INTO passport_document (passport_document_id, user_account_id, country_of_issuance, passport_number, legal_name, nationality_country_codes,
       birth_date, expires_on, is_current, created_at)
     VALUES ($1,$2,'DE',$3,'Synthetic Holder','{DE}','1990-05-20',$4,$5,NOW())`, [uuidv4(), user, `N${String((seq += 1)).padStart(7, "0")}`, await day(days), current]);
}
type Row = { event_type: string; payload: Record<string, unknown> };
const told = async (user: string) => (await query<Row>(
  `SELECT event_type, payload FROM outbox_message WHERE aggregate_id = $1 ORDER BY created_at`, [user])).rows;

async function run() {
  await resetIdentitySchemaForTests();
  await everyAccountConsents();

  // The switch is closed: no notice is recorded, neither by a submission nor by the worker.
  delete process.env.IDENTITY_NOTICE_EVENTS_ENABLED;
  const quiet = await account("non_iranian_individual");
  const stated = { countryOfIssuance: "DE", legalName: "Synthetic Holder", nationalities: ["DE"], birthDate: "1990-05-20", expiresOn: "2090-01-31" };
  await kyc.submitPassport(quiet, { ...stated, passportNumber: "C01X00T47" });
  const off = new IdentityNoticeWorker();
  off.onApplicationBootstrap();
  await off.onModuleDestroy();
  assert.equal((await query(`SELECT 1 FROM outbox_message`)).rowCount, 0);
  process.env.IDENTITY_NOTICE_EVENTS_ENABLED = "true";

  // A submission, and the same one after a reviewer returned it.
  const sender = await account("non_iranian_individual");
  await kyc.submitPassport(sender, { ...stated, passportNumber: "C01X00T48" });
  const [first] = await told(sender);
  const { change_id, changed_at, ...facts } = first.payload;
  assert.match(String(change_id), /^[0-9a-f-]{36}$/);
  assert.equal(new Date(String(changed_at)).toISOString(), changed_at);
  assert.deepEqual([first.event_type, facts], ["identity.verification_status_changed",
    { account_id: sender, party_id: null, party_kind: "natural_person", case_kind: "non_iranian_identity", status: "under_review", complete: false }]);
  const returned = await query<{ id: string }>(
    `UPDATE verification_case SET status = 'correction_required' WHERE user_account_id = $1 AND case_kind = 'non_iranian_identity' RETURNING verification_case_id AS id`, [sender]);
  await query(
    `INSERT INTO verification_decision_audit (verification_decision_audit_id, verification_case_id, action, outcome, reason, decided_by_actor_id,
       permission_key_used, case_kind, previous_status, new_status, decided_at)
     VALUES ($1,$2,'request_missing_info','correction_required','Synthetic','op','kyc:preliminary:review','non_iranian_identity','under_review','correction_required',NOW())`,
    [uuidv4(), returned.rows[0].id]);
  await kyc.submitPassport(sender, { ...stated, passportNumber: "C01X00T48" });
  const again = await told(sender);
  assert.deepEqual([again.length, again[1].event_type, Object.keys(again[1].payload).sort()], [2, "identity.recheck_received", ["account_id", "change_id", "received_at"]]);
  assert.equal(JSON.stringify(again).includes("C01X00T48") || JSON.stringify(again).includes("Holder"), false, "no document number and no name");

  // Each step once, with the days that are really left. The last day itself is told by the step of one day before.
  const cases: Array<[days: number, step: number | null]> = [[31, null], [30, 30], [12, 30], [7, 7], [5, 7], [1, 1], [0, null], [-1, 0], [-30, 0], [-31, null]];
  const holders = [];
  for (const [days, step] of cases) {
    const user = await account("non_iranian_individual");
    await passport(user, days);
    holders.push({ user, days, step });
  }
  const renewed = await account("non_iranian_individual");
  await passport(renewed, 7, false);
  await passport(renewed, 900);
  await passport(await account("non_iranian_individual", "disabled"), 7);
  const due = cases.filter(([, step]) => step !== null).length;
  const both = await Promise.all([recordPassportNotices(), recordPassportNotices()]);
  assert.equal(both[0] + both[1], due, "two at once tell it once");
  assert.equal(await recordPassportNotices(), 0);
  for (const { user, days, step } of holders) {
    const on = await day(days);
    const base = { account_id: user, party_id: null, subject: "person" };
    assert.deepEqual(await told(user), step === null ? [] : step === 0
      ? [{ event_type: "identity.passport_expired", payload: { ...base, expired_on: on } }]
      : [{ event_type: "identity.passport_expiring", payload: { ...base, days_left: days, step, expires_on: on } }], `${days} days`);
  }
  assert.deepEqual(await told(renewed), []);
  // A renewed passport has notices of its own.
  await query(`UPDATE passport_document SET is_current = FALSE WHERE user_account_id = $1`, [holders[3].user]);
  await passport(holders[3].user, 6);
  assert.equal(await recordPassportNotices(), 1);

  // The passport of a foreign company's CEO: the newest submission counts.
  const operator = await account("legal_entity_operator");
  const org = uuidv4();
  await query(
    `INSERT INTO organization (organization_id, legal_name, country_of_incorporation, company_registration_info, created_at, updated_at)
     VALUES ($1,'Synthetic Co','DE','synthetic',NOW(),NOW())`, [org]);
  for (const days of [7, 30]) {
    await query(
      `INSERT INTO foreign_company_submission (foreign_company_submission_id, organization_id, user_account_id, registered_name, country_of_incorporation,
         registration_number, registration_authority, ceo_legal_name, ceo_nationality_country_codes, ceo_birth_date, ceo_passport_country, ceo_passport_number, ceo_passport_expires_on)
       VALUES ($1,$2,$3,'Synthetic Co','DE','HRB 1','Synthetic Register','Synthetic Holder','{DE}','1990-05-20','DE','C01X00T49',$4)`, [uuidv4(), org, operator, await day(days)]);
  }
  assert.equal(await recordPassportNotices(), 1);
  assert.deepEqual((await told(operator)).map(({ payload }) => [payload.subject, payload.step]), [["company_representative", 30]]);

  // A notice and its event exist together or not at all, and a recorded notice stays.
  const undone = await account("non_iranian_individual");
  await passport(undone, 7);
  await query(`ALTER TABLE outbox_message ADD CONSTRAINT synthetic_refusal CHECK (event_type <> 'identity.passport_expiring') NOT VALID`);
  await assert.rejects(recordPassportNotices(), /synthetic_refusal/);
  await query(`ALTER TABLE outbox_message DROP CONSTRAINT synthetic_refusal`);
  assert.equal(await recordPassportNotices(), 1);
  await assert.rejects(query(`DELETE FROM passport_notice`), /rows are permanent/);

  // Sent in the order in which it was recorded; events of other kinds stay.
  await withTransaction((client) => client.query(
    `INSERT INTO outbox_message (outbox_id, event_id, aggregate_id, event_type, schema_version, payload, headers, status, created_at)
     VALUES ($1,$2,$3,'identity.undertaking_due',1,'{}','{}','pending',NOW())`, [uuidv4(), uuidv4(), sender]));
  const sent: string[] = [];
  const count = await publishPending([...IDENTITY_NOTICE_EVENTS], { publish: async (e) => void sent.push(e.event_type) });
  assert.equal(count, sent.length);
  assert.deepEqual(sent.slice(0, 2), ["identity.verification_status_changed", "identity.recheck_received"]);
  assert.deepEqual((await query(`SELECT event_type FROM outbox_message WHERE status = 'pending'`)).rows, [{ event_type: "identity.undertaking_due" }]);
  delete process.env.IDENTITY_NOTICE_EVENTS_ENABLED;
  console.log("identity-notice.test.ts: ok");
}

run().then(closePool, async (err) => {
  console.error(err);
  await closePool();
  process.exit(1);
});
