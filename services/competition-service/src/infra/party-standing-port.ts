import { forgetServiceToken, serviceToken } from "./service-token";

/**
 * Whether a trading party itself is in order right now (identity-service,
 * `Docs/proposals/trading-party-identity.md` §4.5; owner amendment of 2026-12-30 to Decision D-291).
 *
 * The establishment of a confirmed allocation asks about the party, not about the account that
 * confirmed: a confirmation stands when the company's representative is replaced afterwards.
 * `held` carries identity's reason names only, never a person's data.
 */
export type PartyStanding = { standing: "clear" } | { standing: "held"; reasons: string[] };

export type PartyStandingPort = {
  /** Throws when identity cannot be read or answers anything but the contract; the caller then waits. */
  standing(partyId: string): Promise<PartyStanding>;
};

const SCOPE = "hamsu-party-standing-read";
const TIMEOUT_MS = 5000; // architecture.md §3.1
const REASON = /^[A-Z_]{3,64}$/;
const unreadable = () => new Error("The standing of the party cannot be read");

/** Never cached: every establishment reads the standing of that moment. */
export const httpPartyStandingPort: PartyStandingPort = {
  async standing(partyId) {
    const base = process.env.IDENTITY_INTERNAL_URL;
    if (!base) throw unreadable();
    let res: Response;
    try {
      res = await fetch(`${base}/internal/identity/party-standing/${encodeURIComponent(partyId)}`, {
        headers: { authorization: `Bearer ${await serviceToken(SCOPE)}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw unreadable();
    }
    if (res.status === 401) forgetServiceToken(SCOPE);
    if (res.status !== 200) throw unreadable();
    let body: Record<string, unknown>;
    try {
      body = ((await res.json()) ?? {}) as Record<string, unknown>;
    } catch {
      throw unreadable();
    }
    const reasons = body.reasons;
    if (body.contractVersion !== 1 || typeof body.partyId !== "string" || body.partyId.toLowerCase() !== partyId.toLowerCase() || !Array.isArray(reasons)) {
      throw unreadable();
    }
    // "clear" with a reason, or "held" without one, is not an answer of the contract.
    if (body.standing === "clear" && reasons.length === 0) return { standing: "clear" };
    if (body.standing === "held" && reasons.length > 0 && reasons.every((r) => typeof r === "string" && REASON.test(r))) {
      return { standing: "held", reasons: reasons as string[] };
    }
    throw unreadable();
  },
};

let port: PartyStandingPort = httpPartyStandingPort;

export function partyStandingPort(): PartyStandingPort {
  return port;
}

/** Replaces the adapter in tests. */
export function setPartyStandingPort(next: PartyStandingPort): void {
  port = next;
}
