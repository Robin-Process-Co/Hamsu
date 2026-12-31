import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { IDENTITY_CONFIRMED } from "../kyc/identity-inquiry";

/** SQL condition: the newest case of one kind of this account's company ($1: the account) is rejected. */
export const COMPANY_CASE_REJECTED = `EXISTS (SELECT 1 FROM (
  SELECT DISTINCT ON (case_kind) status FROM verification_case
  WHERE user_account_id = $1 AND case_kind IN ('company_kyb', 'ceo_kyc', 'authority')
  ORDER BY case_kind, created_at DESC) newest WHERE newest.status = 'rejected')`;

type DecidedCase = { verification_case_id: string; case_kind: string; user_account_id: string | null };
export type Activation = { authorityCaseId: string; supersededCaseIds: string[]; previousAccountId: string | null };

/**
 * Makes the applicant the representative of their company with the last of the three approvals
 * (Decision D-290), in the transaction of that decision. Nothing happens while one approval or the
 * person's own identity evidence (D-282), confirmed by the registry (D-344), is missing. Marketplace participation stays closed (D-138).
 *
 * Evidence recorded after the CEO approval was seen by no reviewer. It counts only when it is the one
 * that an operator saw and accepted in the separate check (`acceptedEvidenceAt`, in milliseconds, while
 * the stored time is finer).
 */
export async function activateRepresentative(
  client: PoolClient,
  decided: DecidedCase,
  acceptedEvidenceAt: Date | null = null,
): Promise<Activation | null> {
  if (!["company_kyb", "ceo_kyc", "authority"].includes(decided.case_kind) || !decided.user_account_id) return null;
  const userAccountId = decided.user_account_id;
  // The later of two reviewers sees the approval of the earlier one.
  const organizationId = await holdCompany(client, userAccountId);
  if (!organizationId) return null;

  const { rows } = await client.query<{ authority_id: string; authority_case_id: string }>(
    `SELECT ra.representative_authority_id AS authority_id, a.verification_case_id AS authority_case_id
     FROM organization_operator op
     JOIN user_account u ON u.user_account_id = op.user_account_id AND u.status = 'active'
     JOIN mobile_contact mc ON mc.user_account_id = op.user_account_id AND mc.is_primary
       AND mc.ownership_match_status = 'matched' AND mc.access_verified_at IS NOT NULL
     JOIN LATERAL (SELECT status FROM verification_case
       WHERE case_kind = 'company_kyb' AND party_type = 'legal_entity' AND party_id = op.organization_id
       ORDER BY created_at DESC LIMIT 1) k ON k.status = 'approved'
     JOIN LATERAL (SELECT status, (SELECT max(k.recorded_at) FROM verification_check k
         WHERE k.verification_case_id = verification_case.verification_case_id
           AND k.provider_operation = 'support_final_decision') AS decided_at FROM verification_case
       WHERE case_kind = 'ceo_kyc' AND user_account_id = op.user_account_id AND party_id = op.organization_id
       ORDER BY created_at DESC LIMIT 1) c ON c.status = 'approved'
     JOIN LATERAL (SELECT status, party_id, verification_case_id FROM verification_case
       WHERE case_kind = 'authority' AND user_account_id = op.user_account_id
       ORDER BY created_at DESC LIMIT 1) a ON a.status = 'approved'
     JOIN representative_authority ra ON ra.representative_authority_id = a.party_id
       AND ra.organization_id = op.organization_id AND ra.user_account_id = op.user_account_id
       AND ra.status = 'pending' AND ra.signing_authority_status = 'established'
     WHERE op.user_account_id = $1 AND op.ceo_identity_evidence_at IS NOT NULL AND ${IDENTITY_CONFIRMED}
       AND CASE WHEN $2::timestamptz IS NULL THEN op.ceo_identity_evidence_at <= c.decided_at
         ELSE op.ceo_identity_evidence_at >= $2::timestamptz
           AND op.ceo_identity_evidence_at < $2::timestamptz + INTERVAL '2 milliseconds' END`,
    [userAccountId, acceptedEvidenceAt],
  );
  const ready = rows[0];
  if (!ready) return null;

  // TD-012: one atomic switch. The earlier representative loses the company at once.
  await client.query(
    `UPDATE organization_membership SET status = 'inactive', updated_at = NOW()
     WHERE organization_id = $1 AND user_account_id <> $2 AND status = 'active'`,
    [organizationId, userAccountId],
  );
  const superseded = await client.query<{ case_id: string | null; account_id: string }>(
    `UPDATE representative_authority ra SET status = 'superseded', is_active_v1 = FALSE, updated_at = NOW()
     WHERE ra.organization_id = $1 AND ra.is_active_v1
     RETURNING (SELECT c.verification_case_id FROM verification_case c
       WHERE c.case_kind = 'authority' AND c.party_id = ra.representative_authority_id
       ORDER BY c.created_at DESC LIMIT 1) AS case_id, ra.user_account_id AS account_id`,
    [organizationId],
  );
  await client.query(
    `INSERT INTO organization_membership (membership_id, organization_id, user_account_id, status, created_at, updated_at)
     VALUES ($1,$2,$3,'active',NOW(),NOW())
     ON CONFLICT (organization_id, user_account_id) DO UPDATE SET status = 'active', updated_at = NOW()`,
    [randomUUID(), organizationId, userAccountId],
  );
  await client.query(
    `UPDATE representative_authority SET status = 'active', is_active_v1 = TRUE, updated_at = NOW()
     WHERE representative_authority_id = $1`,
    [ready.authority_id],
  );
  return {
    authorityCaseId: ready.authority_case_id,
    supersededCaseIds: superseded.rows.flatMap((r) => (r.case_id ? [r.case_id] : [])),
    previousAccountId: superseded.rows.find((r) => r.account_id !== userAccountId)?.account_id ?? null,
  };
}

