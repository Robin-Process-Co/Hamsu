/** The standing of a party (D-291) on an isolated database. Synthetic records only. */
import "reflect-metadata";
import { strict as assert } from "assert";
import { NotFoundException } from "@nestjs/common";
import { v4 as uuidv4 } from "uuid";
import { query, withTransaction } from "../db";
import { closePool, resetIdentitySchemaForTests } from "../otp/otp-test-harness";
import { decideResolution, proposeResolution } from "./identity-resolution";
import { ParticipationContextService } from "./participation-context.service";
import { PartyStandingService } from "./party-standing";
import { createParty, type PartyType } from "./trading-party";

const contexts = new ParticipationContextService();
const standings = new PartyStandingService(contexts);
const reasons = async (partyId: string) => {
  const answer = await standings.forParty(partyId);
  assert.equal(answer.standing, answer.reasons.length === 0 ? "clear" : "held");
  return answer.reasons;
};

let seq = 0;
async function account(category: string): Promise<string> {
  const id = uuidv4();
  await query(
    `INSERT INTO user_account (user_account_id, account_category, email, email_verified_at, password_set_at, password_hash,
       registration_lifecycle, status, is_foreign, created_at, updated_at)
     VALUES ($1,$2,$3,NOW(),NOW(),'x','active','active',FALSE,NOW(),NOW())`, [id, category, `standing${(seq += 1)}@example.test`]);
  return id;
}
async function verificationCase(partyType: PartyType, subject: string, user: string, kind: string, status = "approved"): Promise<string> {
  const id = uuidv4();
  // Later cases are newer, also inside one clock tick.
  await query(
    `INSERT INTO verification_case (verification_case_id, party_type, party_id, user_account_id, case_kind, status, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,NOW() + $7 * INTERVAL '1 second',NOW())`, [id, partyType, subject, user, kind, status, (seq += 1)]);
  return id;
}
async function person() {
  const user = await account("iranian_individual");
  const caseId = await verificationCase("natural_person", user, user, "iranian_individual_kyc");
  const party = await withTransaction((c) => createParty(c, "natural_person", caseId, [
    { scheme: "ir_person_national_id", issuingCountry: "IR", value: String((seq += 1)).padStart(10, "0") }]));
  await query(`UPDATE user_account SET trading_party_id = $2 WHERE user_account_id = $1`, [user, party]);
  return { user, party, caseId };
}
async function represent(user: string, org: string): Promise<void> {
  await query(`UPDATE representative_authority SET is_active_v1 = FALSE, status = 'superseded' WHERE organization_id = $1 AND is_active_v1`, [org]);
  await query(
    `INSERT INTO organization_membership (membership_id, organization_id, user_account_id, status, created_at, updated_at)
     VALUES ($1,$2,$3,'active',NOW(),NOW())`, [uuidv4(), org, user]);
  await query(
    `INSERT INTO representative_authority (representative_authority_id, organization_id, user_account_id, status, is_active_v1,
       signing_authority_status, created_at, updated_at) VALUES ($1,$2,$3,'active',TRUE,'established',NOW(),NOW())`, [uuidv4(), org, user]);
}
const setCase = (id: string, status: string) => query(`UPDATE verification_case SET status = $2 WHERE verification_case_id = $1`, [id, status]);

