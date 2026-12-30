import { query } from "./admin-db";
import { AUDIT_RANGES, AUDIT_SECTIONS, AUDIT_STATUS_LABELS, type AuditRange, type AuditSection } from "./audit-labels";
import { PartiesValidationError, isUuid } from "./parties-query";

const PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;
const MAX_TEXT = 200;
const CURSOR = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)_([0-9a-f-]{36})$/;

export type AuditSearch = {
  range: AuditRange;
  section: AuditSection | null;
  status: string | null;
  /** An operator (id, or user name in any case) or the record the action was about, in full or a whole part of `a:b`. */
  text: string | null;
  before: { at: string; id: string } | null;
  limit: number;
};

export type AuditRecord = { id: string; at: string; actorId: string; action: string; status: string; target: string | null };

const known = (map: object, value: string) => Object.prototype.hasOwnProperty.call(map, value);

/** Refuses what it does not know: a mistyped filter must not look like "nothing was recorded". */
export function parseAuditSearch(raw: Record<string, unknown>): AuditSearch {
  const read = (name: string): string | null => {
    const value = raw[name];
    if (value === undefined || value === "") return null;
    if (typeof value !== "string") throw new PartiesValidationError(`${name} must be given once`);
    return value;
  };
  const range = read("range") ?? "7";
  if (!known(AUDIT_RANGES, range)) throw new PartiesValidationError("Unknown range");
  const section = read("section");
  if (section && !known(AUDIT_SECTIONS, section)) throw new PartiesValidationError("Unknown section");
  const status = read("status");
  if (status && !known(AUDIT_STATUS_LABELS, status)) throw new PartiesValidationError("Unknown status");
  const text = read("q")?.trim() || null;
  if (text && text.length > MAX_TEXT) throw new PartiesValidationError("Search text is too long");
  const cursor = read("cursor");
  const at = cursor ? CURSOR.exec(cursor) : null;
  if (cursor && (!at || !isUuid(at[2]) || Number.isNaN(Date.parse(at[1])))) throw new PartiesValidationError("Unknown cursor");
  const limit = Number(read("limit") ?? PAGE_SIZE);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) throw new PartiesValidationError("Unknown limit");
  return {
    range: range as AuditRange, section: section as AuditSection | null, status, text,
    before: at ? { at: at[1], id: at[2] } : null, limit,
  };
}

/** Names of the filters in use, for the record of the read. Their values stay out of it. */
export function auditFilterNames(search: AuditSearch): string[] {
  return [`range:${search.range}`, ...(["section", "status", "text", "before"] as const).filter((name) => search[name] !== null)];
}

/**
 * Admin Panel records, newest first. Pages continue from the last record shown, because the log grows
 * while it is read. `detail` and the network address are not part of the answer. A sign-in is shown,
 * and found, under an account or under "unknown"; any other actor text stays out of the answer.
 */
export async function searchAudit(search: AuditSearch): Promise<{ items: AuditRecord[]; nextCursor: string | null }> {
  const { rows } = await query<{ id: string; at: string; actor: string; action: string; status: string; target: string | null }>(
    `SELECT a.panel_audit_id AS id, to_char(a."timestamp" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at,
            shown.actor, a.action, a.status, a.target_resource_id AS target
       FROM admin_panel_audit a
      CROSS JOIN LATERAL (SELECT CASE
          WHEN a.action <> 'admin.login' OR a.admin_actor_id ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
            OR EXISTS (SELECT 1 FROM admin_auth_session s WHERE a.admin_actor_id IN (s.keycloak_user_id, s.username))
          THEN a.admin_actor_id ELSE 'unknown' END AS actor) shown
      WHERE ($1::int IS NULL OR a."timestamp" >= NOW() - make_interval(days => $1::int))
        AND ($2::text[] IS NULL OR EXISTS (SELECT 1 FROM unnest($2::text[]) p WHERE starts_with(a.action, p)))
        AND ($3::text IS NULL OR a.status = $3)
        AND ($4::text IS NULL OR shown.actor = $4 OR a.target_resource_id = $4
             OR starts_with(a.target_resource_id, $4 || ':') OR right(a.target_resource_id, length($4) + 1) = ':' || $4
             OR shown.actor IN (SELECT s.keycloak_user_id FROM admin_auth_session s WHERE lower(s.username) = lower($4)))
        AND ($5::timestamptz IS NULL OR (a."timestamp", a.panel_audit_id) < ($5::timestamptz, $6::uuid))
      ORDER BY a."timestamp" DESC, a.panel_audit_id DESC
      LIMIT $7`,
    [
      search.range === "all" ? null : Number(search.range),
      search.section ? [...AUDIT_SECTIONS[search.section].prefixes] : null,
      search.status, search.text, search.before?.at ?? null, search.before?.id ?? null, search.limit + 1,
    ],
  );
  const items = rows.slice(0, search.limit).map((r) => ({ id: r.id, at: r.at, actorId: r.actor, action: r.action, status: r.status, target: r.target }));
  const last = items[items.length - 1];
  return { items, nextCursor: rows.length > search.limit && last ? `${last.at}_${last.id}` : null };
}