/** One change of the representative at a time per company. */
async function holdCompany(client: PoolClient, userAccountId: string): Promise<string | undefined> {
  const held = await client.query<{ organization_id: string }>(
    `SELECT o.organization_id FROM organization_operator op JOIN organization o USING (organization_id)
     WHERE op.user_account_id = $1 FOR UPDATE OF o`,
    [userAccountId],
  );
  return held.rows[0]?.organization_id;
}

/**
 * Ends an active authority without a successor (TD-012): the company has nobody who may act for it until
 * another representative is approved. Answers false when the authority is not active; the caller then undoes
 * the transaction. An unfinished undertaking acceptance of this person fails its own check afterwards.
 */
export async function endRepresentative(client: PoolClient, authority: { authorityId: string; userAccountId: string }): Promise<boolean> {
  const organizationId = await holdCompany(client, authority.userAccountId);
  // Membership before authority, the order in which an undertaking acceptance holds them.
  await client.query(
    `UPDATE organization_membership SET status = 'inactive', updated_at = NOW()
     WHERE organization_id = $1 AND user_account_id = $2 AND status = 'active'`,
    [organizationId, authority.userAccountId],
  );
  const ended = await client.query(
    `UPDATE representative_authority SET status = 'superseded', is_active_v1 = FALSE, updated_at = NOW()
     WHERE representative_authority_id = $1 AND organization_id = $2 AND user_account_id = $3 AND is_active_v1`,
    [authority.authorityId, organizationId, authority.userAccountId],
  );
  return ended.rowCount === 1;
}

/**
 * Drops the evidence of an approved CEO case so that the person sends a new video. Answers false when there
 * is none, when a case of the company is rejected, or when the newest authority of this person is already
 * active or ended.
 */
export async function dropIdentityEvidence(client: PoolClient, userAccountId: string): Promise<boolean> {
  await holdCompany(client, userAccountId);
  const dropped = await client.query(
    `UPDATE organization_operator op SET ceo_identity_evidence_at = NULL
     WHERE op.user_account_id = $1 AND op.ceo_identity_evidence_at IS NOT NULL
       AND NOT ${COMPANY_CASE_REJECTED}
       AND COALESCE((SELECT ra.status FROM representative_authority ra
         WHERE ra.user_account_id = op.user_account_id AND ra.organization_id = op.organization_id
         ORDER BY ra.created_at DESC LIMIT 1), 'pending') = 'pending'`,
    [userAccountId],
  );
  return dropped.rowCount === 1;
}
