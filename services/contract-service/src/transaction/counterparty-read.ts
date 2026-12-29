import { counterpartyReadEnabled } from "../infra/disclosure-switches";
import { disclosurePort, type Disclosure } from "../infra/disclosure-port";
import { conflict, unavailable } from "../infra/errors";
import { identityPort } from "../infra/identity";

/**
 * What a party of an established allocation reads about the other side (Decision D-291;
 * `Docs/proposals/result-confirmation.md` §6.2).
 *
 * `counterparty` is null: which fields of a person, a company or a foreign party are disclosed is an
 * open owner decision (OD-102), so none is read or returned. No party id leaves this service.
 */
export type CounterpartyView = {
  allocationId: string;
  establishedAt: string;
  /** The side of the reader. */
  side: "organizer" | "participant";
  counterparty: null;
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
  return { allocationId: found.allocationId, establishedAt: found.establishedAt, side, counterparty: null };
}
