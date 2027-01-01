import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";
import { approvesAlone } from "../approval-mode";
import { query, withTransaction } from "../db";
import { COUNTRY_CODES } from "../validation/legal-entity";

/**
 * The versions of the evidence policy for foreign persons and companies (D-318, D-356). A version is prepared complete and
 * never edited; a correction is the next version. One version is in force at a time, from its approval until it is retired.
 * It says which documents a reviewer may accept. It opens no review, approves nobody and says nothing about trading.
 */
export const EVIDENCE_SCHEMES = [
  "passport", "national_identity_document", "residence_identifier", "company_registration", "lei", "tax_identifier",
] as const;
type Scheme = (typeof EVIDENCE_SCHEMES)[number];
/** These only support other evidence: companies of a group may share a tax number, and a LEI proves no registration. */
const SUPPORTING: ReadonlySet<Scheme> = new Set<Scheme>(["lei", "tax_identifier"]);
const CHARACTERS = { digits: "[0-9]", letters_digits: "[A-Z0-9]" } as const;
type Characters = keyof typeof CHARACTERS;

/** One accepted document. The number is described by its characters and length; nobody writes a regular expression. */
export type EvidenceRule = {
  partyType: "natural_person" | "legal_entity";
  scheme: Scheme;
  /** ISO 3166-1 alpha-2; empty for a LEI only. */
  issuingCountry: string;
  jurisdiction: string;
  issuingAuthority: string;
  characters: Characters;
  minLength: number;
  maxLength: number;
  canEstablishParty: boolean;
};

const RULE_FIELDS = [
  "partyType", "scheme", "issuingCountry", "jurisdiction", "issuingAuthority", "characters", "minLength", "maxLength", "canEstablishParty",
].sort().join();
const MAX_RULES = 500;
const MAX_LENGTH = 64;
const LOCK = "identity-evidence-policy";

const conflict = (code: string, message: string) => new ConflictException({ code, message });
const invalid = (field: string) => new BadRequestException({ code: "VALIDATION", message: "The value is invalid", field });
const missing = () => new NotFoundException({ code: "EVIDENCE_POLICY_NOT_FOUND", message: "There is no such version" });
const changed = () => conflict("EVIDENCE_POLICY_CHANGED", "Another version was prepared since. Load the list again.");

function told(value: string, field: string, limit: number): string {
  const text = value.normalize("NFC").trim();
  if (!text || text.length > limit) throw invalid(field);
  return text;
}

function readRule(value: unknown, at: number): EvidenceRule {
  const field = (name: string) => `rules.${at}.${name}`;
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join() !== RULE_FIELDS) throw invalid(`rules.${at}`);
  const rule = value as EvidenceRule;
  if (rule.partyType !== "natural_person" && rule.partyType !== "legal_entity") throw invalid(field("partyType"));
  if (!EVIDENCE_SCHEMES.includes(rule.scheme)) throw invalid(field("scheme"));
  for (const name of ["issuingCountry", "jurisdiction", "issuingAuthority"] as const) {
    if (typeof rule[name] !== "string" || rule[name].length > MAX_LENGTH) throw invalid(field(name));
  }
  if (rule.issuingCountry === "" ? rule.scheme !== "lei" : !COUNTRY_CODES.has(rule.issuingCountry)) throw invalid(field("issuingCountry"));
  if (!Object.prototype.hasOwnProperty.call(CHARACTERS, rule.characters)) throw invalid(field("characters"));
  if (!Number.isInteger(rule.minLength) || rule.minLength < 1) throw invalid(field("minLength"));
  if (!Number.isInteger(rule.maxLength) || rule.maxLength < rule.minLength || rule.maxLength > MAX_LENGTH) throw invalid(field("maxLength"));
  if (typeof rule.canEstablishParty !== "boolean" || (rule.canEstablishParty && SUPPORTING.has(rule.scheme))) throw invalid(field("canEstablishParty"));
  return rule;
}

