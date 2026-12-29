import { getPool, query, type Db } from "../infra/db";
import type { Envelope } from "../infra/outbox";

/**
 * The transaction record of an established allocation (Decisions D-288, D-291; data-models.md §5.3A).
 * Written once per allocation from `allocation.established`. It is this service's copy of the fact
 * for the transaction record and contract tracking; it is never the authority for the disclosure or
 * for a fee debt, and it creates no obligation.
 */
export type AllocationTransaction = {
  allocationId: string; opportunityId: string; organizerPartyId: string; participantPartyId: string; establishedAt: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (value: unknown, field: string): string => {
  if (typeof value !== "string" || !UUID.test(value)) throw new Error(`allocation.established: ${field} is not an id`);
  return value.toLowerCase();
};

type Stored = { allocation_id: string; opportunity_id: string; organizer_party_id: string; participant_party_id: string; established_at: Date; source_event_id: string };

/**
 * Applies `allocation.established`. Safe when the event is delivered again: the first record stays and
 * the repeat changes nothing. An event that states other facts for an allocation already recorded is
 * refused, never written over; it is then dead-lettered by the consumer for a person to look at.
 */
export async function recordEstablished(envelope: Envelope, db: Db = getPool()): Promise<"recorded" | "already_recorded"> {
  const p = envelope.payload ?? {};
  const eventId = uuid(envelope.event_id, "event_id");
  const fact = {
    allocationId: uuid(p.allocation_id, "allocation_id"), opportunityId: uuid(p.opportunity_id, "opportunity_id"),
    organizerPartyId: uuid(p.organizer_party_id, "organizer_party_id"), participantPartyId: uuid(p.participant_party_id, "participant_party_id"),
  };
  const establishedMs = typeof p.established_at === "string" ? Date.parse(p.established_at) : NaN;
  if (Number.isNaN(establishedMs)) throw new Error("allocation.established: established_at is not a time");
  if (fact.organizerPartyId === fact.participantPartyId) throw new Error("allocation.established: the two parties are the same");
  const inserted = await query<{ allocation_id: string }>(
    `INSERT INTO allocation_transaction (allocation_id, opportunity_id, organizer_party_id, participant_party_id, established_at, source_event_id)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT DO NOTHING
     RETURNING allocation_id`,
    [fact.allocationId, fact.opportunityId, fact.organizerPartyId, fact.participantPartyId, new Date(establishedMs).toISOString(), eventId], db);
  if (inserted.length === 1) return "recorded";
  const [kept] = await query<Stored>(
    "SELECT allocation_id, opportunity_id, organizer_party_id, participant_party_id, established_at, source_event_id FROM allocation_transaction WHERE allocation_id = $1",
    [fact.allocationId], db);
  const same = kept && kept.opportunity_id === fact.opportunityId && kept.organizer_party_id === fact.organizerPartyId &&
    kept.participant_party_id === fact.participantPartyId && kept.established_at.getTime() === establishedMs;
  // No row for the allocation means the event id is already the source of another allocation's record.
  if (!same) throw new Error("allocation.established: the event states other facts than the record that exists");
  return "already_recorded";
}

/** The record of one allocation, or null. */
export async function transactionOf(allocationId: string, db: Db = getPool()): Promise<AllocationTransaction | null> {
  if (!UUID.test(allocationId)) return null;
  const [row] = await query<Stored>(
    "SELECT allocation_id, opportunity_id, organizer_party_id, participant_party_id, established_at, source_event_id FROM allocation_transaction WHERE allocation_id = $1",
    [allocationId], db);
  return row
    ? { allocationId: row.allocation_id, opportunityId: row.opportunity_id, organizerPartyId: row.organizer_party_id, participantPartyId: row.participant_party_id, establishedAt: row.established_at.toISOString() }
    : null;
}
