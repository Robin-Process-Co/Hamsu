import { serviceTokens } from "./service-token";

/**
 * The disclosure authorization of an allocation, asked from competition-service at request time
 * (Decision D-291; `Docs/proposals/result-confirmation.md` §5 and §6.3). competition-service is the
 * authority: the transaction record of this service is a copy and never answers this question.
 */
export type Disclosure = { allocationId: string; organizerPartyId: string; participantPartyId: string; establishedAt: string };

/**
 * What a party of an established allocation reads about the other (Decision D-324): for a person the
 * name, for a company its name and its representative's, and the verified mobile number. Nothing else.
 */
export type CounterpartyFields = {
  partyKind: "person" | "company";
  name: string | null;
  companyName: string | null;
  representativeName: string | null;
  /** E.164 of any country; null when no number is verified. */
  contactMobile: string | null;
  /** The account behind the other party is or was a listed test account (Decision D-362 item 2). A label; it opens nothing. */
  syntheticTest: boolean;
};

export type DisclosurePort = {
  /** Null when the allocation is not established or not known. Throws when no answer of the contract came. */
  disclosure(allocationId: string): Promise<Disclosure | null>;
  /**
   * The fields of the other party, which competition-service reads from identity at that moment.
   * Null when identity shows nothing about that party now. Throws when no answer of the contract
   * came, also for a 404: the caller asks only after `disclosure` answered for this party.
   */
  counterparty(allocationId: string, askingPartyId: string): Promise<CounterpartyFields | null>;
};

const SCOPE = "hamsu-allocation-disclosure-read";
const TIMEOUT_MS = 5000; // architecture.md §3.1
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const unreadable = () => new Error("The disclosure of the allocation cannot be read");
const E164 = /^\+[1-9][0-9]{6,14}$/;
const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

/**
 * Only the fields of the contract are taken; anything else in the answer is left behind. The test mark
 * is never guessed: an answer without it, or with anything but a boolean, is unreadable.
 */
function fields(value: unknown): CounterpartyFields | null {
  if (value === null) return null;
  if (typeof value !== "object" || value === undefined) throw unreadable();
  const { party_kind, name, company_name, representative_name, contact_mobile, synthetic_test } = value as Record<string, unknown>;
  let mobile: string | null;
  if (contact_mobile === null) mobile = null;
  else if (typeof contact_mobile === "string" && E164.test(contact_mobile)) mobile = contact_mobile;
  else throw unreadable();
  if (typeof synthetic_test !== "boolean") throw unreadable();
  if (party_kind === "person" && text(name) && company_name === null && representative_name === null) {
    return { partyKind: "person", name, companyName: null, representativeName: null, contactMobile: mobile, syntheticTest: synthetic_test };
  }
  if (party_kind === "company" && text(company_name) && name === null && (representative_name === null || text(representative_name))) {
    return { partyKind: "company", name: null, companyName: company_name, representativeName: representative_name as string | null, contactMobile: mobile, syntheticTest: synthetic_test };
  }
  throw unreadable();
}

/** Never cached: every read is the state of that moment. */
export const httpDisclosurePort: DisclosurePort = {
  async disclosure(allocationId) {
    const base = process.env.COMPETITION_INTERNAL_URL;
    if (!base) throw unreadable();
    let res: Response;
    try {
      res = await fetch(`${base}/internal/allocations/${encodeURIComponent(allocationId)}/disclosure`, {
        headers: { authorization: `Bearer ${await serviceTokens.get(SCOPE)}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw unreadable();
    }
    if (res.status === 401) serviceTokens.forget(SCOPE);
    if (res.status === 404) return null;
    if (res.status !== 200) throw unreadable();
    const body = ((await res.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const { allocation_id, organizer_party_id, participant_party_id, established_at } = body;
    if (
      typeof allocation_id !== "string" || allocation_id.toLowerCase() !== allocationId.toLowerCase() ||
      typeof organizer_party_id !== "string" || !UUID.test(organizer_party_id) ||
      typeof participant_party_id !== "string" || !UUID.test(participant_party_id) ||
      typeof established_at !== "string" || Number.isNaN(Date.parse(established_at))
    ) {
      throw unreadable();
    }
    return {
      allocationId: allocation_id.toLowerCase(), organizerPartyId: organizer_party_id.toLowerCase(),
      participantPartyId: participant_party_id.toLowerCase(), establishedAt: new Date(established_at).toISOString(),
    };
  },

  async counterparty(allocationId, askingPartyId) {
    const base = process.env.COMPETITION_INTERNAL_URL;
    if (!base || !UUID.test(allocationId) || !UUID.test(askingPartyId)) throw unreadable();
    let res: Response;
    try {
      res = await fetch(`${base}/internal/allocations/${encodeURIComponent(allocationId)}/counterparty?asking_party_id=${encodeURIComponent(askingPartyId)}`, {
        headers: { authorization: `Bearer ${await serviceTokens.get(SCOPE)}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw unreadable();
    }
    if (res.status === 401) serviceTokens.forget(SCOPE);
    if (res.status !== 200) throw unreadable();
    const body = ((await res.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    if (typeof body.allocation_id !== "string" || body.allocation_id.toLowerCase() !== allocationId.toLowerCase() || !("counterparty" in body)) throw unreadable();
    return fields(body.counterparty);
  },
};

let port: DisclosurePort = httpDisclosurePort;
export const disclosurePort = (): DisclosurePort => port;
/** Replaces the adapter in tests. */
export function setDisclosurePort(next: DisclosurePort): void {
  port = next;
}
