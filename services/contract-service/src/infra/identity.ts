import { unauthorized, unavailable } from "./errors";
import { serviceTokens } from "./service-token";

/**
 * Who asks: the signed-in account and the trading party it acts for right now (Decision D-172).
 * Nothing the caller states (a header, a party id, an organization id) is read as an authority.
 */
export type Acting = { partyId: string | null; syntheticTest: boolean };

export type IdentityPort = {
  /** The account of the opaque Main session, through identity-service. */
  resolveSession(headers: { cookie?: string }): Promise<{ userAccountId: string }>;
  /** The party the account acts for, or null while it acts for none. Never cached. */
  actingParty(userAccountId: string): Promise<string | null>;
  /** The same, with whether identity reports the account as a listed test account now (D-362). Never cached. */
  acting(userAccountId: string): Promise<Acting>;
};

const TIMEOUT_MS = 5000; // architecture.md §3.1
const PARTICIPATION_SCOPE = "hamsu-participation-read";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sessionDown = () => unavailable("IDENTITY_UNAVAILABLE", "Session could not be verified");
const partyDown = () => unavailable("IDENTITY_UNAVAILABLE", "The acting party could not be verified");

async function getJson(url: string, headers: Record<string, string>): Promise<{ status: number; body: unknown }> {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  return { status: res.status, body: await res.json().catch(() => null) };
}

/** A missing, failing or malformed answer is never read as a party. */
export const httpIdentityPort: IdentityPort = {
  async resolveSession(headers) {
    const base = process.env.IDENTITY_BASE_URL;
    if (!base) throw sessionDown();
    if (!headers.cookie) throw unauthorized();
    let result: { status: number; body: unknown };
    try {
      result = await getJson(`${base}/api/v1/auth/session/me`, { cookie: headers.cookie });
    } catch {
      throw sessionDown();
    }
    if (result.status === 401 || result.status === 403) throw unauthorized("Session invalid");
    const id = (result.body as { userAccountId?: unknown } | null)?.userAccountId;
    if (result.status !== 200 || typeof id !== "string" || !id) throw sessionDown();
    return { userAccountId: id };
  },

  async actingParty(userAccountId) {
    return (await this.acting(userAccountId)).partyId;
  },

  async acting(userAccountId) {
    const base = process.env.IDENTITY_INTERNAL_URL;
    if (!base) throw partyDown();
    let result: { status: number; body: unknown };
    try {
      result = await getJson(
        `${base}/internal/identity/participation-context/${encodeURIComponent(userAccountId)}`,
        { authorization: `Bearer ${await serviceTokens.get(PARTICIPATION_SCOPE)}` },
      );
    } catch {
      throw partyDown();
    }
    if (result.status === 401) serviceTokens.forget(PARTICIPATION_SCOPE);
    const body = result.body as { contractVersion?: unknown; partyId?: unknown; syntheticTest?: unknown } | null;
    if (result.status !== 200 || !body || body.contractVersion !== 1) throw partyDown();
    // Only the exact boolean counts; anything else is not a test account.
    const syntheticTest = body.syntheticTest === true;
    if (body.partyId === null) return { partyId: null, syntheticTest };
    if (typeof body.partyId !== "string" || !UUID.test(body.partyId)) throw partyDown();
    return { partyId: body.partyId.toLowerCase(), syntheticTest };
  },
};

let port: IdentityPort = httpIdentityPort;
export const identityPort = (): IdentityPort => port;
/** Replaces the adapter in tests. */
export function setIdentityPort(next: IdentityPort): void {
  port = next;
}
