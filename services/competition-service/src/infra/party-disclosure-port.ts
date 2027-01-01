import { forgetServiceToken, serviceToken } from "./service-token";

/**
 * Name and verified contact of a trading party for the other side of an established allocation
 * (Decision D-324; identity-service, `Docs/proposals/trading-party-identity.md` §4.8).
 *
 * This service decides before the call that the two parties may read each other; identity records
 * every answer it gives. The answer is carried to the reader and nowhere else: it is not stored, not
 * cached and not logged, and it is read again each time.
 */
export type PartyDisclosure = {
  partyKind: "person" | "company";
  /** Of a person; null for a company. */
  name: string | null;
  /** Null for a person. */
  companyName: string | null;
  /** The representative at the time of the read; null for a person and for a company without one now. */
  representativeName: string | null;
  /** E.164 of any country; null when no number is verified. */
  contactMobile: string | null;
  /**
   * The account behind the party is or was a listed test account (Decision D-362 item 2: shown as a
   * test everywhere). A label for the reader; it opens nothing.
   */
  syntheticTest: boolean;
};

export type PartyDisclosureReason = { opportunityId: string; allocationId: string; askingPartyId: string };

export type PartyDisclosurePort = {
  /**
   * Null when identity answers that nothing is shown about this party now (not found, or its holder
   * is unclear). Throws when identity cannot be read or answers anything but the contract.
   */
  disclosure(partyId: string, reason: PartyDisclosureReason): Promise<PartyDisclosure | null>;
};

const SCOPE = "hamsu-party-standing-read"; // the audience of §4.5, as §4.8 states
const TIMEOUT_MS = 5000; // architecture.md §3.1
const E164 = /^\+[1-9][0-9]{6,14}$/;
const unreadable = () => new Error("The disclosure of the party cannot be read");
const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

/** Only an answer of the contract is read: a field of the wrong kind makes the whole answer unreadable. */
function read(body: Record<string, unknown>, partyId: string): PartyDisclosure {
  const { party_id, party_kind, name, company_name, representative_name, contact_mobile, synthetic_test } = body;
  if (typeof party_id !== "string" || party_id.toLowerCase() !== partyId.toLowerCase()) throw unreadable();
  let mobile: string | null;
  if (contact_mobile === null) mobile = null;
  else if (typeof contact_mobile === "string" && E164.test(contact_mobile)) mobile = contact_mobile;
  else throw unreadable();
  // Never guessed: an answer without the mark, or with anything but a boolean, is not shown at all.
  if (typeof synthetic_test !== "boolean") throw unreadable();
  if (party_kind === "person" && text(name) && company_name === null && representative_name === null) {
    return { partyKind: "person", name, companyName: null, representativeName: null, contactMobile: mobile, syntheticTest: synthetic_test };
  }
  if (party_kind === "company" && text(company_name) && name === null && (representative_name === null || text(representative_name))) {
    return { partyKind: "company", name: null, companyName: company_name, representativeName: representative_name as string | null, contactMobile: mobile, syntheticTest: synthetic_test };
  }
  throw unreadable();
}

export const httpPartyDisclosurePort: PartyDisclosurePort = {
  async disclosure(partyId, reason) {
    const base = process.env.IDENTITY_INTERNAL_URL;
    if (!base) throw unreadable();
    const asked = new URLSearchParams({ opportunity_id: reason.opportunityId, allocation_id: reason.allocationId, asking_party_id: reason.askingPartyId });
    let res: Response;
    try {
      res = await fetch(`${base}/internal/identity/party-disclosure/${encodeURIComponent(partyId)}?${asked}`, {
        headers: { authorization: `Bearer ${await serviceToken(SCOPE)}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw unreadable();
    }
    if (res.status === 401) forgetServiceToken(SCOPE);
    if (res.status === 404 || res.status === 409) return null;
    if (res.status !== 200) throw unreadable();
    let body: Record<string, unknown>;
    try {
      body = ((await res.json()) ?? {}) as Record<string, unknown>;
    } catch {
      throw unreadable();
    }
    return read(body, partyId);
  },
};

let port: PartyDisclosurePort = httpPartyDisclosurePort;

export function partyDisclosurePort(): PartyDisclosurePort {
  return port;
}

/** Replaces the adapter in tests. */
export function setPartyDisclosurePort(next: PartyDisclosurePort): void {
  port = next;
}
