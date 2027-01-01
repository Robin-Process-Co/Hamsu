/** Name and contact of a party for its counterparty (D-324) on an isolated database. Synthetic records only. */
import "reflect-metadata";
import { strict as assert } from "assert";
import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { v4 as uuidv4 } from "uuid";
import { query, withTransaction } from "../db";
import { closePool, resetIdentitySchemaForTests } from "../otp/otp-test-harness";
import { PartyDisclosureService } from "./party-disclosure";
import { createParty, type PartyType } from "./trading-party";

const disclosures = new PartyDisclosureService();
const reason = { caller: "svc-competition-service", askingPartyId: uuidv4(), opportunityId: uuidv4(), allocationId: uuidv4() };
const read = (partyId: string) => disclosures.read(partyId, reason);
const records = async () => (await query<{ n: string }>(`SELECT count(*) AS n FROM party_disclosure_access`)).rows[0].n;

let seq = 0;
async function account(category: string, first: string | null = null, last: string | null = null): Promise<string> {
  const id = uuidv4();
  await query(
    `INSERT INTO user_account (user_account_id, account_category, email, email_verified_at, password_set_at, password_hash,
       first_name, last_name, registration_lifecycle, status, is_foreign, created_at, updated_at)
     VALUES ($1,$2,$3,NOW(),NOW(),'x',$4,$5,'active','active',FALSE,NOW(),NOW())`,
    [id, category, `disclosure${(seq += 1)}@example.test`, first, last]);
  return id;
}
async function approvedCase(partyType: PartyType, subject: string, user: string, kind: string): Promise<string> {
  const id = uuidv4();
  await query(
    `INSERT INTO verification_case (verification_case_id, party_type, party_id, user_account_id, case_kind, status, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,'approved',NOW(),NOW())`, [id, partyType, subject, user, kind]);
  return id;
}
const mobile = (user: string, number: string, verified: boolean) => query(
  `INSERT INTO mobile_contact (mobile_contact_id, user_account_id, e164_number, country_code, recorded_at, access_verified_at)
   VALUES ($1,$2,$3,'IR',NOW(),CASE WHEN $4 THEN NOW() END)`, [uuidv4(), user, number, verified]);
async function person(user: string, kind: string) {
  const caseId = await approvedCase("natural_person", user, user, kind);
  const party = await withTransaction((c) => createParty(c, "natural_person", caseId, [
    { scheme: "ir_person_national_id", issuingCountry: "IR", value: String((seq += 1)).padStart(10, "0") }]));
  await query(`UPDATE user_account SET trading_party_id = $2 WHERE user_account_id = $1`, [user, party]);
  return { party, caseId };
}
async function represent(org: string, name: string): Promise<string> {
  const user = await account("legal_entity_operator");
  await query(`UPDATE representative_authority SET is_active_v1 = FALSE, status = 'superseded' WHERE organization_id = $1 AND is_active_v1`, [org]);
  await query(`UPDATE organization_membership SET status = 'inactive' WHERE organization_id = $1`, [org]);
  await query(
    `INSERT INTO organization_operator (user_account_id, organization_id, ceo_full_name, ceo_identity_info, created_at)
     VALUES ($1,$2,$3,'synthetic',NOW())`, [user, org, name]);
  await query(
    `INSERT INTO organization_membership (membership_id, organization_id, user_account_id, status, created_at, updated_at)
     VALUES ($1,$2,$3,'active',NOW(),NOW())`, [uuidv4(), org, user]);
  await query(
    `INSERT INTO representative_authority (representative_authority_id, organization_id, user_account_id, status, is_active_v1,
       signing_authority_status, created_at, updated_at) VALUES ($1,$2,$3,'active',TRUE,'established',NOW(),NOW())`, [uuidv4(), org, user]);
  return user;
}

