/** Recipients of a trading party (TD-034) on an isolated database. Synthetic records only. */
import { strict as assert } from "assert";
import { v4 as uuidv4 } from "uuid";
import { query, withTransaction } from "../db";
import { closePool, resetIdentitySchemaForTests } from "../otp/otp-test-harness";
import { decideResolution, proposeResolution } from "./identity-resolution";
import { ParticipationContextService } from "./participation-context.service";
import { PartyRecipientsService } from "./party-recipients";
import { createParty, type PartyType } from "./trading-party";

const recipients = new PartyRecipientsService(new ParticipationContextService());
const of = async (partyId: string) => (await recipients.forParty(partyId)).accounts.map((a) => a.userAccountId);

let seq = 0;
async function account(category: string, partyId: string | null = null): Promise<string> {
  const id = uuidv4();
  await query(
    `INSERT INTO user_account (user_account_id, account_category, email, email_verified_at, password_set_at, password_hash,
       registration_lifecycle, status, is_foreign, created_at, updated_at, trading_party_id)
     VALUES ($1,$2,$3,NOW(),NOW(),'x','active','active',FALSE,NOW(),NOW(),$4)`, [id, category, `recipient${(seq += 1)}@example.test`, partyId]);
  return id;
}
async function organization(partyId: string | null): Promise<string> {
  const id = uuidv4();
  await query(
    `INSERT INTO organization (organization_id, legal_name, country_of_incorporation, company_registration_info, created_at, updated_at, trading_party_id)
     VALUES ($1,'Synthetic Co','IR','synthetic',NOW(),NOW(),$2)`, [id, partyId]);
  return id;
}
/** Stands in for the representative activation procedure, which is not built. */
async function represent(user: string, org: string): Promise<void> {
  await query(
    `INSERT INTO organization_membership (membership_id, organization_id, user_account_id, status, created_at, updated_at)
     VALUES ($1,$2,$3,'active',NOW(),NOW())`, [uuidv4(), org, user]);
  await query(
    `INSERT INTO representative_authority (representative_authority_id, organization_id, user_account_id, status, is_active_v1,
       signing_authority_status, created_at, updated_at) VALUES ($1,$2,$3,'active',TRUE,'established',NOW(),NOW())`, [uuidv4(), org, user]);
}

async function run() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required for party-recipients.test.ts");
  await resetIdentitySchemaForTests();
  const reviewer = await account("iranian_individual");
  const evidence = uuidv4();
  await query(
    `INSERT INTO verification_case (verification_case_id, party_type, party_id, user_account_id, case_kind, status, created_at, updated_at)
     VALUES ($1,'natural_person',$2,$2,'iranian_individual_kyc','approved',NOW(),NOW())`, [evidence, reviewer]);
  const party = (type: PartyType = "natural_person") => withTransaction((c) => createParty(c, type, evidence, [
    type === "natural_person"
      ? { scheme: "ir_person_national_id", issuingCountry: "IR", value: String((seq += 1)).padStart(10, "0") }
      : { scheme: "ir_company_national_id", issuingCountry: "IR", value: `1${String((seq += 1)).padStart(10, "0")}` },
  ]));

  // A person. The account has no approved verification: a restricted party is still told (D-229).
  const person = await party();
  const holder = await account("iranian_individual", person);
  assert.deepEqual(await recipients.forParty(person), { contractVersion: 1, partyId: person, accounts: [{ userAccountId: holder }] });
  await query(`UPDATE user_account SET registration_lifecycle = 'active_restricted' WHERE user_account_id = $1`, [holder]);
  assert.deepEqual(await of(person), [holder]);
  await query(`UPDATE user_account SET registration_lifecycle = 'deactivated_incomplete' WHERE user_account_id = $1`, [holder]);
  assert.deepEqual(await of(person), [], "a closed account is not told");
  await query(`UPDATE user_account SET registration_lifecycle = 'active' WHERE user_account_id = $1`, [holder]);

  // A company: only the account with membership, authority and signing authority, each of them.
  const company = await party("legal_entity");
  const org = await organization(company);
  const representative = await account("legal_entity_operator");
  await query(
    `INSERT INTO organization_operator (user_account_id, organization_id, ceo_full_name, ceo_identity_info, created_at)
     VALUES ($1,$2,'Synthetic CEO','synthetic',NOW())`, [representative, org]);
  assert.deepEqual(await of(company), [], "registering a company makes nobody its representative");
  await represent(representative, org);
  assert.deepEqual(await of(company), [representative]);
  for (const [table, column, off, on] of [
    ["organization_membership", "status", "inactive", "active"],
    ["representative_authority", "signing_authority_status", "pending", "established"],
  ]) {
    await query(`UPDATE ${table} SET ${column} = $2 WHERE user_account_id = $1`, [representative, off]);
    assert.deepEqual(await of(company), [], `${table}.${column}`);
    await query(`UPDATE ${table} SET ${column} = $2 WHERE user_account_id = $1`, [representative, on]);
  }
  assert.deepEqual(await of(company), [representative]);
  const second = await party("legal_entity");
  await represent(representative, await organization(second));
  assert.deepEqual([await of(company), await of(second)], [[], []], "one account for two companies: the context names neither");

  // A party that was joined to another: the old id leads to the accounts of the party it is now.
  const joined = await party();
  const former = await account("iranian_individual", joined);
  assert.deepEqual(await of(joined), [former]);
  const proposal = await withTransaction((c) => proposeResolution(c, {
    idempotencyKey: uuidv4(), signal: "unrelated_documents", subjects: [joined], evidenceCaseId: evidence, reason: "Reviewed", proposedBy: "maker",
    outcome: { kind: "party_join", recordedId: joined, canonicalPartyId: person },
  }));
  await withTransaction((c) => decideResolution(c, { proposalId: proposal, approved: true, reason: "Reviewed", decidedBy: "checker" }));
  assert.deepEqual(await recipients.forParty(joined), { contractVersion: 1, partyId: joined, accounts: [{ userAccountId: holder }] });
  assert.deepEqual(await of(person), [holder], "the account of the joined party acts for nobody until its access is decided");

  // Ids of other things and unknown ids: the same empty answer.
  for (const id of [uuidv4(), org, holder]) assert.deepEqual(await recipients.forParty(id), { contractVersion: 1, partyId: id, accounts: [] });

  await closePool();
  console.log("party-recipients.test.ts: ok");
}

run().catch(async (err) => {
  console.error(err);
  await closePool().catch(() => undefined);
  process.exit(1);
});
