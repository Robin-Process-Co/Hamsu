import {
  PartyRestrictionInvalid, readPartyRestriction, utcTime, type PartyRestriction, type PartyRestrictionSnapshot,
} from "../competition/party-restriction";
import { forgetServiceToken, serviceToken } from "./service-token";

const SCOPE = "hamsu-party-restriction-read";
/** Far above what one snapshot needs; a publisher whose pages never end is an error. */
const MAX_PAGES = 10_000;
const TIMEOUT_MS = 5000; // architecture.md §3.1
const failed = (code: string) => Object.assign(new Error(code), { partyRestrictionCode: code });

/**
 * Every page of identity's snapshot (`GET /internal/identity/party-restrictions/snapshot`), or an
 * error: a part of it is never used. Each page must carry the same `snapshot_at`, each party once,
 * and only an explicit null ends the pages.
 */
export async function fetchPartyRestrictionSnapshot(): Promise<PartyRestrictionSnapshot> {
  const base = process.env.IDENTITY_INTERNAL_URL?.replace(/\/$/, "");
  if (!base) throw failed("PARTY_RESTRICTION_SOURCE_UNCONFIGURED");
  const parties = new Map<string, PartyRestriction>();
  let snapshotAt: string | null = null;
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const token = await serviceToken(SCOPE).catch(() => {
      throw failed("PARTY_RESTRICTION_TOKEN_UNAVAILABLE");
    });
    const url: string = `${base}/internal/identity/party-restrictions/snapshot${cursor === null ? "" : `?cursor=${encodeURIComponent(cursor)}`}`;
    const res = await fetch(url, {
      headers: { authorization: `Bearer ${token}`, accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch(() => {
      throw failed("PARTY_RESTRICTION_SOURCE_UNAVAILABLE");
    });
    if (res.status === 401) forgetServiceToken(SCOPE);
    if (!res.ok) throw failed("PARTY_RESTRICTION_SOURCE_REFUSED");
    const body = (await res.json().catch(() => null)) as { snapshot_at?: unknown; parties?: unknown; next_cursor?: unknown } | null;
    if (!body) throw new PartyRestrictionInvalid("body");
    const at = utcTime(body.snapshot_at, "snapshot_at");
    if (snapshotAt !== null && at !== snapshotAt) throw new PartyRestrictionInvalid("snapshot_at");
    snapshotAt = at;
    const rows: unknown = body.parties;
    if (!Array.isArray(rows)) throw new PartyRestrictionInvalid("parties");
    for (const row of rows) {
      const party = readPartyRestriction(row);
      if (parties.has(party.party_id)) throw new PartyRestrictionInvalid("party_id");
      parties.set(party.party_id, party);
    }
    const next: unknown = body.next_cursor;
    if (next === null) return { snapshotAt, parties: [...parties.values()] };
    if (typeof next !== "string" || next === "" || next === cursor) throw new PartyRestrictionInvalid("next_cursor");
    cursor = next;
  }
  throw new PartyRestrictionInvalid("next_cursor");
}
