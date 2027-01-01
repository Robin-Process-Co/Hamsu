/**
 * Canonical trading party and participation context (D-172) on an isolated database.
 * Synthetic identities and a fake provider only.
 */
import { strict as assert } from "assert";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { createServer } from "http";
import type { AddressInfo } from "net";
import { tmpdir } from "os";
import { join } from "path";
import { HttpException } from "@nestjs/common";
import { v4 as uuidv4 } from "uuid";
import { query, withTransaction } from "../db";
import { putFinnotechBundle, startFakeVault } from "../finnotech-fake-vault.test-helper";
import { clearIdentityFinnotechTokenCache } from "../finnotech-runtime";
import { setFinnotechKycFetch } from "../kyc/finnotech-kyc.client";
import { identitiesAreConfirmed } from "../kyc/identity-inquiry.test-helper";
import { KycService } from "../kyc/kyc.service";
import { everyAccountConsents } from "../legal/legal-text.test-helper";
import { OtpChallengeService } from "../otp/otp-challenge.service";
import { closePool, resetIdentitySchemaForTests } from "../otp/otp-test-harness";
import { applyIdentitySchemaBootstrap, listIdentityFlywaySqlFiles } from "../schema-bootstrap";
import { SupportService } from "../support.service";
import { ParticipationContextService, type ParticipationContext } from "./participation-context.service";
import { addVerifiedIdentifier, createParty, type PartyType, type VerifiedIdentifier } from "./trading-party";

const COMPANY = "10101010101";
const CEO = "0087654321";
const CLOSED = ["ELIGIBILITY_CHECKS_INCOMPLETE", "PARTICIPATION_NOT_ACTIVATED"];
const SQL_DIR = join(__dirname, "..", "..", "flyway", "sql");

const support = new SupportService();
const contexts = new ParticipationContextService();
const kyc = new KycService(new OtpChallengeService());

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
async function user(category = "legal_entity_operator"): Promise<string> {
  const id = uuidv4();
  await query(
    `INSERT INTO user_account (user_account_id, account_category, email, email_verified_at, password_set_at, password_hash,
       registration_lifecycle, status, is_foreign, created_at, updated_at)
     VALUES ($1,$2,$3,NOW(),NOW(),'x','active_restricted','active',FALSE,NOW(),NOW())`,
    [id, category, `party${(seq += 1)}@example.test`],
  );
  return id;
}
async function organization(operator: string, country = "IR"): Promise<string> {
  const id = uuidv4();
  await query(
    `INSERT INTO organization (organization_id, legal_name, country_of_incorporation, company_registration_info, created_at, updated_at)
     VALUES ($1,'Synthetic Co',$2,'synthetic',NOW(),NOW())`, [id, country]);
  await query(
    `INSERT INTO organization_operator (user_account_id, organization_id, ceo_full_name, ceo_identity_info, created_at)
     VALUES ($1,$2,'Synthetic CEO','synthetic',NOW())`, [operator, id]);
  return id;
}
async function caseId(userId: string, kind: string): Promise<string> {
  const { rows } = await query<{ id: string }>(
    `SELECT verification_case_id AS id FROM verification_case WHERE user_account_id = $1 AND case_kind = $2 ORDER BY created_at DESC LIMIT 1`, [userId, kind]);
  return rows[0].id;
}
/** One command by two operators: the first only where a second one is needed and nobody has given the first approval yet. */
async function byTwo<T extends object>(send: (operator: string) => Promise<T>, second: string): Promise<T> {
  const first = await send("op-first").catch((err) => {
    if (err?.getResponse?.().code !== "SECOND_APPROVER_REQUIRED") throw err;
    return { outcome: "awaiting_second_approval" };
  });
  return (first as { outcome?: string }).outcome === "awaiting_second_approval" ? send(second) : (first as T);
}
const decide = async (userId: string, kind: string, outcome: "approved" | "rejected" = "approved") => {
  const input = { verificationCaseId: await caseId(userId, kind), outcome, reason: "Reviewed" };
  if (outcome === "rejected") return support.decideVerificationCase("op", input);
  return byTwo<object>((operator) => support.decideVerificationCase(operator, input), "op");
};
const submit = (userId: string, company = COMPANY) => kyc.submitCompanyVerification(userId, { companyNationalId: company, ceoNationalCode: CEO });
const partyOf = async (org: string) =>
  (await query<{ p: string | null }>(`SELECT trading_party_id AS p FROM organization WHERE organization_id = $1`, [org])).rows[0].p;
const parties = async () => Number((await query<{ n: string }>(`SELECT count(*) AS n FROM trading_party`)).rows[0].n);

/** Puts a representative in place directly, for the cases that are not about activation itself. */
async function authorize(userId: string, org: string) {
  await query(
    `INSERT INTO organization_membership (membership_id, organization_id, user_account_id, status, created_at, updated_at)
     VALUES ($1,$2,$3,'active',NOW(),NOW()) ON CONFLICT (organization_id, user_account_id) DO UPDATE SET status = 'active'`, [uuidv4(), org, userId]);
  await query(`UPDATE representative_authority SET is_active_v1 = FALSE, status = 'superseded' WHERE organization_id = $1 AND is_active_v1`, [org]);
  await query(
    `INSERT INTO representative_authority (representative_authority_id, organization_id, user_account_id, status, is_active_v1,
       signing_authority_status, created_at, updated_at) VALUES ($1,$2,$3,'active',TRUE,'established',NOW(),NOW())`, [uuidv4(), org, userId]);
}
function assertClosed(c: ParticipationContext, ...reasons: string[]) {
  for (const role of [c.organizer, c.participant]) assert.deepEqual(role, { allowed: false, reasons: [...reasons, ...CLOSED] });
}

let beforeAnswer: (() => Promise<void>) | null = null;
function fakeProvider() {
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  setFinnotechKycFetch(async (url) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith("/oauth2/token")) return json({ status: "DONE", result: { value: "synthetic", lifeTime: 600_000 } });
    const hook = beforeAnswer;
    beforeAnswer = null;
    await hook?.();
    const name = pathname.split("/").pop();
    if (name === "companyInfo") return json({ status: "DONE", result: { companyId: Number(searchParams.get("companyId")), title: "نمونه", registrationNo: "1", status: "فعال" } });
    if (name === "boardMembers") return json({ status: "DONE", result: { boardMembers: [{ nationalId: CEO, roleName: "مدیرعامل" }], shareHolders: [] } });
    if (name === "authorizedSignatories") return json({ status: "DONE", result: { companyTitle: "نمونه", signholdersStatus: { obligatorySignature: { holders: [{ nationalId: CEO, title: "مدیرعامل" }] } } } });
    throw new Error(`unexpected ${name}`);
  });
}