async function run() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required for party-standing.test.ts");
  await resetIdentitySchemaForTests();

  // A person: the own account and the own case.
  const one = await person();
  assert.deepEqual(await standings.forParty(one.party.toUpperCase()), { contractVersion: 1, partyId: one.party, standing: "clear", reasons: [] });
  await query(`UPDATE user_account SET registration_lifecycle = 'deactivated_incomplete' WHERE user_account_id = $1`, [one.user]);
  assert.deepEqual(await reasons(one.party), ["ACCOUNT_NOT_ACTIVE"]);
  await query(`UPDATE user_account SET registration_lifecycle = 'active' WHERE user_account_id = $1`, [one.user]);
  await setCase(one.caseId, "under_review");
  assert.deepEqual(await reasons(one.party), ["IDENTITY_NOT_VERIFIED"]);
  await setCase(one.caseId, "approved");
  assert.deepEqual(await reasons(one.party), []);

  // A company: with its representative, after a replacement and without anybody.
  const first = await account("legal_entity_operator");
  const org = uuidv4();
  await query(
    `INSERT INTO organization (organization_id, legal_name, country_of_incorporation, company_registration_info, created_at, updated_at)
     VALUES ($1,'Synthetic Co','IR','synthetic',NOW(),NOW())`, [org]);
  const companyCase = await verificationCase("legal_entity", org, first, "company_kyb");
  const ceoCase = await verificationCase("legal_entity", org, first, "ceo_kyc");
  const company = await withTransaction((c) => createParty(c, "legal_entity", companyCase, [
    { scheme: "ir_company_national_id", issuingCountry: "IR", value: "10101010101" }]));
  assert.deepEqual(await reasons(company), ["PARTY_HOLDER_UNCLEAR"], "nobody holds it yet");
  await query(`UPDATE organization SET trading_party_id = $2 WHERE organization_id = $1`, [org, company]);
  await represent(first, org);
  assert.equal((await contexts.forAccount(first)).partyId, company);
  assert.deepEqual(await reasons(company), []);
  await represent(await account("legal_entity_operator"), org);
  assert.equal((await contexts.forAccount(first)).partyId, null, "the account that confirmed acts for nobody now");
  assert.deepEqual(await reasons(company), [], "and the party stands as before");
  await query(`UPDATE representative_authority SET is_active_v1 = FALSE, status = 'superseded' WHERE organization_id = $1`, [org]);
  assert.deepEqual(await reasons(company), []);
  for (const id of [companyCase, ceoCase]) {
    await setCase(id, "under_review");
    assert.deepEqual(await reasons(company), ["IDENTITY_NOT_VERIFIED"]);
    await setCase(id, "approved");
  }

  // An overdue fee debt closes new participation (D-289). It holds nothing that both sides confirmed.
  await query(`UPDATE fee_debt_sync SET compared_at = NOW()`);
  for (const [party, side] of [[one.party, "participant"], [company, "organizer"]]) {
    await query(
      `INSERT INTO fee_debt (debt_id, party_id, side, revision, due_at, restriction_paused, occurred_at)
       VALUES ($1,$2,$3,1,NOW() - INTERVAL '60 days',FALSE,NOW())`, [uuidv4(), party, side]);
  }
  assert.ok((await contexts.forAccount(one.user)).participant.reasons.includes("FEE_DEBT_OVERDUE"));
  const acting = await account("legal_entity_operator");
  await represent(acting, org);
  assert.ok((await contexts.forAccount(acting)).organizer.reasons.includes("FEE_DEBT_OVERDUE"));
  assert.deepEqual([await reasons(one.party), await reasons(company)], [[], []]);

  // The newest case of the company decides.
  await verificationCase("legal_entity", org, first, "company_kyb", "under_review");
  assert.deepEqual(await reasons(company), ["IDENTITY_NOT_VERIFIED"]);

  // A party that was joined to another one.
  const joined = await person();
  const proposal = await withTransaction((c) => proposeResolution(c, {
    idempotencyKey: uuidv4(), signal: "unrelated_documents", subjects: [joined.party], evidenceCaseId: one.caseId, reason: "Reviewed", proposedBy: "maker",
    outcome: { kind: "party_join", recordedId: joined.party, canonicalPartyId: one.party },
  }));
  await withTransaction((c) => decideResolution(c, { proposalId: proposal, approved: true, reason: "Reviewed", decidedBy: "checker" }));
  assert.deepEqual(await reasons(joined.party), ["TRADING_PARTY_SUPERSEDED"]);
  assert.deepEqual(await reasons(one.party), []);

  // Ids of other things are no party.
  for (const id of [uuidv4(), org, one.user]) await assert.rejects(standings.forParty(id), NotFoundException);

  await closePool();
  console.log("party-standing.test.ts: ok");
}

run().catch(async (err) => {
  console.error(err);
  await closePool().catch(() => undefined);
  process.exit(1);
});
