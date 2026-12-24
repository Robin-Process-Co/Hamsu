import { ConflictException } from "@nestjs/common";
import type { PoolClient } from "pg";

/**
 * Canonical trading-party identity (Decision D-172). A trading party exists only after a reviewer
 * approved the case that proves the national identifier. The unique constraint on the identifier
 * decides between concurrent approvals; nothing is ever merged or moved here.
 */
type DecidedCase = { verification_case_id: string; case_kind: string; party_id: string };

const notVerifiable = () =>
  new ConflictException({
    code: "PARTY_IDENTITY_NOT_VERIFIABLE",
    message: "The case holds no verified Iranian national identifier, so it cannot be approved",
  });

/** Runs inside the approval transaction; a refusal rolls the approval back. */
export async function establishTradingParty(client: PoolClient, decided: DecidedCase): Promise<void> {
  if (decided.case_kind === "company_kyb") return establishCompany(client, decided);
  if (decided.case_kind === "iranian_individual_kyc") return establishPerson(client, decided);
}

async function establishCompany(client: PoolClient, decided: DecidedCase): Promise<void> {
  const { rows } = await client.query<{
    company_national_id: string | null; country_of_incorporation: string; trading_party_id: string | null;
  }>(
    `SELECT company_national_id, country_of_incorporation, trading_party_id
     FROM organization WHERE organization_id = $1 FOR UPDATE`,
    [decided.party_id],
  );
  const org = rows[0];
  // The registry answer recorded last is the one for the identifier stored now.
  const registry = await client.query<{ result: string }>(
    `SELECT result FROM verification_check
     WHERE verification_case_id = $1 AND check_purpose = 'company_registration'
     ORDER BY recorded_at DESC LIMIT 1`,
    [decided.verification_case_id],
  );
  if (!org?.company_national_id || org.country_of_incorporation !== "IR" || registry.rows[0]?.result !== "passed") {
    throw notVerifiable();
  }
  if (org.trading_party_id) return;
  await insertParty(client, decided, "legal_entity", "ir_company_national_id", org.company_national_id);
  await client.query(`UPDATE organization SET trading_party_id = $1 WHERE organization_id = $1`, [decided.party_id]);
}

async function establishPerson(client: PoolClient, decided: DecidedCase): Promise<void> {
  const { rows } = await client.query<{ national_id_number: string; trading_party_id: string | null }>(
    `SELECT national_id_number, trading_party_id
     FROM iranian_national_identity WHERE user_account_id = $1 FOR UPDATE`,
    [decided.party_id],
  );
  if (!rows[0]) throw notVerifiable();
  if (rows[0].trading_party_id) return;
  await insertParty(client, decided, "natural_person", "ir_person_national_id", rows[0].national_id_number);
  await client.query(`UPDATE iranian_national_identity SET trading_party_id = $1 WHERE user_account_id = $1`, [decided.party_id]);
}

async function insertParty(client: PoolClient, decided: DecidedCase, partyType: string, scheme: string, value: string): Promise<void> {
  const inserted = await client.query(
    `INSERT INTO trading_party (
       trading_party_id, party_type, identifier_scheme, identifier_value, verification_case_id, established_at
     ) VALUES ($1,$2,$3,$4,$5,NOW())
     ON CONFLICT DO NOTHING`,
    [decided.party_id, partyType, scheme, value, decided.verification_case_id],
  );
  if (inserted.rowCount === 0) {
    // Seen by the reviewer only. The applicant's case stays under review and says nothing about it.
    throw new ConflictException({
      code: "TRADING_PARTY_ALREADY_EXISTS",
      message: "Another record already holds this verified identifier; use the representative procedure",
    });
  }
}
