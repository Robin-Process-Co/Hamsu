import { counterpartyReadEnabled } from "../infra/disclosure-switches";
import { disclosurePort, type CounterpartyFields, type Disclosure } from "../infra/disclosure-port";
import { conflict, unavailable } from "../infra/errors";
import { identityPort } from "../infra/identity";

/**
 * What a party of an established allocation reads about the other side (Decision D-291;
 * `Docs/proposals/result-confirmation.md` §6.2).
 *
 * `counterparty` holds the fields of Decision D-324 and the test mark of Decision D-362, and no other: for a person the name, for a company
 * its name and the name of the representative who is active at the time of the read, and that
 * person's verified mobile number. competition-service reads them from identity for every request;
 * this service keeps and logs none of them. No party id leaves this service.
 */
export type CounterpartyView = {
  allocationId: string;
  establishedAt: string;
  /** The side of the reader. */
  side: "organizer" | "participant";
  /** Null: identity shows nothing about the other party at this moment. An answer, not a failure. */
  counterparty: CounterpartyFields | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * One refusal for everything that is not an established allocation of the reader: an unknown id, an
 * allocation that is not established, an allocation of other parties, an account that acts for no
 * party. The reader cannot tell them apart, so the refusal says nothing about other allocations.
 */
const notDisclosed = () => conflict("COUNTERPARTY_NOT_DISCLOSED", "The counterparty of this allocation is not disclosed");

export async function readCounterparty(headers: { cookie?: string }, allocationId: string): Promise<CounterpartyView> {
  if (!counterpartyReadEnabled()) throw unavailable("COUNTERPARTY_READ_NOT_AVAILABLE", "The counterparty cannot be read yet");
  const session = await identityPort().resolveSession(headers);
  const partyId = await identityPort().actingParty(session.userAccountId);
  if (partyId === null || !UUID.test(allocationId)) throw notDisclosed();
  let found: Disclosure | null;
  try {
    found = await disclosurePort().disclosure(allocationId.toLowerCase());
  } catch {
    // No answer is never read as "disclosed" and never as "not disclosed".
    throw unavailable("DISCLOSURE_UNAVAILABLE", "The disclosure of this allocation cannot be verified now");
  }
  if (!found) throw notDisclosed();
  const side = found.organizerPartyId === partyId ? "organizer" : found.participantPartyId === partyId ? "participant" : null;
  if (side === null) throw notDisclosed();
  let counterparty: CounterpartyFields | null;
  try {
    counterparty = await disclosurePort().counterparty(found.allocationId, partyId);
  } catch {
    // The allocation is disclosed to this reader; that the fields cannot be read now is neither "nothing to show" nor a refusal.
    throw unavailable("COUNTERPARTY_DETAILS_UNAVAILABLE", "The details of the counterparty cannot be read now");
  }
  return { allocationId: found.allocationId, establishedAt: found.establishedAt, side, counterparty };
}
