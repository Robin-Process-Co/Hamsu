import { query, type Db } from "../infra/db";
import { partyDisclosurePort, type PartyDisclosure } from "../infra/party-disclosure-port";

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
  return (await established(db, allocationId))?.disclosure ?? null;
}

async function established(db: Db, allocationId: string): Promise<{ disclosure: AllocationDisclosure; opportunityId: string } | null> {
  const rows = await query<{ allocation_id: string; opportunity_id: string; organizer_party_id: string; participant_party_id: string; established_at: Date }>(
    `SELECT a.allocation_id, a.opportunity_id, c.organizer_party_id, a.participant_party_id, a.established_at
       FROM allocation a JOIN competition_opportunity c ON c.opportunity_id = a.opportunity_id
      WHERE a.allocation_id = $1 AND a.status = 'finalized' AND a.established_at IS NOT NULL`,
    [allocationId], db);
  const row = rows[0];
  if (!row) return null;
  return {
    opportunityId: row.opportunity_id,
    disclosure: {
      allocation_id: row.allocation_id, organizer_party_id: row.organizer_party_id,
      participant_party_id: row.participant_party_id, established_at: row.established_at.toISOString(),
    },
  };
}

/**
 * What one party of an established allocation reads about the other (Decision D-324). The id of the
 * counterparty is not part of it.
 */
export type AllocationCounterparty = {
  allocation_id: string;
  established_at: string;
  /** The side of the asking party. */
  side: "organizer" | "participant";
  /** Null: identity shows nothing about that party at this moment. */
  counterparty: { party_kind: "person" | "company"; name: string | null; company_name: string | null; representative_name: string | null; contact_mobile: string | null; synthetic_test: boolean } | null;
};

/**
 * Null unless the allocation is established and the asking party is one of its two parties; the
 * caller cannot tell the cases apart, and identity is not asked for them. Otherwise identity is read
 * at this moment for the other party; the answer is passed on and kept nowhere. Throws when identity
 * gives no answer of its contract, which is neither "shown" nor "nothing to show".
 */
export async function allocationCounterparty(db: Db, allocationId: string, askingPartyId: string): Promise<AllocationCounterparty | null> {
  if (!UUID.test(allocationId) || !UUID.test(askingPartyId)) return null;
  const found = await established(db, allocationId);
  if (!found) return null;
  const { organizer_party_id: organizer, participant_party_id: participant } = found.disclosure;
  const asking = askingPartyId.toLowerCase();
  if (organizer === participant) return null;
  const side = asking === organizer ? "organizer" : asking === participant ? "participant" : null;
  if (side === null) return null;
  const shown: PartyDisclosure | null = await partyDisclosurePort().disclosure(side === "organizer" ? participant : organizer, {
    opportunityId: found.opportunityId, allocationId: found.disclosure.allocation_id, askingPartyId: asking,
  });
  return {
    allocation_id: found.disclosure.allocation_id, established_at: found.disclosure.established_at, side,
    counterparty: shown && {
      party_kind: shown.partyKind, name: shown.name, company_name: shown.companyName,
      representative_name: shown.representativeName, contact_mobile: shown.contactMobile, synthetic_test: shown.syntheticTest,
    },
  };
}