async function migrationKeepsHistory() {
  // A database at V10 with two approved records of one company, then the new migration.
  const old = mkdtempSync(join(tmpdir(), "party-"));
  for (const f of listIdentityFlywaySqlFiles(SQL_DIR).filter((f) => Number(/^V(\d+)/.exec(f)![1]) <= 10)) copyFileSync(join(SQL_DIR, f), join(old, f));
  await query(`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`);
  await applyIdentitySchemaBootstrap(old);
  rmSync(old, { recursive: true });
  for (let i = 0; i < 2; i += 1) {
    const u = await user();
    const org = await organization(u);
    await query(`UPDATE organization SET company_national_id = $2 WHERE organization_id = $1`, [org, COMPANY]);
    await query(
      `INSERT INTO verification_case (verification_case_id, party_type, party_id, user_account_id, case_kind, status, created_at, updated_at)
       VALUES ($1,'legal_entity',$2,$3,'company_kyb','approved',NOW(),NOW())`, [uuidv4(), org, u]);
  }
  const snapshot = async () => (await query<{ j: string }>(
    `SELECT string_agg((to_jsonb(o) - 'trading_party_id')::text, '|' ORDER BY organization_id) ||
            (SELECT string_agg(to_jsonb(c)::text, '|' ORDER BY verification_case_id) FROM verification_case c) AS j FROM organization o`)).rows[0].j;
  const before = await snapshot();
  await applyIdentitySchemaBootstrap(SQL_DIR);
  assert.equal(await snapshot(), before, "existing records are untouched");
  assert.equal(await parties(), 0, "no existing record is mapped");

  const sql = readFileSync(join(SQL_DIR, "..", "..", "..", "..", "infra", "postgres", "trading-party-duplicate-assessment.sql"), "utf8");
  const found = Object.fromEntries((await query<{ measure: string; total: string }>(sql)).rows.map((r) => [r.measure, Number(r.total)]));
  assert.equal(Object.keys(found).length, 16);
  assert.equal(found.organizations, 2);
  assert.equal(found.organizations_approved_but_not_linked, 2);
  assert.equal(found.company_national_ids_approved_on_several_organizations, 1);
  assert.equal(found.approved_companies_whose_last_registry_answer_did_not_pass, 2);
}

/** Check digits by the ISO 7064 definition, computed here independently of the service. */
function leiRemainder(text: string): number {
  let remainder = 0;
  for (const c of text) for (const d of String(parseInt(c, 36))) remainder = (remainder * 10 + Number(d)) % 97;
  return remainder;
}
const withLeiCheck = (base: string) => base + String(98 - leiRemainder(`${base}00`)).padStart(2, "0");

