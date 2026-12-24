/** Identity resolution (D-172) on an isolated database. Synthetic records only. */
import { strict as assert } from "assert";
import { HttpException } from "@nestjs/common";
import { v4 as uuidv4 } from "uuid";
import { query, withTransaction } from "../db";
import { closePool, resetIdentitySchemaForTests } from "../otp/otp-test-harness";
import { decideResolution, proposeResolution, resolveRecordedParty, type ResolutionProposal } from "./identity-resolution";
import { ParticipationContextService } from "./participation-context.service";
import { addVerifiedIdentifier, createParty, type PartyType } from "./trading-party";

async function code(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
    return "ok";
  } catch (err) {
    if (!(err instanceof HttpException)) throw err;
    return (err.getResponse() as { code: string }).code;
  }
}

let seq = 0;
const nationalId = () => String((seq += 1)).padStart(10, "0");
async function account(category = "iranian_individual"): Promise<string> {
  const id = uuidv4();
  await query(
    `INSERT INTO user_account (user_account_id, account_category, email, email_verified_at, password_set_at, password_hash,
       registration_lifecycle, status, is_foreign, created_at, updated_at)
     VALUES ($1,$2,$3,NOW(),NOW(),'x','active','active',FALSE,NOW(),NOW())`, [id, category, `resolution${(seq += 1)}@example.test`]);
  return id;
}
async function approvedCase(user: string): Promise<string> {
  const id = uuidv4();
  await query(
    `INSERT INTO verification_case (verification_case_id, party_type, party_id, user_account_id, case_kind, status, created_at, updated_at)
     VALUES ($1,'natural_person',$2,$2,'iranian_individual_kyc','approved',NOW(),NOW())`, [id, user]);
  return id;
}

