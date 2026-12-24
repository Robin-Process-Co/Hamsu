import { ConflictException } from "@nestjs/common";
import type { PoolClient } from "pg";
import { query } from "../db";

/**
 * Identity resolution (Decision D-172): one reviewer proposes, another decides, and an approved
 * decision adds one append-only mapping. INACTIVE: no route calls the writing functions, because
 * the permissions and the procedure are not approved. They move no access, link or record.
 */
export type ResolutionProposal = {
  /** Repeating a key returns the first case and proposal. */
  idempotencyKey: string;
  signal: "identifier_conflict" | "conflicting_evidence" | "unrelated_documents" | "several_accounts" | "similar_details" | "pre_contract_id";
  subjects: [string, string?];
  outcome: { kind: "party_join" | "pre_contract_id"; recordedId: string; canonicalPartyId: string } | { kind: "separate" };
  /** The verification case that holds the evidence; a signal alone is not enough. */
  evidenceCaseId: string;
  reason: string;
  proposedBy: string;
};

const refused = (code: string, message: string) => new ConflictException({ code, message });

export async function proposeResolution(client: PoolClient, input: ResolutionProposal): Promise<string> {
  const target = input.outcome.kind === "separate" ? null : input.outcome;
  const opened = await client.query<{ id: string }>(
    `INSERT INTO identity_resolution_case (idempotency_key, signal, first_subject_id, second_subject_id, opened_by)
     VALUES ($1,$2,$3,$4,$5) ON CONFLICT (idempotency_key) DO NOTHING RETURNING identity_resolution_case_id AS id`,
    [input.idempotencyKey, input.signal, input.subjects[0], input.subjects[1] ?? null, input.proposedBy],
  );
  if (!opened.rows[0]) {
    const same = await client.query<{ id: string }>(
      `SELECT p.identity_resolution_proposal_id AS id
       FROM identity_resolution_case c JOIN identity_resolution_proposal p USING (identity_resolution_case_id)
       WHERE c.idempotency_key = $1 AND p.outcome = $2 AND p.recorded_id IS NOT DISTINCT FROM $3
         AND p.canonical_party_id IS NOT DISTINCT FROM $4 AND p.evidence_case_id = $5 AND p.proposed_by = $6`,
      [input.idempotencyKey, input.outcome.kind, target?.recordedId ?? null, target?.canonicalPartyId ?? null, input.evidenceCaseId, input.proposedBy],
    );
    if (same.rows[0]) return same.rows[0].id;
    throw refused("IDEMPOTENCY_KEY_REUSED", "This key belongs to another proposal");
  }
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO identity_resolution_proposal (
       identity_resolution_case_id, outcome, recorded_id, canonical_party_id, evidence_case_id, reason, proposed_by
     ) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING identity_resolution_proposal_id AS id`,
    [opened.rows[0].id, input.outcome.kind, target?.recordedId ?? null, target?.canonicalPartyId ?? null,
      input.evidenceCaseId, input.reason, input.proposedBy],
  );
  return rows[0].id;
}

/** The decision and its mapping are one transaction; a refused mapping leaves no decision. */
export async function decideResolution(
  client: PoolClient, input: { proposalId: string; approved: boolean; reason: string; decidedBy: string },
): Promise<void> {
  try {
    const inserted = await client.query(
      `INSERT INTO identity_resolution_decision (identity_resolution_proposal_id, proposed_by, approved, reason, decided_by)
       SELECT identity_resolution_proposal_id, proposed_by, $2::boolean, $3::text, $4::text FROM identity_resolution_proposal
       WHERE identity_resolution_proposal_id = $1
       ON CONFLICT (identity_resolution_proposal_id) DO NOTHING`,
      [input.proposalId, input.approved, input.reason, input.decidedBy],
    );
    if (inserted.rowCount === 0) {
      const earlier = await client.query(
        `SELECT 1 FROM identity_resolution_decision WHERE identity_resolution_proposal_id = $1 AND approved = $2 AND decided_by = $3`,
        [input.proposalId, input.approved, input.decidedBy],
      );
      if (earlier.rows[0]) return;
      throw refused("RESOLUTION_NOT_OPEN", "The proposal does not exist or was already decided");
    }
    if (!input.approved) return;
    await client.query(
      `INSERT INTO trading_party_mapping (recorded_id, kind, canonical_party_id, mapping_id)
       SELECT recorded_id, outcome, canonical_party_id, identity_resolution_proposal_id
       FROM identity_resolution_proposal WHERE identity_resolution_proposal_id = $1 AND outcome <> 'separate'`,
      [input.proposalId],
    );
  } catch (err) {
    const e = err as { code?: string; constraint?: string };
    if (e.constraint === "identity_resolution_second_person_check") {
      throw refused("SECOND_PERSON_REQUIRED", "The proposer cannot decide the proposal");
    }
    // 23001: the guard of the table. 23505: the recorded id has a mapping already.
    if (e.code === "23001" || e.code === "23505") throw refused("MAPPING_REFUSED", "This mapping is not possible");
    throw err;
  }
}

/** Trading-party resolution, version 1: exactly one answer for an id that another service recorded. */
export type PartyResolution = {
  contractVersion: 1;
  recordedId: string;
  status: "canonical" | "mapped" | "unmapped";
  /** The party that is canonical now, never an intermediate one; null when unmapped. */
  partyId: string | null;
  reason: "NO_APPROVED_MAPPING" | null;
  /** The approved steps from the recorded id to the party, in order; `mappingId` is the audit reference. */
  steps: Array<{ mappingId: string; kind: "party_join" | "pre_contract_id"; partyId: string; effectiveAt: string }>;
};

export async function resolveRecordedParty(recordedId: string): Promise<PartyResolution> {
  const { rows } = await query<{ mapping_id: string; kind: "party_join" | "pre_contract_id"; party_id: string; effective_at: Date }>(
    `WITH RECURSIVE step AS (
       SELECT m.*, 1 AS n FROM trading_party_mapping m WHERE recorded_id = $1
       UNION ALL
       SELECT m.*, s.n + 1 FROM trading_party_mapping m JOIN step s ON m.recorded_id = s.canonical_party_id
     ) SELECT mapping_id, kind, canonical_party_id AS party_id, effective_at FROM step ORDER BY n`,
    [recordedId],
  );
  const steps = rows.map((r) => ({
    mappingId: r.mapping_id, kind: r.kind, partyId: r.party_id, effectiveAt: r.effective_at.toISOString(),
  }));
  const answer = (status: PartyResolution["status"], partyId: string | null): PartyResolution => ({
    contractVersion: 1, recordedId, status, partyId, reason: status === "unmapped" ? "NO_APPROVED_MAPPING" : null, steps,
  });
  if (steps.length > 0) return answer("mapped", steps[steps.length - 1].partyId);
  // An unknown id answers like an unmapped one, so the read cannot be used to probe ids.
  const party = await query(`SELECT 1 FROM trading_party WHERE trading_party_id = $1`, [recordedId]);
  return party.rows[0] ? answer("canonical", recordedId) : answer("unmapped", null);
}
