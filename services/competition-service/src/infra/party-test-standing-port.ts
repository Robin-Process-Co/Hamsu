import { forbidden, unavailable } from "./errors";
import { forgetServiceToken, serviceToken } from "./service-token";
import { SYNTHETIC_ACCOUNT_REQUIRED, syntheticOnly } from "./synthetic-only";

/**
 * Whether the person behind a trading party is a listed test account now (identity-service,
 * `Docs/proposals/trading-party-identity.md` §4.10; Decision D-362). For a command that names a party and
 * not a session. Identity answers false for a company, a joined party and an unknown one.
 */
export type PartyTestStandingPort = {
  /** Throws when identity cannot be read or answers anything but the contract. */
  isTestParty(partyId: string): Promise<boolean>;
};

const SCOPE = "hamsu-participation-read";
const TIMEOUT_MS = 5000; // architecture.md §3.1
const unreadable = () => new Error("The test standing of the party cannot be read");

/** Never cached: every command reads the standing of that moment. */
export const httpPartyTestStandingPort: PartyTestStandingPort = {
  async isTestParty(partyId) {
    const base = process.env.IDENTITY_INTERNAL_URL;
    if (!base) throw unreadable();
    let res: Response;
    try {
      res = await fetch(`${base}/internal/identity/party-test-standing/${encodeURIComponent(partyId)}`, {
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
    // An answer for another party, or without the exact boolean, is not an answer of the contract.
    if (body.contractVersion !== 1 || typeof body.partyId !== "string" || body.partyId.toLowerCase() !== partyId.toLowerCase() || typeof body.syntheticTest !== "boolean") {
      throw unreadable();
    }
    return body.syntheticTest;
  },
};

let port: PartyTestStandingPort = httpPartyTestStandingPort;
/** Replaces the adapter in tests; `null` returns to the HTTP adapter. */
export function setPartyTestStandingPort(next: PartyTestStandingPort | null): void {
  port = next ?? httpPartyTestStandingPort;
}

/**
 * The gate of a command that names a party. Where only test accounts may act (D-362) the command goes on
 * only when identity says `true` for that party at this moment; an unreadable answer stops it as well.
 * Elsewhere it asks nothing.
 */
export async function requireTestParty(partyId: string): Promise<void> {
  if (!syntheticOnly()) return;
  let listed: boolean;
  try {
    listed = await port.isTestParty(partyId);
  } catch {
    throw unavailable("SYNTHETIC_STANDING_UNAVAILABLE", "Whether this party is a listed test account cannot be read now");
  }
  if (listed !== true) throw forbidden(SYNTHETIC_ACCOUNT_REQUIRED, "Only listed test accounts can act here");
}

/** The same for a command that touches several parties: every one of them, each asked once. */
export async function requireTestParties(partyIds: readonly string[]): Promise<void> {
  for (const partyId of new Set(partyIds)) await requireTestParty(partyId);
}

/**
 * Which of these parties identity reports as listed test accounts now, with what could not be read
 * kept apart: `listed` holds the listed ones, `unread` those whose answer could not be read. A party in
 * neither was read as not listed. Never throws: for a decision that must go on without the party when
 * nothing is known, and for a statement that must not call "not read" a "no"; never for a refusal shown
 * to a caller. The parties are asked in groups at the same time, so an identity that does not answer
 * costs one wait for a group and not one for every party.
 */
/** How many parties identity is asked about at the same time. A set can hold every winner of a competition. */
export const IDENTITY_READS_AT_ONCE = 8;

/** Runs `read` for every item, at most `IDENTITY_READS_AT_ONCE` at the same time, group after group. */
export async function inGroups<T>(items: readonly T[], read: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += IDENTITY_READS_AT_ONCE) await Promise.all(items.slice(i, i + IDENTITY_READS_AT_ONCE).map(read));
}

export type TestListing = { listed: Set<string>; unread: Set<string> };

/**
 * The test mark of an event about one allocation (D-362), from a listing read before the transaction.
 * `null` as listing: the environment's own gates decide, nobody is asked, the mark is false. `undefined`:
 * the rule applies or not, and nobody was asked on this path: null, "not known", where only test accounts
 * may act, false elsewhere. With a listing: true when every party was read as a listed test account,
 * false when one was read as not listed, null when neither can be said because an answer could not be
 * read or a party was not among those asked. null is never a "no": nobody checked.
 */
export function testMarkOf(listing: TestListing | null | undefined, parties: readonly string[], asked?: ReadonlySet<string>): boolean | null {
  if (listing === null) return false;
  if (listing === undefined) return syntheticOnly() ? null : false;
  const unknown = (partyId: string) => listing.unread.has(partyId) || (asked !== undefined && !asked.has(partyId));
  if (parties.some((partyId) => !listing.listed.has(partyId) && !unknown(partyId))) return false;
  return parties.every((partyId) => listing.listed.has(partyId)) ? true : null;
}

/** The longest a reading that only marks an event may take as a whole, far below the lease of a job. */
export const TEST_MARK_READ_LIMIT_MS = 15_000;

/**
 * `testStandingOf` for a mark alone, with one limit on the whole reading: a job or a confirmation never
 * waits longer for it, however many parties are asked. When the limit passes every party counts as not
 * read, so the mark is "not known"; the answers that arrive later are dropped.
 */
export async function testStandingForMark(partyIds: readonly string[], limitMs: number = TEST_MARK_READ_LIMIT_MS): Promise<TestListing> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<TestListing>((resolve) => {
    timer = setTimeout(() => resolve({ listed: new Set(), unread: new Set(partyIds) }), limitMs);
  });
  try {
    return await Promise.race([testStandingOf(partyIds), late]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function testStandingOf(partyIds: readonly string[]): Promise<TestListing> {
  const listed = new Set<string>();
  const unread = new Set<string>();
  await inGroups([...new Set(partyIds)], async (partyId) => {
    try {
      if ((await port.isTestParty(partyId)) === true) listed.add(partyId);
    } catch {
      unread.add(partyId);
    }
  });
  return { listed, unread };
}