async function run() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required for identity-resolution.test.ts");
  await resetIdentitySchemaForTests();
  const holder = await account();
  const evidence = await approvedCase(holder);
  const party = (type: PartyType = "natural_person") => withTransaction((c) => createParty(c, type, evidence, [
    type === "natural_person"
      ? { scheme: "ir_person_national_id", issuingCountry: "IR", value: nationalId() }
      : { scheme: "ir_company_national_id", issuingCountry: "IR", value: `1${nationalId()}` },
  ]));
  const propose = (outcome: ResolutionProposal["outcome"], more: Partial<ResolutionProposal> = {}) => withTransaction((c) => proposeResolution(c, {
    idempotencyKey: uuidv4(), signal: "unrelated_documents", subjects: [uuidv4()], outcome, evidenceCaseId: evidence,
    reason: "Reviewed", proposedBy: "maker", ...more,
  }));
  const decide = (proposalId: string, approved = true, decidedBy = "checker") =>
    withTransaction((c) => decideResolution(c, { proposalId, approved, reason: "Reviewed", decidedBy }));
  const join = async (recordedId: string, canonicalPartyId: string) => decide(await propose({ kind: "party_join", recordedId, canonicalPartyId }));
  const mappings = async () => Number((await query<{ n: string }>(`SELECT count(*) AS n FROM trading_party_mapping`)).rows[0].n);

  const [a, b, c, d] = [await party(), await party(), await party(), await party()];

  // ---------- Two people, evidence, and nothing before the approval ----------
  assert.deepEqual(await resolveRecordedParty(a), { contractVersion: 1, recordedId: a, status: "canonical", partyId: a, reason: null, steps: [] });
  const proposal = await propose({ kind: "party_join", recordedId: a, canonicalPartyId: b });
  assert.equal((await resolveRecordedParty(a)).status, "canonical", "a proposal changes nothing");
  assert.equal(await code(() => decide(proposal, true, "maker")), "SECOND_PERSON_REQUIRED");
  await assert.rejects(() => query(
    `INSERT INTO identity_resolution_decision (identity_resolution_proposal_id, proposed_by, approved, reason, decided_by) VALUES ($1,'someone',TRUE,'x','maker')`, [proposal]),
    /foreign key/, "the proposer cannot be disguised");
  const insertMapping = (id: string, from: string, to: string) => query(
    `INSERT INTO trading_party_mapping (recorded_id, kind, canonical_party_id, mapping_id) VALUES ($1,'party_join',$2,$3)`, [from, to, id]);
  await assert.rejects(() => insertMapping(proposal, a, b), /foreign key/, "no mapping without an approved decision");
  await assert.rejects(() => propose({ kind: "party_join", recordedId: a, canonicalPartyId: b }, { evidenceCaseId: uuidv4() }), /foreign key/, "a signal is not evidence");
  assert.equal(await code(() => decide(uuidv4())), "RESOLUTION_NOT_OPEN");
  assert.equal(await mappings(), 0);

  const rejected = await propose({ kind: "party_join", recordedId: a, canonicalPartyId: c });
  await decide(rejected, false);
  assert.equal(await code(() => decide(rejected)), "RESOLUTION_NOT_OPEN", "a rejected proposal stays rejected");
  await assert.rejects(() => insertMapping(rejected, a, c), /foreign key/);
  await decide(await propose({ kind: "separate" }, { signal: "similar_details" }));
  assert.equal(await mappings(), 0);

  // ---------- Approval, idempotency and history ----------
  const snapshot = async () => (await query<{ j: string }>(
    `SELECT (SELECT string_agg(to_jsonb(p)::text, '|' ORDER BY trading_party_id) FROM trading_party p) ||
            (SELECT string_agg(to_jsonb(i)::text, '|' ORDER BY trading_party_identifier_id) FROM trading_party_identifier i) ||
            (SELECT string_agg(to_jsonb(u)::text, '|' ORDER BY user_account_id) FROM user_account u) AS j`)).rows[0].j;
  await query(`UPDATE user_account SET trading_party_id = $2 WHERE user_account_id = $1`, [holder, a]);
  const contexts = new ParticipationContextService();
  assert.equal((await contexts.forAccount(holder)).partyId, a);
  const before = await snapshot();
  await decide(proposal);
  await decide(proposal);
  assert.equal(await mappings(), 1);
  assert.equal(await snapshot(), before, "parties, evidence and accounts are not rewritten");
  const mapped = await resolveRecordedParty(a);
  assert.deepEqual([mapped.status, mapped.partyId, mapped.steps.map((s) => [s.mappingId, s.kind, s.partyId])], ["mapped", b, [[proposal, "party_join", b]]]);

  // Access does not follow the mapping.
  const context = await contexts.forAccount(holder);
  assert.deepEqual([context.partyId, context.verified, context.participant.reasons[0]], [null, false, "TRADING_PARTY_SUPERSEDED"]);
  assert.equal(await code(() => withTransaction((t) => addVerifiedIdentifier(t, a, evidence, { scheme: "ir_person_national_id", issuingCountry: "IR", value: nationalId() }))),
    "PARTY_IDENTITY_NOT_VERIFIABLE", "a joined party takes no new evidence");

  // ---------- Chains lead to one end; cycles cannot form ----------
  assert.equal(await code(() => join(b, a)), "MAPPING_REFUSED", "a direct cycle");
  assert.equal(await code(() => join(a, c)), "MAPPING_REFUSED", "one mapping per recorded id");
  assert.equal(await code(() => join(c, a)), "MAPPING_REFUSED", "the target must be canonical");
  await assert.rejects(() => propose({ kind: "party_join", recordedId: c, canonicalPartyId: c }), /identity_resolution_target_check/);
  await join(b, c);
  const chained = await resolveRecordedParty(a);
  assert.deepEqual([chained.partyId, chained.steps.map((s) => s.partyId)], [c, [b, c]]);
  assert.equal(await code(() => join(c, a)), "MAPPING_REFUSED", "an indirect cycle");

  const [cd, dc] = [
    await propose({ kind: "party_join", recordedId: c, canonicalPartyId: d }), await propose({ kind: "party_join", recordedId: d, canonicalPartyId: c }),
  ];
  assert.deepEqual((await Promise.all([code(() => decide(cd)), code(() => decide(dc))])).sort(), ["MAPPING_REFUSED", "ok"], "opposite joins at the same time: one wins");
  const [ra, rb] = [await resolveRecordedParty(a), await resolveRecordedParty(b)];
  assert.equal(ra.partyId, rb.partyId);
  assert.ok(ra.partyId === c || ra.partyId === d);

  const key = { idempotencyKey: "same-key" };
  const [p1, p2] = [await party(), await party()];
  const outcome = { kind: "party_join" as const, recordedId: p1, canonicalPartyId: p2 };
  const twice = await Promise.all([propose(outcome, key), propose(outcome, key)]);
  assert.equal(twice[0], twice[1]);
  assert.equal(await code(() => propose({ ...outcome, recordedId: p2, canonicalPartyId: p1 }, key)), "IDEMPOTENCY_KEY_REUSED");

  // ---------- Ids recorded before the contract ----------
  const company = await party("legal_entity");
  assert.equal(await code(() => join(company, p1)), "MAPPING_REFUSED", "a company never becomes a person");
  const organization = uuidv4();
  await query(
    `INSERT INTO organization (organization_id, legal_name, country_of_incorporation, company_registration_info, created_at, updated_at)
     VALUES ($1,'Synthetic Co','IR','synthetic',NOW(),NOW())`, [organization]);
  const old = async (recordedId: string, canonicalPartyId: string) =>
    decide(await propose({ kind: "pre_contract_id", recordedId, canonicalPartyId }, { signal: "pre_contract_id" }));
  const unmapped = await resolveRecordedParty(organization);
  assert.deepEqual([unmapped.status, unmapped.partyId, unmapped.reason, unmapped.steps], ["unmapped", null, "NO_APPROVED_MAPPING", []]);
  const unknown = uuidv4();
  assert.deepEqual({ ...(await resolveRecordedParty(unknown)), recordedId: organization }, unmapped, "an unknown id is not told apart");
  assert.equal(await code(() => old(unknown, company)), "MAPPING_REFUSED");
  assert.equal(await code(async () => old(await account("legal_entity_operator"), company)), "MAPPING_REFUSED", "an operator account is no party");
  assert.equal(await code(() => old(organization, p1)), "MAPPING_REFUSED");
  await query(`UPDATE organization SET trading_party_id = $2 WHERE organization_id = $1`, [organization, company]);
  const otherCompany = await party("legal_entity");
  assert.equal(await code(() => old(organization, otherCompany)), "MAPPING_REFUSED", "not away from its own party");
  await old(organization, company);
  assert.equal((await resolveRecordedParty(organization)).partyId, company);

  for (const table of ["identity_resolution_case", "identity_resolution_proposal", "identity_resolution_decision", "trading_party_mapping"]) {
    await assert.rejects(() => query(`DELETE FROM ${table}`), /immutable/, table);
  }
  await assert.rejects(() => query(`UPDATE trading_party_mapping SET canonical_party_id = $1`, [p2]), /immutable/);

  await closePool();
  console.log("identity-resolution.test.ts: ok");
}

run().catch(async (err) => {
  console.error(err);
  await closePool().catch(() => undefined);
  process.exit(1);
});