async function run() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required for party-disclosure.test.ts");
  await resetIdentitySchemaForTests();

  // A person: the name, and the number only once it is verified.
  const user = await account("iranian_individual", "Synthetic", "Person");
  const one = await person(user, "iranian_individual_kyc");
  const answer = { party_id: one.party, party_kind: "person", name: "Synthetic Person", company_name: null, representative_name: null, synthetic_test: false };
  await mobile(user, "+989120000001", false);
  assert.deepEqual(await read(one.party), { ...answer, contact_mobile: null });
  await query(`UPDATE mobile_contact SET access_verified_at = NOW() WHERE user_account_id = $1`, [user]);
  assert.deepEqual(await read(one.party.toUpperCase()), { ...answer, contact_mobile: "+989120000001" });

  // Each answer left one record, which names the transaction and holds neither name nor number.
  const { rows } = await query<Record<string, unknown>>(`SELECT * FROM party_disclosure_access ORDER BY read_at`);
  assert.deepEqual(rows.map(({ access_id: _id, read_at: _at, ...row }) => row), [false, true].map((given) => ({
    trading_party_id: one.party, asking_party_id: reason.askingPartyId, opportunity_id: reason.opportunityId,
    allocation_id: reason.allocationId, caller: reason.caller, contact_account_id: user, mobile_given: given,
  })));
  for (const change of [`UPDATE party_disclosure_access SET mobile_given = FALSE`, `DELETE FROM party_disclosure_access`, `TRUNCATE party_disclosure_access`]) {
    await assert.rejects(query(change), change);
  }

  // Not to the party itself, and not of a disabled account. Neither leaves a record.
  await assert.rejects(disclosures.read(one.party, { ...reason, askingPartyId: one.party.toUpperCase() }), BadRequestException);
  await query(`UPDATE user_account SET status = 'disabled' WHERE user_account_id = $1`, [user]);
  await assert.rejects(read(one.party), ConflictException);
  await query(`UPDATE user_account SET status = 'active' WHERE user_account_id = $1`, [user]);
  assert.equal(await records(), "2");

  // The name in an approved passport goes before the typed one.
  const traveller = await account("non_iranian_individual", "Typed", "Name");
  const two = await person(traveller, "non_iranian_identity");
  await query(
    `INSERT INTO passport_document (passport_document_id, user_account_id, country_of_issuance, passport_number, legal_name,
       nationality_country_codes, birth_date, expires_on, is_current, created_at)
     VALUES ($1,$2,'TR','S0000001','PRINTED NAME','{TR}','1990-01-01','2090-01-01',TRUE,NOW())`, [uuidv4(), traveller]);
  assert.equal((await read(two.party)).name, "PRINTED NAME");
  await query(`UPDATE verification_case SET status = 'under_review' WHERE verification_case_id = $1`, [two.caseId]);
  assert.equal((await read(two.party)).name, "Typed Name", "a passport that nobody approved yet is not shown");

  // A company: whoever represents it at the time of the read.
  const org = uuidv4();
  await query(
    `INSERT INTO organization (organization_id, legal_name, country_of_incorporation, company_registration_info, created_at, updated_at)
     VALUES ($1,'Synthetic Co','IR','synthetic',NOW(),NOW())`, [org]);
  const companyCase = await approvedCase("legal_entity", org, user, "company_kyb");
  const company = await withTransaction((c) => createParty(c, "legal_entity", companyCase, [
    { scheme: "ir_company_national_id", issuingCountry: "IR", value: "10101010101" }]));
  const before = await records();
  await assert.rejects(read(company), ConflictException, "nobody holds it yet");
  await assert.rejects(read(uuidv4()), NotFoundException);
  assert.equal(await records(), before, "no answer, no record");
  await query(`UPDATE organization SET trading_party_id = $2 WHERE organization_id = $1`, [org, company]);
  const companyAnswer = { party_id: company, party_kind: "company", name: null, company_name: "Synthetic Co", synthetic_test: false };
  assert.deepEqual(await read(company), { ...companyAnswer, representative_name: null, contact_mobile: null });
  await mobile(await represent(org, "First Representative"), "+989120000002", true);
  assert.deepEqual(await read(company), { ...companyAnswer, representative_name: "First Representative", contact_mobile: "+989120000002" });
  await represent(org, "Second Representative");
  assert.deepEqual(await read(company), { ...companyAnswer, representative_name: "Second Representative", contact_mobile: null },
    "the number of the earlier one is not given");

  await closePool();
  console.log("party-disclosure.test.ts: ok");
}

run().catch(async (err) => {
  console.error(err);
  await closePool().catch(() => undefined);
  process.exit(1);
});