type Rule = [party: PartyType, scheme: string, country: string, jurisdiction: string, authority: string, pattern: string, establishes: boolean];
const RULES: Rule[] = [
  ["natural_person", "passport", "DE", "", "", "[A-Z0-9]{8,9}", true],
  ["natural_person", "passport", "TR", "", "", "[A-Z0-9]{8,9}", true],
  ["natural_person", "passport", "FR", "", "", "[A-Z0-9]{7,9}", true],
  ["natural_person", "national_identity_document", "DE", "", "REG-N", "[A-Z0-9]{9}", true],
  ["natural_person", "residence_identifier", "IR", "", "REG-R", "[0-9]{6}", true],
  ["legal_entity", "company_registration", "US", "US-DE", "REG-A", "[0-9]{7}", true],
  ["legal_entity", "company_registration", "US", "US-NY", "REG-B", "[0-9]{7}", true],
  ["legal_entity", "company_registration", "DE", "DE", "REG-C", "HRB[0-9]{1,6}", true],
  ["legal_entity", "tax_identifier", "US", "", "REG-T", "[0-9]{9}", false],
  ["legal_entity", "lei", "", "", "", "[A-Z0-9]{20}", false],
];
async function draftPolicy(version: number, rules: Rule[]) {
  await query(`INSERT INTO identity_policy_version (policy_version, prepared_by) VALUES ($1,'maker')`, [version]);
  for (const rule of rules) {
    await query(
      `INSERT INTO identity_evidence_rule (policy_version, party_type, identifier_scheme, issuing_country, jurisdiction, issuing_authority, value_pattern, can_establish_party)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [version, ...rule]);
  }
}
const approvePolicy = (version: number, by = "checker") => query(
  `UPDATE identity_policy_version SET status = 'approved', approved_by = $2, approval_reference = 'synthetic', approved_at = NOW() WHERE policy_version = $1`, [version, by]);

/** A draft accepts nothing, its author cannot approve it, and an approved version is frozen. */
async function policyLifecycle() {
  await draftPolicy(1, RULES);
  const accepted = () => query(`SELECT 1 FROM identity_policy_version WHERE status = 'approved'`).then((r) => r.rows.length);
  assert.equal(await accepted(), 0);
  await assert.rejects(() => approvePolicy(1, "maker"), /identity_policy_approval_check/);
  await assert.rejects(() => query(`INSERT INTO identity_policy_version (policy_version, status, prepared_by) VALUES (9,'approved','maker')`), /only moves from draft/);
  for (const bad of [
    ["natural_person", "passport", "DEU", "", "", ".*", true], ["natural_person", "passport", "IR", "", "", ".*", true],
    ["natural_person", "passport", "DE", "", "REG-N", ".*", true], ["natural_person", "national_identity_document", "DE", "", "", ".*", true],
    ["legal_entity", "company_registration", "US", "", "REG-A", ".*", true], ["legal_entity", "company_registration", "US", "DE", "REG-A", ".*", true],
    ["natural_person", "ir_person_national_id", "IR", "", "", ".*", true], ["legal_entity", "passport", "DE", "", "", ".*", true],
  ] as Rule[]) {
    await assert.rejects(() => query(
      `INSERT INTO identity_evidence_rule (policy_version, party_type, identifier_scheme, issuing_country, jurisdiction, issuing_authority, value_pattern, can_establish_party)
       VALUES (1,$1,$2,$3,$4,$5,$6,$7)`, bad), /identity_evidence_rule_shape_check/, JSON.stringify(bad));
  }
  await approvePolicy(1);
  assert.equal(await accepted(), 1);
  await assert.rejects(() => query(`UPDATE identity_evidence_rule SET value_pattern = '.*'`), /draft policy version only/);
  await assert.rejects(() => query(`DELETE FROM identity_evidence_rule`), /draft policy version only/);
  await assert.rejects(() => query(`UPDATE identity_policy_version SET status = 'draft'`), /only moves from draft/);
  await draftPolicy(2, RULES.slice(0, 1));
  await assert.rejects(() => approvePolicy(2), /identity_policy_one_approved_uq/, "one approved version at a time");
}

/**
 * The evidence model for foreign parties. Their review procedure is not approved, so no request
 * reaches it; the resolver is called directly with evidence that stands in for a verified case.
 */
async function foreignParties() {
  const account = await user("non_iranian_individual");
  assertClosed(await contexts.forAccount(account), "IDENTITY_NOT_VERIFIED", "TRADING_PARTY_NOT_ESTABLISHED");
  await kyc.submitPassport(account, {
    countryOfIssuance: "DE", passportNumber: "C01X00T47", legalName: "Synthetic Holder", nationalities: ["DE"], birthDate: "1990-05-20", expiresOn: "2090-01-31",
  });
  assert.equal(await code(() => decide(account, "non_iranian_identity")), "CASE_KIND_NOT_REVIEWABLE");
  const evidenceCase = await caseId(account, "non_iranian_identity");
  const create = (type: PartyType, ...evidence: VerifiedIdentifier[]) => withTransaction((c) => createParty(c, type, evidenceCase, evidence));
  const add = (to: string, evidence: VerifiedIdentifier) => withTransaction((c) => addVerifiedIdentifier(c, to, evidenceCase, evidence));
  const evidenceOf = async (id: string) =>
    (await query<{ id: string; value: string; replaces: string | null }>(
      `SELECT trading_party_identifier_id AS id, identifier_value AS value, replaces_identifier_id AS replaces
       FROM trading_party_identifier WHERE trading_party_id = $1`, [id])).rows;
  const passport = (value: string, issuingCountry = "DE", more: Partial<VerifiedIdentifier> = {}): VerifiedIdentifier =>
    ({ scheme: "passport", issuingCountry, value, ...more });
  const taken = "TRADING_PARTY_ALREADY_EXISTS";
  const refused = "PARTY_IDENTITY_NOT_VERIFIABLE";

  // Without an approved policy no foreign evidence is accepted, whoever asks.
  assert.equal(await code(() => create("natural_person", passport("C01X00T47"))), refused);
  await policyLifecycle();

  // One person: an expired passport, its renewal, a second nationality and a residence permit.
  const person = await create("natural_person", passport("C01X00T47", "DE", { expiresOn: "2020-01-01" }));
  const [old] = await evidenceOf(person);
  await add(person, passport("C99Y11R22", "DE", { replaces: old.id }));
  await add(person, passport("C99Y11R22", "TR"));
  await add(person, { scheme: "residence_identifier", issuingCountry: "IR", authority: "REG-R", value: "\u06F1\u06F2\u06F3\u06F4\u06F5\u06F6" });
  await add(person, passport("c99 y11-r22", "de"));
  const history = await evidenceOf(person);
  assert.deepEqual(history.map((h) => h.value).sort(), ["123456", "C01X00T47", "C99Y11R22", "C99Y11R22"], "history is kept, one row per document");
  assert.equal(history.filter((h) => h.replaces === old.id).length, 1);

  // Any document of a known person, the expired one too, never opens a second party.
  const before = await parties();
  for (const value of ["C01X00T47", "C99Y11R22", "c01-x00 t47"]) assert.equal(await code(() => create("natural_person", passport(value))), taken);
  assert.equal(await code(() => create("natural_person", passport("NEW00001"), passport("C01X00T47"))), taken);
  assert.equal(await parties(), before, "a refusal leaves no party behind");
  assert.equal(
    (await query(`SELECT 1 FROM trading_party_identifier WHERE identifier_value = 'NEW00001'`)).rows.length, 0, "nor part of its evidence");

  // The same number from another country, or as another kind of document, is another identifier.
  const stranger = await create("natural_person", passport("C01X00T47", "FR"));
  await create("natural_person", { scheme: "national_identity_document", issuingCountry: "DE", authority: "REG-N", value: "C01X00T47" });
  assert.notEqual(stranger, person);
  // Proof that two parties are one person merges nothing.
  assert.equal(await code(() => add(stranger, passport("C99Y11R22"))), taken);
  assert.equal(await code(() => add(stranger, passport("FR00002", "FR", { replaces: old.id }))), refused, "a document replaces only one of the same party");

  const race = await Promise.all([
    code(() => create("natural_person", passport("RACE0001"), passport("RACE0002"))),
    code(() => create("natural_person", passport("RACE0002"), passport("RACE0001"))),
  ]);
  assert.deepEqual(race.sort(), [taken, "ok"], "concurrent approvals: exactly one wins");

  // Companies: country, jurisdiction, authority, kind and number together.
  const register = (value: string, jurisdiction?: string, authority?: string, issuingCountry = "US"): VerifiedIdentifier =>
    ({ scheme: "company_registration", issuingCountry, jurisdiction, authority, value });
  const delaware = await create("legal_entity", register("12-34567", "US-DE", "REG-A"));
  await create("legal_entity", register("1234567", "US-NY", "REG-B"));
  await add(delaware, register("HRB 1234", "DE", "REG-C", "DE"));
  assert.equal((await evidenceOf(delaware)).length, 2, "one company, two registers");
  assert.equal(await code(() => create("legal_entity", register("1234567", "us-de", "reg-a"))), taken);

  // Supporting evidence belongs to a known party; it never opens one, and a taken one is refused.
  const tax: VerifiedIdentifier = { scheme: "tax_identifier", issuingCountry: "US", authority: "REG-T", value: "12-3456789" };
  const lei = (value: string): VerifiedIdentifier => ({ scheme: "lei", value });
  assert.equal(await code(() => create("legal_entity", tax)), refused);
  await add(delaware, tax);
  // A synthetic LEI with a correct check, and one with two characters exchanged.
  await add(delaware, lei(withLeiCheck("HAMSU0SYNTHETIC001")));
  assert.equal(await code(() => add(delaware, lei(withLeiCheck("HAMSU0SYNTHETIC002").replace("HA", "AH")))), refused);
  const similar = await create("legal_entity", register("7654321", "US-DE", "REG-A"));
  assert.equal(await code(() => add(similar, tax)), taken, "conflicting evidence is refused, not merged");

  // The document must belong to the case that verified it.
  const document = uuidv4();
  await query(`INSERT INTO verification_document (verification_document_id, verification_case_id, document_code, object_key, uploaded_at) VALUES ($1,$2,'synthetic','synthetic',NOW())`, [document, evidenceCase]);
  await add(stranger, passport("FR00003", "FR", { documentId: document, validFrom: "2025-01-01", expiresOn: "2035-01-01" }));
  assert.equal(await code(() => add(stranger, passport("FR00004", "FR", { documentId: uuidv4() }))), refused);
  assert.equal(await code(() => add(stranger, passport("FR00005", "FR", { validFrom: "2035-01-01", expiresOn: "2025-01-01" }))), refused);

  for (const [type, evidence] of [
    ["natural_person", passport("P0000001", "GB")],
    ["natural_person", passport("TOOLONG0000001")],
    ["legal_entity", register("1", undefined, "REG-A")],
    ["legal_entity", register("1", "US-DE")],
    ["legal_entity", register("1", "DE", "REG-A")],
    ["legal_entity", register("1", "IR", "REG-A", "IR")],
    ["legal_entity", passport("P0000001")],
    ["natural_person", passport("P0000001", "DEU")],
    ["natural_person", passport("P0000001", "IR")],
    ["natural_person", passport("\u0421012345")],
    ["natural_person", passport("--")],
    ["natural_person", passport("C01X00T47", "DE", { authority: "REG-N" })],
    ["natural_person", { scheme: "national_identity_document", issuingCountry: "DE", value: "C01X00T47" }],
  ] as Array<[PartyType, VerifiedIdentifier]>) {
    assert.equal(await code(() => create(type, evidence)), refused, JSON.stringify([type, evidence]));
  }
  assert.equal(await code(() => create("natural_person")), refused, "no party without evidence");

  // The context follows the same rule for a foreign person, and stays closed.
  await query(`UPDATE user_account SET trading_party_id = $2 WHERE user_account_id = $1`, [account, person]);
  const waiting = await contexts.forAccount(account);
  assert.deepEqual([waiting.partyId, waiting.verified], [person, false]);
  assertClosed(waiting, "IDENTITY_NOT_VERIFIED");

  // A retired policy accepts nothing new, and its history stays.
  await query(`UPDATE identity_policy_version SET status = 'retired', retired_by = 'checker', retired_at = NOW(), retire_reason = 'synthetic' WHERE policy_version = 1`);
  assert.equal(await code(() => create("natural_person", passport("NEW00002"))), refused);
  assert.equal((await evidenceOf(person)).length, 4);
}

async function run() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required for trading-party.test.ts");
  await migrationKeepsHistory();

  await resetIdentitySchemaForTests();
  await everyAccountConsents();
  await identitiesAreConfirmed();
  // No fee debt is known and the state is current; fee-debt.test.ts covers the rest.
  await query(`UPDATE fee_debt_sync SET compared_at = NOW()`);
  const vault = await startFakeVault();
  putFinnotechBundle(vault, { nid: "0099999999", secret: "synthetic", services: { companyInfo: true, boardMembers: true, authorizedSignatories: true } });
  clearIdentityFinnotechTokenCache();
  fakeProvider();

  // ---------- Two accounts register one company ----------
  const [u1, u2] = [await user(), await user()];
  const [o1, o2] = [await organization(u1), await organization(u2)];
  const [s1, s2] = await Promise.all([submit(u1), submit(u2)]);
  assert.deepEqual(s1, s2);
  assert.equal(await parties(), 0, "an unverified identifier creates nothing");
  const race = await Promise.all([u1, u2].map((u) => code(() => decide(u, "company_kyb"))));
  assert.deepEqual([...race].sort(), ["TRADING_PARTY_ALREADY_EXISTS", "ok"], "concurrent approvals: exactly one wins");
  assert.equal(await parties(), 1);
  const first = race[0] === "ok";
  const [rep, org, other, otherOrg] = first ? [u1, o1, u2, o2] : [u2, o2, u1, o1];
  const party = (await partyOf(org))!;
  assert.match(party, /^[0-9a-f]{8}-[0-9a-f]{4}-4/);
  assert.equal([org, otherOrg, rep, other].includes(party), false, "the id is generated, not taken from a record or an account");
  assert.equal(await partyOf(otherOrg), null);
  const status = await query<{ status: string }>(`SELECT status FROM verification_case WHERE verification_case_id = $1`, [await caseId(other, "company_kyb")]);
  assert.equal(status.rows[0].status, "under_review", "the refused approval left nothing behind");
  assert.equal(await code(() => decide(other, "company_kyb")), "TRADING_PARTY_ALREADY_EXISTS");

  // ---------- A company approved before D-172 has no party; a later duplicate does not take its place ----------
  const [earlierUser, laterUser] = [await user(), await user()];
  const [earlierOrg, laterOrg] = [await organization(earlierUser), await organization(laterUser)];
  await query(`UPDATE organization SET company_national_id = '40404040404' WHERE organization_id = $1`, [earlierOrg]);
  await query(
    `INSERT INTO verification_case (verification_case_id, party_type, party_id, user_account_id, case_kind, status, created_at, updated_at)
     VALUES ($1,'legal_entity',$2,$3,'company_kyb','approved',NOW(),NOW())`, [uuidv4(), earlierOrg, earlierUser]);
  await submit(laterUser, "40404040404");
  assert.equal(await code(() => decide(laterUser, "company_kyb")), "TRADING_PARTY_ALREADY_EXISTS");
  assert.deepEqual([await partyOf(earlierOrg), await partyOf(laterOrg), await parties()], [null, null, 1], "nobody was linked");

  // ---------- No enumeration: a taken and a free identifier answer alike ----------
  const [probeTaken, probeFree] = [await user(), await user()];
  await organization(probeTaken);
  await organization(probeFree);
  assert.deepEqual(await submit(probeTaken), await submit(probeFree, "20202020202"));

  // ---------- Knowing or registering a company gives no access ----------
  await query(`UPDATE verification_case SET status = 'under_review' WHERE verification_case_id = $1`, [await caseId(rep, "ceo_kyc")]);
  assert.equal(await code(() => decide(rep, "ceo_kyc")), "REPRESENTATIVE_IDENTITY_MISSING", "a board listing alone proves no person");
  await query(`UPDATE organization_operator SET ceo_identity_evidence_at = NOW() WHERE user_account_id = $1`, [rep]);
  await decide(rep, "ceo_kyc");
  await decide(rep, "authority");
  // All three approvals, but no confirmed number of the person: nobody is activated (D-290).
  for (const u of [rep, other, probeTaken]) {
    const c = await contexts.forAccount(u);
    assert.deepEqual([c.partyId, c.organizationId, c.representative, c.verified], [null, null, { required: true, authorized: false }, false]);
    assertClosed(c, "REPRESENTATIVE_NOT_AUTHORIZED");
  }

  // ---------- The last approval activates the representative (D-290) ----------
  const ORDERS = [["company_kyb", "ceo_kyc", "authority"], ["authority", "company_kyb", "ceo_kyc"], ["ceo_kyc", "authority", "company_kyb"]];
  const active = async (id: string) => (await query<{ u: string; member: string }>(
    `SELECT ra.user_account_id AS u, m.status AS member FROM representative_authority ra
     LEFT JOIN organization_membership m USING (organization_id, user_account_id)
     WHERE ra.organization_id = $1 AND ra.is_active_v1 AND ra.status = 'active'`, [id])).rows;
  const activations = async (u: string) => (await query<{ outcome: string; permission: string; actor: string }>(
    `SELECT a.outcome, a.permission_key_used AS permission, a.decided_by_actor_id AS actor
     FROM verification_decision_audit a JOIN verification_case c USING (verification_case_id)
     WHERE c.user_account_id = $1 AND a.action = 'status_change' ORDER BY a.decided_at`, [u])).rows;
  /** The evidence that the personal steps leave (kyc-journey.test.ts covers the steps themselves). */
  const prove = async (u: string) => {
    await query(`UPDATE organization_operator SET ceo_identity_evidence_at = NOW() WHERE user_account_id = $1`, [u]);
    await query(
      `INSERT INTO mobile_contact (mobile_contact_id, user_account_id, e164_number, country_code, recorded_at, ownership_match_status, access_verified_at)
       VALUES ($1,$2,'09120000001','IR',NOW(),'matched',NOW())`, [uuidv4(), u]);
    await query(`UPDATE verification_case SET status = 'under_review' WHERE user_account_id = $1 AND case_kind = 'ceo_kyc'`, [u]);
  };
  for (const [i, order] of ORDERS.entries()) {
    const u = await user();
    const id = await organization(u);
    await submit(u, `3030303030${i}`);
    await prove(u);
    await decide(u, order[0]);
    await decide(u, order[1]);
    assert.deepEqual(await active(id), [], "two approvals are not enough");
    await decide(u, order[2]);
    assert.deepEqual(await active(id), [{ u, member: "active" }]);
    assert.deepEqual(await activations(u), [{ outcome: "representative_activated", permission: "kyc:decide", actor: "op" }]);
    const c = await contexts.forAccount(u);
    assert.deepEqual([c.organizationId, c.representative.authorized, c.verified], [id, true, true]);
    assertClosed(c);
  }
  // What is told about it: ids and states, once for each fact. A first approval by one operator tells nobody.
  type Told = { account_id?: string; status?: string; case_kind?: string; complete?: boolean; party_id?: string | null; party_kind?: string; new_account_id?: string | null; previous_account_id?: string | null };
  const told = async (u: string) => (await query<{ event_type: string; payload: Told }>(
    `SELECT event_type, payload FROM outbox_message WHERE payload->>'account_id' = $1 OR payload->>'new_account_id' = $1 ORDER BY created_at`, [u])).rows
    .map(({ event_type, payload }) => [event_type.replace("identity.", ""), ...(payload.status ? [payload.status, payload.complete] : []),
      ...(payload.new_account_id ? [payload.previous_account_id] : [])].join(" "));
  assert.deepEqual((await query(`SELECT 1 FROM outbox_message WHERE event_type <> 'identity.party_restriction_changed'`)).rows, [], "the switch is closed");
  process.env.IDENTITY_NOTICE_EVENTS_ENABLED = "true";
  // Two reviewers decide the last two cases at the same moment: exactly one activation.
  const fast = await user();
  const fastOrg = await organization(fast);
  await submit(fast, "70707070707");
  await prove(fast);
  await decide(fast, "company_kyb");
  await Promise.all([decide(fast, "ceo_kyc"), decide(fast, "authority")]);
  assert.deepEqual(await active(fastOrg), [{ u: fast, member: "active" }]);
  assert.equal((await activations(fast)).length, 1);
  assert.deepEqual((await told(fast)).sort(), ["representative_replaced ", "verification_status_changed approved false", "verification_status_changed approved false",
    "verification_status_changed approved true", "verification_status_changed under_review false"]);
  // A replacement: another account of the same company, with approvals and proof of its own.
  const heir = await user();
  await query(
    `INSERT INTO organization_operator (user_account_id, organization_id, ceo_full_name, ceo_identity_info, created_at)
     VALUES ($1,$2,'Synthetic CEO','synthetic',NOW())`, [heir, fastOrg]);
  await submit(heir, "70707070707");
  await prove(heir);
  await decide(heir, "ceo_kyc");
  await decide(heir, "authority");
  assert.deepEqual(await active(fastOrg), [{ u: fast, member: "active" }], "the earlier one stays until the last approval");
  await decide(heir, "company_kyb");
  assert.deepEqual(await active(fastOrg), [{ u: heir, member: "active" }]);
  assert.equal((await contexts.forAccount(fast)).partyId, null);
  assert.deepEqual((await activations(fast)).map((r) => r.outcome), ["representative_activated", "representative_superseded"]);
  assert.deepEqual(await told(heir), ["representative_change_received", "verification_status_changed approved false", "verification_status_changed approved false",
    "verification_status_changed approved true", `representative_replaced ${fast}`]);
  const { payload: whole } = (await query<{ payload: Told }>(
    `SELECT payload FROM outbox_message WHERE payload->>'account_id' = $1 AND payload->>'complete' = 'true'`, [heir])).rows[0];
  assert.deepEqual(Object.keys(whole).sort(), ["account_id", "case_kind", "change_id", "changed_at", "complete", "party_id", "party_kind", "status"]);
  assert.deepEqual([whole.party_id, whole.party_kind, whole.case_kind], [await partyOf(fastOrg), "legal_entity", "company_kyb"]);
  // A rejection activates nobody, and a number that is no longer confirmed does not count.
  for (const spoil of ["reject", "number"] as const) {
    const u = await user();
    const id = await organization(u);
    await submit(u, spoil === "reject" ? "80808080808" : "90909090909");
    await prove(u);
    await decide(u, "company_kyb");
    await decide(u, "ceo_kyc");
    if (spoil === "number") await query(`UPDATE mobile_contact SET access_verified_at = NULL WHERE user_account_id = $1`, [u]);
    await decide(u, "authority", spoil === "reject" ? "rejected" : "approved");
    assert.deepEqual(await active(id), []);
    assert.equal((await told(u)).slice(-1)[0], `verification_status_changed ${spoil === "reject" ? "rejected" : "approved"} false`, "not finished without a representative");
  }

  // Checking again activates only when the missing condition is there, once, and never after a replacement.
  const evidenceOf = async (u: string) =>
    (await query<{ at: Date | null }>(`SELECT ceo_identity_evidence_at AS at FROM organization_operator WHERE user_account_id = $1`, [u])).rows[0].at;
  const again = async (u: string, seen?: Date) => {
    const input = { verificationCaseId: await caseId(u, "authority"), reason: "Checked again", identityEvidenceAt: seen ?? (await evidenceOf(u)) ?? new Date() };
    return byTwo<object>((operator) => support.activateApprovedRepresentative(operator, input), "op2");
  };
  for (const [i, [spoil, repair]] of ([
    [`UPDATE user_account SET status = 'disabled' WHERE user_account_id = $1`, `UPDATE user_account SET status = 'active' WHERE user_account_id = $1`],
    // What a changed national code leaves: no number and no evidence of the earlier person.
    [`UPDATE organization_operator SET ceo_identity_evidence_at = NULL WHERE user_account_id = $1`, `UPDATE organization_operator SET ceo_identity_evidence_at = NOW() WHERE user_account_id = $1`],
  ] as const).entries()) {
    const u = await user();
    const id = await organization(u);
    await submit(u, `6060606060${i}`);
    await prove(u);
    await decide(u, "company_kyb");
    await decide(u, "ceo_kyc");
    await assert.rejects(again(u), /approved signing-authority/);
    await query(spoil, [u]);
    await decide(u, "authority");
    await assert.rejects(again(u), /missing/);
    assert.deepEqual([await active(id), await activations(u)], [[], []]);
    await query(repair, [u]);
    // Evidence that the registry does not confirm activates nobody either (D-344).
    const answers = (result: string) => query(
      `UPDATE verification_check k SET result = $2 FROM verification_case c
       WHERE c.verification_case_id = k.verification_case_id AND c.user_account_id = $1 AND k.check_purpose = 'national_identity'`, [u, result]);
    await answers("mismatched");
    await assert.rejects(again(u), /missing/);
    await answers("matched");
    assert.deepEqual(await again(u), { activated: true });
    assert.deepEqual(await active(id), [{ u, member: "active" }]);
    assert.deepEqual(await activations(u), [{ outcome: "representative_activated", permission: "kyc:decide", actor: "op2" }]);
    await assert.rejects(again(u), /already decided/);
    assert.equal((await activations(u)).length, 1);
  }
  await assert.rejects(again(fast), /already decided/);
  assert.deepEqual(await active(fastOrg), [{ u: heir, member: "active" }], "a replaced representative does not come back");
  // Evidence that came after the CEO approval was seen by nobody: the last approval does not accept it.
  const unseen = await user();
  const unseenOrg = await organization(unseen);
  await submit(unseen, "52525252525");
  await prove(unseen);
  await decide(unseen, "ceo_kyc");
  await query(`UPDATE organization_operator SET ceo_identity_evidence_at = NOW() WHERE user_account_id = $1`, [unseen]);
  await decide(unseen, "company_kyb");
  await decide(unseen, "authority");
  assert.deepEqual([await active(unseenOrg), await activations(unseen)], [[], []]);
  // Only the evidence the operator saw is accepted.
  const earlier = (await evidenceOf(unseen))!;
  await query(`UPDATE organization_operator SET ceo_identity_evidence_at = ceo_identity_evidence_at + INTERVAL '20 milliseconds' WHERE user_account_id = $1`, [unseen]);
  await new Promise((done) => setTimeout(done, 60));
  const recorded = (await evidenceOf(unseen))!;
  for (const named of [earlier, new Date(recorded.getTime() + 1000)]) await assert.rejects(again(unseen, named), /not the one reviewed/);
  assert.deepEqual(await active(unseenOrg), []);
  // One operator alone activates nobody, and an approval given for earlier evidence does not count for newer evidence.
  const check = async (operator: string) => support.activateApprovedRepresentative(operator, {
    verificationCaseId: await caseId(unseen, "authority"), reason: "Checked again", identityEvidenceAt: (await evidenceOf(unseen))!,
  });
  const WAITING = { activated: false, outcome: "awaiting_second_approval" };
  assert.deepEqual(await check("op-a"), WAITING);
  assert.equal(await code(() => check("op-a")), "SECOND_APPROVER_REQUIRED");
  assert.deepEqual(await active(unseenOrg), []);
  await query(`UPDATE organization_operator SET ceo_identity_evidence_at = NOW() WHERE user_account_id = $1`, [unseen]);
  assert.deepEqual(await check("op-first"), WAITING);
  assert.deepEqual(await active(unseenOrg), []);
  assert.deepEqual(await again(unseen), { activated: true });
  assert.deepEqual(await active(unseenOrg), [{ u: unseen, member: "active" }]);
  // A representative who lost the authority is ended at once, and does not come back on the same approvals.
  const end = async (u: string) =>
    support.deactivateRepresentative("op2", { verificationCaseId: await caseId(u, "authority"), reason: "Left the company" });
  const newVideo = async (u: string) =>
    support.requestNewVideo("op2", { verificationCaseId: await caseId(u, "ceo_kyc"), reason: "Face not visible" });
  assert.equal(await code(() => newVideo(unseen)), "NEW_VIDEO_NOT_POSSIBLE", "the representative is already active");
  assert.equal(await code(() => end(fast)), "REPRESENTATIVE_NOT_ACTIVE");
  assert.deepEqual(await active(fastOrg), [{ u: heir, member: "active" }], "a refusal does not touch the successor");
  assert.equal(await code(async () => support.deactivateRepresentative("op2", { verificationCaseId: await caseId(unseen, "company_kyb"), reason: "x" })), "REPRESENTATIVE_NOT_ACTIVE");
  assert.deepEqual(await end(unseen), { deactivated: true });
  assert.deepEqual(await active(unseenOrg), []);
  assertClosed(await contexts.forAccount(unseen), "REPRESENTATIVE_NOT_AUTHORIZED");
  const { payload: ending } = (await query<{ payload: Told }>(
    `SELECT payload FROM outbox_message WHERE payload->>'previous_account_id' = $1`, [unseen])).rows[0];
  assert.deepEqual([ending.new_account_id, ending.party_id], [null, await partyOf(unseenOrg)], "the person is told, and nobody follows");
  assert.deepEqual((await activations(unseen)).map((r) => [r.outcome, r.permission]),
    [["representative_activated", "kyc:decide"], ["representative_deactivated", "kyc:decide"]]);
  assert.equal((await query(`SELECT 1 FROM organization_membership WHERE user_account_id = $1 AND status = 'active'`, [unseen])).rowCount, 0);
  assert.equal(await code(() => end(unseen)), "REPRESENTATIVE_NOT_ACTIVE");
  await assert.rejects(again(unseen), /already decided/);
  assert.equal(await code(() => newVideo(unseen)), "NEW_VIDEO_NOT_POSSIBLE");
  // Another video on an approved CEO case: the approval stays, and only a check accepts the new one.
  const retake = await user();
  const retakeOrg = await organization(retake);
  await submit(retake, "53535353535");
  await prove(retake);
  assert.equal(await code(() => newVideo(retake)), "NEW_VIDEO_NOT_POSSIBLE", "a case under review is returned instead");
  await decide(retake, "ceo_kyc");
  // No request while a case of the company is rejected, and the evidence stays; the newest case counts.
  const retakeProof = await evidenceOf(retake);
  for (const kind of ["company_kyb", "authority"]) {
    await query(`UPDATE verification_case SET status = 'rejected' WHERE verification_case_id = $1`, [await caseId(retake, kind)]);
    assert.equal(await code(() => newVideo(retake)), "NEW_VIDEO_NOT_POSSIBLE", `${kind} is rejected`);
    assert.deepEqual(await evidenceOf(retake), retakeProof);
    await query(`UPDATE verification_case SET status = 'under_review' WHERE verification_case_id = $1`, [await caseId(retake, kind)]);
  }
  await query(
    `INSERT INTO verification_case (verification_case_id, party_type, party_id, user_account_id, case_kind, status, created_at, updated_at)
     SELECT gen_random_uuid(), party_type, party_id, user_account_id, case_kind, 'rejected', created_at - INTERVAL '1 day', updated_at
     FROM verification_case WHERE verification_case_id = $1`, [await caseId(retake, "company_kyb")]);
  assert.deepEqual(await newVideo(retake), { requested: true });
  assert.equal(await code(() => newVideo(retake)), "NEW_VIDEO_NOT_POSSIBLE", "one request at a time");
  await decide(retake, "company_kyb");
  await decide(retake, "authority");
  await assert.rejects(again(retake), /missing/);
  await query(`UPDATE organization_operator SET ceo_identity_evidence_at = NOW() WHERE user_account_id = $1`, [retake]);
  assert.equal((await query<{ status: string }>(`SELECT status FROM verification_case WHERE verification_case_id = $1`, [await caseId(retake, "ceo_kyc")])).rows[0].status, "approved");
  assert.deepEqual(await active(retakeOrg), []);
  assert.deepEqual(await again(retake), { activated: true });
  assert.deepEqual(await active(retakeOrg), [{ u: retake, member: "active" }]);
  // A returned case: the other two approvals activate nobody until it is approved with new evidence.
  const back = await user();
  const backOrg = await organization(back);
  await submit(back, "51515151515");
  await prove(back);
  const backCeo = await caseId(back, "ceo_kyc");
  await support.requestMissingInformation("op", { verificationCaseId: backCeo, reason: "Dark video", authorizationBasis: "kyc:preliminary:review" });
  assert.equal((await told(back)).slice(-1)[0], "verification_status_changed correction_required false");
  await decide(back, "company_kyb");
  await decide(back, "authority");
  await assert.rejects(again(back), /missing/);
  assert.deepEqual(await active(backOrg), []);
  await query(`UPDATE organization_operator SET ceo_identity_evidence_at = NOW() WHERE user_account_id = $1`, [back]);
  await query(`UPDATE verification_case SET status = 'under_review' WHERE verification_case_id = $1`, [backCeo]);
  await decide(back, "ceo_kyc");
  assert.deepEqual(await active(backOrg), [{ u: back, member: "active" }]);

  assert.deepEqual((await told(retake)).slice(-2), ["verification_status_changed approved true", "representative_replaced "], "finished by the check, not by an approval");
  delete process.env.IDENTITY_NOTICE_EVENTS_ENABLED;

  // ---------- An authorized representative ----------
  await authorize(rep, org);
  const ctx = await contexts.forAccount(rep);
  assert.deepEqual(ctx, {
    contractVersion: 1, userAccountId: rep, accountActive: true, partyType: "legal_entity", partyId: party, organizationId: org,
    representative: { required: true, authorized: true }, verified: true, syntheticTest: false,
    organizer: { allowed: false, reasons: CLOSED }, participant: { allowed: false, reasons: CLOSED },
  });
  assert.equal(JSON.stringify(ctx).includes(COMPANY) || JSON.stringify(ctx).includes(CEO), false, "no national identifier leaves identity");

  // ---------- The representative changes; the party does not ----------
  const next = await user();
  await authorize(next, org);
  assert.equal((await contexts.forAccount(next)).partyId, party);
  assert.equal((await contexts.forAccount(rep)).partyId, null, "a replaced representative loses the party at once");
  await query(`UPDATE organization_membership SET status = 'inactive' WHERE user_account_id = $1`, [next]);
  assertClosed(await contexts.forAccount(next), "REPRESENTATIVE_NOT_AUTHORIZED");
  await query(`UPDATE organization_membership SET status = 'active' WHERE user_account_id = $1`, [next]);
  await query(`UPDATE user_account SET status = 'disabled' WHERE user_account_id = $1`, [next]);
  const disabled = await contexts.forAccount(next);
  assert.deepEqual([disabled.accountActive, disabled.partyId], [false, null]);
  assertClosed(disabled, "ACCOUNT_NOT_ACTIVE");
  await query(`UPDATE user_account SET status = 'active' WHERE user_account_id = $1`, [next]);
  assert.equal((await contexts.forAccount(next)).partyId, party, "the same party after reactivation");
  await query(`UPDATE representative_authority SET signing_authority_status = 'rejected' WHERE user_account_id = $1`, [next]);
  assertClosed(await contexts.forAccount(next), "REPRESENTATIVE_NOT_AUTHORIZED");
  await query(`UPDATE representative_authority SET signing_authority_status = 'established' WHERE user_account_id = $1`, [next]);
  await query(`UPDATE verification_case SET status = 'rejected' WHERE verification_case_id = $1`, [await caseId(rep, "ceo_kyc")]);
  const unverified = await contexts.forAccount(next);
  assert.deepEqual([unverified.partyId, unverified.verified], [party, false]);
  assertClosed(unverified, "IDENTITY_NOT_VERIFIED");

  // An authorized representative of an unverified company, and of two companies.
  await authorize(other, otherOrg);
  assertClosed(await contexts.forAccount(other), "IDENTITY_NOT_VERIFIED", "TRADING_PARTY_NOT_ESTABLISHED");
  await authorize(other, org);
  assertClosed(await contexts.forAccount(other), "REPRESENTED_PARTY_AMBIGUOUS");

  // ---------- The database itself refuses ----------
  const denied = (sql: string, params: unknown[] = []) => assert.rejects(() => query(sql, params), /immutable|cannot change|trading_party_identifier/);
  await denied(`UPDATE organization SET company_national_id = '30303030303' WHERE organization_id = $1`, [org]);
  await denied(`UPDATE organization SET trading_party_id = NULL WHERE organization_id = $1`, [org]);
  await denied(`UPDATE trading_party SET party_type = 'natural_person'`);
  await denied(`DELETE FROM trading_party_identifier`);
  await denied(`UPDATE trading_party_identifier SET identifier_value = '30303030303'`);
  await denied(
    `INSERT INTO trading_party_identifier (trading_party_id, party_type, identifier_scheme, issuing_country, identifier_value, verification_case_id)
     SELECT trading_party_id, party_type, identifier_scheme, issuing_country, identifier_value, verification_case_id FROM trading_party_identifier LIMIT 1`);
  await query(`UPDATE organization SET legal_name = 'Renamed Co' WHERE organization_id = $1`, [org]);
  assert.equal(await partyOf(org), party, "a renamed company stays the same party");

  // ---------- An identifier cannot be replaced behind a finished check ----------
  const racer = await user();
  const racerOrg = await organization(racer);
  beforeAnswer = async () => {
    assert.equal(await code(() => submit(racer, "40404040404")), "SUBMISSION_IN_PROGRESS");
    // As if this process had been given up as ended: the check while the cases are held is still there.
    await query(`UPDATE provider_call_attempt SET finished_at = NOW() WHERE user_account_id = $1 AND finished_at IS NULL`, [racer]);
    await submit(racer, "40404040404");
  };
  assert.equal(await code(() => submit(racer, "50505050505")), "IDENTIFIERS_LOCKED");
  const kept = await query<{ id: string }>(`SELECT company_national_id AS id FROM organization WHERE organization_id = $1`, [racerOrg]);
  assert.equal(kept.rows[0].id, "40404040404");

  // ---------- Foreign companies follow no Iranian rule ----------
  const foreign = await user();
  const foreignOrg = await organization(foreign);
  await submit(foreign, "60606060606");
  await query(`UPDATE organization SET country_of_incorporation = 'AE' WHERE organization_id = $1`, [foreignOrg]);
  assert.equal(await code(() => decide(foreign, "company_kyb")), "PARTY_IDENTITY_NOT_VERIFIABLE");
  await authorize(foreign, foreignOrg);
  assertClosed(await contexts.forAccount(foreign), "IDENTITY_NOT_VERIFIED", "TRADING_PARTY_NOT_ESTABLISHED");

  // ---------- Persons ----------
  const person = await user("iranian_individual");
  const openPersonCase = (u: string) => query(
    `INSERT INTO verification_case (verification_case_id, party_type, party_id, user_account_id, case_kind, status, created_at, updated_at)
     VALUES ($1,'natural_person',$2,$2,'iranian_individual_kyc','under_review',NOW(),NOW())`, [uuidv4(), u]);
  await openPersonCase(person);
  assert.equal(await code(() => decide(person, "iranian_individual_kyc")), "IDENTITY_NOT_CONFIRMED", "no national ID recorded");
  await query(`INSERT INTO iranian_national_identity (user_account_id, national_id_number, created_at) VALUES ($1,'0012345678',NOW())`, [person]);
  assertClosed(await contexts.forAccount(person), "IDENTITY_NOT_VERIFIED", "TRADING_PARTY_NOT_ESTABLISHED");
  await decide(person, "iranian_individual_kyc");
  const personal = await contexts.forAccount(person);
  assert.deepEqual([personal.organizationId, personal.verified, personal.representative], [null, true, { required: false, authorized: false }]);
  assert.ok(personal.partyId && personal.partyId !== person, "a person's party is not the account");
  assertClosed(personal);
  await query(`UPDATE user_account SET email = 'moved@example.test' WHERE user_account_id = $1`, [person]);
  assert.equal((await contexts.forAccount(person)).partyId, personal.partyId, "a changed contact changes nothing");
  await denied(`UPDATE user_account SET trading_party_id = NULL WHERE user_account_id = $1`, [person]);
  await denied(`UPDATE iranian_national_identity SET national_id_number = '0011111111' WHERE user_account_id = $1`, [person]);
  await assert.rejects(async () =>
    query(`INSERT INTO iranian_national_identity (user_account_id, national_id_number, created_at) VALUES ($1,'0012345678',NOW())`, [await user("iranian_individual")]),
    /iranian_national_id_uq/, "a second account cannot claim the same person");
  assert.equal(await code(() => contexts.forAccount(uuidv4())), "ACCOUNT_NOT_FOUND");

  await foreignParties();

  // ---------- The market services' own adapters read this contract ----------
  await query(`UPDATE representative_authority SET is_active_v1 = FALSE, status = 'superseded'`);
  await authorize(next, org);
  const server = createServer((req, res) => {
    if (req.url === "/token") {
      req.resume();
      res.setHeader("content-type", "application/json");
      return void res.end(JSON.stringify({ access_token: "synthetic", expires_in: 300 }));
    }
    void contexts.forAccount(req.url!.split("/").pop()!).then((c) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(c));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.IDENTITY_INTERNAL_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const credential = mkdtempSync(join(tmpdir(), "service-"));
  writeFileSync(join(credential, "secret"), "synthetic");
  Object.assign(process.env, {
    CONFIG_READ_TOKEN_URL: `${process.env.IDENTITY_INTERNAL_URL}/token`, CONFIG_READ_CLIENT_ID: "svc-synthetic",
    CONFIG_READ_CLIENT_SECRET_FILE: join(credential, "secret"),
  });
  for (const service of ["opportunity-service", "competition-service"]) {
    const adapter = join(__dirname, "..", "..", "..", service, "src", "infra", "identity");
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { httpIdentityPort } = require(adapter) as { httpIdentityPort: { participationContext(id: string): Promise<{ partyId: string | null; organizer: { allowed: boolean }; participant: { allowed: boolean } }> } };
    const read = await httpIdentityPort.participationContext(next);
    assert.deepEqual([read.partyId, read.organizer.allowed, read.participant.allowed], [party, false, false], service);
    const without = await httpIdentityPort.participationContext(rep);
    assert.deepEqual([without.partyId, without.organizer.allowed, without.participant.allowed], [null, false, false], "no party is an answer that allows nothing");
  }
  rmSync(credential, { recursive: true });
  await new Promise((r) => server.close(r));

  setFinnotechKycFetch(null);
  await vault.close();
  await closePool();
  console.log("trading-party.test.ts: ok");
}

run().catch(async (err) => {
  console.error(err);
  await closePool().catch(() => undefined);
  process.exit(1);
});
