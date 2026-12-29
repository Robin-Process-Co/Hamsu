import { query, type Db } from "../infra/db";

/**
 * The disclosure authorization of one allocation (Decision D-291; contract:
 * `Docs/proposals/result-confirmation.md` §5 and §6.3): the row written when the allocation was
 * established. It names the two parties that may read each other and nothing else.
 */
export type AllocationDisclosure = {
  allocation_id: string;
  organizer_party_id: string;
  participant_party_id: string;
  established_at: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Null for anything but an established allocation: an unknown id, a selected or confirmed
 * allocation that is not established, a released or suspended one. The caller cannot tell them apart.
 */
export async function allocationDisclosure(db: Db, allocationId: string): Promise<AllocationDisclosure | null> {
  if (!UUID.test(allocationId)) return null;
  const rows = await query<{ allocation_id: string; organizer_party_id: string; participant_party_id: string; established_at: Date }>(
    `SELECT a.allocation_id, c.organizer_party_id, a.participant_party_id, a.established_at
       FROM allocation a JOIN competition_opportunity c ON c.opportunity_id = a.opportunity_id
      WHERE a.allocation_id = $1 AND a.status = 'finalized' AND a.established_at IS NOT NULL`,
    [allocationId], db);
  const row = rows[0];
  if (!row) return null;
  return {
    allocation_id: row.allocation_id, organizer_party_id: row.organizer_party_id,
    participant_party_id: row.participant_party_id, established_at: row.established_at.toISOString(),
  };
}
