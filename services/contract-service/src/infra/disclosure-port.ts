import { serviceTokens } from "./service-token";

/**
 * The disclosure authorization of an allocation, asked from competition-service at request time
 * (Decision D-291; `Docs/proposals/result-confirmation.md` §5 and §6.3). competition-service is the
 * authority: the transaction record of this service is a copy and never answers this question.
 */
export type Disclosure = { allocationId: string; organizerPartyId: string; participantPartyId: string; establishedAt: string };

export type DisclosurePort = {
  /** Null when the allocation is not established or not known. Throws when no answer of the contract came. */
  disclosure(allocationId: string): Promise<Disclosure | null>;
};

const SCOPE = "hamsu-allocation-disclosure-read";
const TIMEOUT_MS = 5000; // architecture.md §3.1
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const unreadable = () => new Error("The disclosure of the allocation cannot be read");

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
};

let port: DisclosurePort = httpDisclosurePort;
export const disclosurePort = (): DisclosurePort => port;
/** Replaces the adapter in tests. */
export function setDisclosurePort(next: DisclosurePort): void {
  port = next;
}