function readRules(value: unknown): EvidenceRule[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_RULES) throw invalid("rules");
  const rules = value.map(readRule);
  const targets = rules.map((rule) => [rule.partyType, rule.scheme, rule.issuingCountry, rule.jurisdiction, rule.issuingAuthority].join("|"));
  const twice = targets.findIndex((target, at) => targets.indexOf(target) !== at);
  if (twice >= 0) throw invalid(`rules.${twice}`);
  return rules;
}

const patternOf = (rule: EvidenceRule) => `${CHARACTERS[rule.characters]}{${rule.minLength},${rule.maxLength}}`;

/** One change at a time; a second one then sees the first. */
async function newestVersion(client: PoolClient): Promise<number> {
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [LOCK]);
  const { rows } = await client.query<{ newest: number }>(`SELECT COALESCE(max(policy_version), 0)::int AS newest FROM identity_policy_version`);
  return rows[0].newest;
}

/** Records the next version as a draft. `basedOn` is the newest version that the operator saw, or 0. */
export async function prepareEvidencePolicy(
  operatorId: string, input: { basedOn: number; rules: unknown; changeNote: string },
): Promise<{ version: number; status: "draft" }> {
  const rules = readRules(input.rules);
  const note = told(input.changeNote, "changeNote", 1000);
  return withTransaction(async (client) => {
    const newest = await newestVersion(client);
    if (newest !== input.basedOn) throw changed();
    const version = newest + 1;
    await client.query(`INSERT INTO identity_policy_version (policy_version, prepared_by, change_note) VALUES ($1,$2,$3)`, [version, operatorId, note]);
    for (const [at, rule] of rules.entries()) {
      const target = [rule.partyType, rule.scheme, rule.issuingCountry, rule.jurisdiction, rule.issuingAuthority];
      // The table has the same rule; asked first, the answer names the entry.
      const { rows } = await client.query<{ ok: boolean }>(`SELECT identity_evidence_shape_ok($1,$2,$3,$4,$5) AS ok`, target);
      if (!rows[0].ok) throw invalid(`rules.${at}`);
      await client.query(
        `INSERT INTO identity_evidence_rule (policy_version, party_type, identifier_scheme, issuing_country, jurisdiction, issuing_authority, value_pattern, can_establish_party)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [version, ...target, patternOf(rule), rule.canEstablishParty]);
    }
    return { version, status: "draft" as const };
  });
}

type Held = { status: "draft" | "approved" | "retired"; prepared_by: string };
async function held(client: PoolClient, version: number): Promise<Held> {
  const { rows } = await client.query<Held>(`SELECT status, prepared_by FROM identity_policy_version WHERE policy_version = $1 FOR UPDATE`, [version]);
  if (!rows[0]) throw missing();
  return rows[0];
}

/** Puts the newest draft in force and ends the version before it, in one transaction. */
export async function approveEvidencePolicy(
  operatorId: string, input: { version: number; approvalReference: string }, superAdmin = false,
): Promise<{ version: number; status: "approved" }> {
  const reference = told(input.approvalReference, "approvalReference", 300);
  return withTransaction(async (client) => {
    const newest = await newestVersion(client);
    const draft = await held(client, input.version);
    if (draft.status !== "draft") throw conflict("EVIDENCE_POLICY_NOT_OPEN", "Only a draft is approved");
    if (newest !== input.version) throw changed();
    const own = draft.prepared_by === operatorId;
    if (own && !(await approvesAlone(client, "evidence_policy", superAdmin))) {
      throw conflict("SECOND_PERSON_REQUIRED", "Somebody who did not prepare this version has to approve it");
    }
    await client.query(
      `UPDATE identity_policy_version SET status = 'retired', retired_by = $1, retired_at = NOW(), retire_reason = $2 WHERE status = 'approved'`,
      [operatorId, `Replaced by version ${input.version}`]);
    await client.query(
      `UPDATE identity_policy_version SET status = 'approved', approved_by = $2, approval_reference = $3, approved_at = NOW(), sole_approval = $4
       WHERE policy_version = $1`, [input.version, operatorId, reference, own]);
    return { version: input.version, status: "approved" as const };
  });
}

/** Ends the version in force without another one: nothing further is accepted, and what was verified stays. One person is enough. */
export async function retireEvidencePolicy(
  operatorId: string, input: { version: number; reason: string },
): Promise<{ version: number; status: "retired" }> {
  const reason = told(input.reason, "reason", 2000);
  return withTransaction(async (client) => {
    await newestVersion(client);
    if ((await held(client, input.version)).status !== "approved") throw conflict("EVIDENCE_POLICY_NOT_IN_FORCE", "Only the version in force is ended");
    await client.query(
      `UPDATE identity_policy_version SET status = 'retired', retired_by = $2, retired_at = NOW(), retire_reason = $3 WHERE policy_version = $1`,
      [input.version, operatorId, reason]);
    return { version: input.version, status: "retired" as const };
  });
}

type VersionRow = {
  policy_version: number; status: Held["status"]; prepared_by: string; created_at: Date; change_note: string | null; approved_by: string | null;
  approval_reference: string | null; approved_at: Date | null; sole_approval: boolean; retired_by: string | null; retired_at: Date | null;
  retire_reason: string | null; rules: number;
};
const VERSION = `SELECT v.*, (SELECT count(*) FROM identity_evidence_rule r WHERE r.policy_version = v.policy_version)::int AS rules FROM identity_policy_version v`;
const shown = (row: VersionRow, operatorId: string) => ({
  version: row.policy_version, status: row.status, ruleCount: row.rules, isAuthor: row.prepared_by === operatorId,
  preparedBy: row.prepared_by, preparedAt: row.created_at.toISOString(), changeNote: row.change_note,
  approvedBy: row.approved_by, approvalReference: row.approval_reference, soleApproval: row.status === "draft" ? null : row.sole_approval,
  effectiveFrom: row.approved_at?.toISOString() ?? null, effectiveUntil: row.retired_at?.toISOString() ?? null,
  retiredBy: row.retired_by, retireReason: row.retire_reason,
});

/** Every version, newest first. */
export async function evidencePolicies(operatorId: string) {
  const { rows } = await query<VersionRow>(`${VERSION} ORDER BY policy_version DESC`);
  return {
    newest: rows[0]?.policy_version ?? 0,
    inForce: rows.find((row) => row.status === "approved")?.policy_version ?? null,
    versions: rows.map((row) => shown(row, operatorId)),
  };
}

/** One version with its rules. A rule whose number was not described by characters and length has null there. */
export async function evidencePolicy(operatorId: string, version: number) {
  const { rows: [row] } = await query<VersionRow>(`${VERSION} WHERE policy_version = $1`, [version]);
  if (!row) throw missing();
  const { rows: rules } = await query<{
    party_type: string; identifier_scheme: string; issuing_country: string; jurisdiction: string; issuing_authority: string; value_pattern: string; can_establish_party: boolean;
  }>(`SELECT party_type, identifier_scheme, issuing_country, jurisdiction, issuing_authority, value_pattern, can_establish_party
      FROM identity_evidence_rule WHERE policy_version = $1
      ORDER BY party_type DESC, identifier_scheme, issuing_country, jurisdiction, issuing_authority`, [version]);
  return {
    ...shown(row, operatorId),
    rules: rules.map((rule) => {
      const pattern = /^(\[0-9\]|\[A-Z0-9\])\{(\d+),(\d+)\}$/.exec(rule.value_pattern);
      return {
        partyType: rule.party_type, scheme: rule.identifier_scheme, issuingCountry: rule.issuing_country, jurisdiction: rule.jurisdiction,
        issuingAuthority: rule.issuing_authority,
        characters: pattern ? (pattern[1] === CHARACTERS.digits ? "digits" : "letters_digits") : null,
        minLength: pattern ? Number(pattern[2]) : null, maxLength: pattern ? Number(pattern[3]) : null,
        canEstablishParty: rule.can_establish_party,
      };
    }),
  };
}
