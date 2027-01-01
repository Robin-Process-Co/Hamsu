import { randomUUID } from "crypto";
import type { NextApiRequest, NextApiResponse } from "next";
import { Pool, type PoolClient } from "pg";
import { writeAdminAudit } from "./admin-audit";
import { logoutSession, type AdminSession } from "./admin-auth-service";
import { adminDbUrl, ensureAdminSchema, query, withAdminTransaction } from "./admin-db";
import { requireExplicitPermission } from "./admin-permission-gate";
import { sessionIsSuperAdminSingleton } from "./admin-rbac";
import {
  actionDenial, actionPermission, approvalIsValid, approvalKind, CONFIG_PERMISSION_KEYS, CONFIG_PUBLISH, OPEN_DRAFT_STATUSES,
  sameConfigValue, statusAfter, type ConfigPermission, type DraftAction, type DraftStatus,
} from "./config-admin-policy";
import { CommandOutcomeUnknown, OUTCOME_UNKNOWN_BODY } from "./command-delivery";
import { ConfigCommandUnavailable, dispatchConfigCommand } from "./config-command-client";
import { forgetOperatorTokens, OperatorTokenRefused } from "./operator-token";
import { adminMutationOriginAllowed, clientIp, requireSession } from "./http";
import { rejectMainTokenOnAdmin } from "./token-guard";

/** `superAdmin`: the recorded single Super Admin, read from the database for this request. */
export type ConfigAccess = { session: AdminSession; permission: ConfigPermission; superAdmin: boolean };
export type ConfigOutcome = { status: number; body: Record<string, unknown> };

const fail = (status: number, code: string, message: string, extra: Record<string, unknown> = {}): ConfigOutcome => ({ status, body: { code, message, ...extra } });

export async function configAudit(
  req: NextApiRequest,
  actorId: string,
  action: string,
  status: "success" | "failure" | "denied",
  target: string | null,
  detail: Record<string, unknown>,
): Promise<void> {
  try {
    await writeAdminAudit({ adminActorId: actorId, action: `admin.config.${action}`, status, targetResourceId: target ?? "config", ipAddress: clientIp(req), detail });
  } catch {
    // A failed audit write never turns a denial into an approval.
  }
}

export function bearerClaims(req: NextApiRequest): { iss?: string; azp?: string } | null {
  const auth = req.headers.authorization;
  if (!auth || !/^Bearer\s+/i.test(auth)) return null;
  try {
    return JSON.parse(Buffer.from(auth.replace(/^Bearer\s+/i, "").trim().split(".")[1] || "", "base64url").toString("utf8") || "{}");
  } catch {
    return null;
  }
}

/**
 * Server-side gate of one configuration route: active Admin session, no Main token,
 * same-origin for writes, and the one `config:*` key the route needs, granted to this
 * operator now. No key implies another and only the Super Admin holds them without a grant (D-154, D-189).
 */
export async function requireConfigAccess(
  req: NextApiRequest,
  res: NextApiResponse,
  permission: ConfigPermission,
  method: "GET" | "POST",
  action: string,
): Promise<ConfigAccess | null> {
  if (req.method !== method) {
    res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
    return null;
  }
  const deny = async (actor: string, status: number, code: string, message: string, reason: string) => {
    await configAudit(req, actor, `${action}.denied`, "denied", null, { reason });
    res.status(status).json({ code, message });
    return null;
  };
  const claims = bearerClaims(req);
  if (claims && rejectMainTokenOnAdmin(claims)) return deny("unauthenticated", 403, "FORBIDDEN", "Main-plane tokens are rejected", "main_session");
  const session = await requireSession(req);
  if (!session) return deny("unauthenticated", 401, "UNAUTHORIZED", "Admin session required", "unauthenticated");
  if (session.state !== "active") return deny(session.keycloakUserId, 403, "SETUP_INCOMPLETE", "Complete Admin setup first", "setup_incomplete");
  if (method === "POST" && !adminMutationOriginAllowed(req)) {
    return deny(session.keycloakUserId, 403, "FORBIDDEN", "Cross-origin request rejected", "origin_rejected");
  }
  const gate = await requireExplicitPermission(session, permission);
  if (!gate.ok) {
    if (gate.status === 403) return deny(session.keycloakUserId, 403, gate.code, gate.message, `missing_${permission}`);
    res.status(gate.status).json({ code: gate.code, message: gate.message });
    return null;
  }
  // Read after the gate, which answers 503 while the database cannot be read. A failure here makes nobody the Super Admin.
  const superAdmin = await sessionIsSuperAdminSingleton(session).catch(() => false);
  return { session, permission, superAdmin };
}

/** The `config:*` keys this operator holds now; used by the screens to explain, never to decide. */
export async function heldConfigPermissions(session: AdminSession): Promise<ConfigPermission[]> {
  const held: ConfigPermission[] = [];
  for (const key of CONFIG_PERMISSION_KEYS) if ((await requireExplicitPermission(session, key)).ok) held.push(key);
  return held;
}

async function service(access: ConfigAccess, method: "GET" | "POST", path: string, body?: unknown, requestId?: string): Promise<ConfigOutcome> {
  try {
    // Publication is the sensitive command of this API: its operator token is new and used once (Decision D-161).
    return await dispatchConfigCommand({ method, path, body, requestId, session: access.session, sensitive: path === "/publications", changes: method === "POST" && path !== "/validate", permission: access.permission, superAdmin: access.superAdmin });
  } catch (err) {
    if (err instanceof OperatorTokenRefused) {
      // The identity provider no longer lets this operator act (suspended, signed out elsewhere, session revoked).
      forgetOperatorTokens(access.session.sessionId);
      await logoutSession(access.session);
      return fail(401, "OPERATOR_TOKEN_INVALID", "The operator session is no longer valid. Nothing was changed.");
    }
    // Sent, and no answer proves what happened: never reported as "nothing was changed".
    if (err instanceof CommandOutcomeUnknown) return fail(504, OUTCOME_UNKNOWN_BODY.code, OUTCOME_UNKNOWN_BODY.message);
    return fail(503, err instanceof ConfigCommandUnavailable ? err.code : "CONFIG_COMMAND_UNAVAILABLE", "The configuration service is unavailable. Nothing was changed.");
  }
}

/** Relays one read from config-service. */
export const readFromService = (access: ConfigAccess, path: string): Promise<ConfigOutcome> => service(access, "GET", path);

type DraftRow = {
  draft_id: string;
  setting_key: string;
  draft_payload: { value: unknown; note: string | null };
  status: DraftStatus;
  created_by_admin_actor_id: string;
  created_at: Date;
  updated_at: Date;
  published_config_version_id: string | null;
  revision: number;
  author_ids: string[];
  base_version_no: string;
  publication_id: string | null;
};
type ApprovalRow = { draft_id: string; approver_admin_actor_id: string; decision: "approved" | "rejected"; justification: string | null; decided_at: Date; draft_revision: number };

export type DraftView = {
  draftId: string;
  settingKey: string;
  value: unknown;
  note: string | null;
  status: DraftStatus;
  revision: number;
  createdBy: string;
  authorIds: string[];
  createdAt: string;
  updatedAt: string;
  baseVersionNo: number;
  publishedConfigVersionId: string | null;
  /** The latest decision, with the revision it was given on. */
  decision: { approverId: string; decision: "approved" | "rejected"; justification: string | null; decidedAt: string; draftRevision: number } | null;
  /** True only for an approved draft whose approval was given on its current revision by a non-author, or by the Super Admin who looks. */
  approvalValid: boolean;
};

const DRAFT_COLUMNS =
  "draft_id, setting_key, draft_payload, status, created_by_admin_actor_id, created_at, updated_at, published_config_version_id, revision, author_ids, base_version_no, publication_id";

async function latestApprovals(ids: string[], db?: PoolClient): Promise<Map<string, ApprovalRow>> {
  if (!ids.length) return new Map();
  const sql = `SELECT DISTINCT ON (draft_id) draft_id, approver_admin_actor_id, decision, justification, decided_at, draft_revision
                 FROM admin_config_approval WHERE draft_id = ANY($1::uuid[]) ORDER BY draft_id, decided_at DESC`;
  const rows = db ? (await db.query<ApprovalRow>(sql, [ids])).rows : (await query<ApprovalRow>(sql, [ids])).rows;
  return new Map(rows.map((r) => [r.draft_id, r]));
}

function view(row: DraftRow, approval: ApprovalRow | undefined, access: ConfigAccess): DraftView {
  const decision = approval
    ? { approverId: approval.approver_admin_actor_id, decision: approval.decision, justification: approval.justification, decidedAt: approval.decided_at.toISOString(), draftRevision: approval.draft_revision }
    : null;
  return {
    draftId: row.draft_id,
    settingKey: row.setting_key,
    value: row.draft_payload.value,
    note: row.draft_payload.note ?? null,
    status: row.status,
    revision: row.revision,
    createdBy: row.created_by_admin_actor_id,
    authorIds: row.author_ids,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    baseVersionNo: Number(row.base_version_no),
    publishedConfigVersionId: row.published_config_version_id,
    decision,
    approvalValid: approvalIsValid({ status: row.status, revision: row.revision, authorIds: row.author_ids }, decision, readerOf(access)),
  };
}

const readerOf = (access: ConfigAccess) => ({ actorId: access.session.keycloakUserId, superAdmin: access.superAdmin });

export async function listDrafts(scope: "open" | "closed", access: ConfigAccess): Promise<DraftView[]> {
  const rows = (await query<DraftRow>(
    `SELECT ${DRAFT_COLUMNS} FROM admin_config_draft
      WHERE (status = ANY($1::text[])) = $2 ORDER BY updated_at DESC LIMIT 200`,
    [OPEN_DRAFT_STATUSES, scope === "open"],
  )).rows;
  const approvals = await latestApprovals(rows.map((r) => r.draft_id));
  return rows.map((r) => view(r, approvals.get(r.draft_id), access));
}

/** Display names of operators, from their own Admin sessions. An unknown id stays an id. */
export async function actorNames(ids: Iterable<string>): Promise<Record<string, string>> {
  const list = [...new Set(ids)].filter(Boolean);
  if (!list.length) return {};
  const rows = (await query<{ keycloak_user_id: string; username: string }>(
    `SELECT DISTINCT ON (keycloak_user_id) keycloak_user_id, username FROM admin_auth_session
      WHERE keycloak_user_id = ANY($1::text[]) AND username IS NOT NULL ORDER BY keycloak_user_id, created_at DESC`,
    [list],
  )).rows;
  return Object.fromEntries(rows.map((r) => [r.keycloak_user_id, r.username]));
}

type Runner = { query: (sql: string, params: unknown[]) => Promise<unknown> };

/**
 * Appends one action to the draft's history (Decision D-160): who did what, on which
 * revision, with the value before and after. It is written by the same statement runner as
 * the action, so an action without its history entry cannot be committed.
 */
async function recordDraftEvent(
  db: Runner,
  e: { draftId: string; revision: number; action: string; actor: string; value?: unknown; previous?: unknown; note?: string | null },
): Promise<void> {
  await db.query(
    `INSERT INTO admin_config_draft_event (event_id, draft_id, draft_revision, action, admin_actor_id, value, previous_value, note)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8)`,
    [randomUUID(), e.draftId, e.revision, e.action, e.actor,
      e.value === undefined ? null : JSON.stringify(e.value), e.previous === undefined ? null : JSON.stringify(e.previous), e.note ?? null],
  );
}

export type DraftEvent = { action: string; actorId: string; at: string; revision: number; value?: unknown; previous?: unknown; note?: string };

async function draftEvents(db: PoolClient, draftIds: string[]): Promise<Map<string, DraftEvent[]>> {
  const sql = `SELECT draft_id, draft_revision, action, admin_actor_id, occurred_at, value, previous_value, note
                 FROM admin_config_draft_event WHERE draft_id = ANY($1::uuid[]) ORDER BY occurred_at, draft_revision`;
  type Row = { draft_id: string; draft_revision: number; action: string; admin_actor_id: string; occurred_at: Date; value: unknown; previous_value: unknown; note: string | null };
  const rows = (await db.query<Row>(sql, [draftIds])).rows;
  const out = new Map<string, DraftEvent[]>();
  for (const r of rows) {
    const event: DraftEvent = { action: r.action, actorId: r.admin_actor_id, at: r.occurred_at.toISOString(), revision: r.draft_revision };
    if (r.value !== null) event.value = r.value;
    if (r.previous_value !== null) event.previous = r.previous_value;
    if (r.note) event.note = r.note;
    out.set(r.draft_id, [...(out.get(r.draft_id) ?? []), event]);
  }
  return out;
}

type Checked = { ok: true; value: unknown; published: unknown; currentVersionNo: number; missing: unknown[] } | { ok: false; outcome: ConfigOutcome };

/** Typed validation by config-service, which also reports the published value: a draft must change it. */
async function checkValue(access: ConfigAccess, settingKey: string, value: unknown): Promise<Checked> {
  const validated = await service(access, "POST", "/validate", { changes: [{ settingKey, value }] });
  if (validated.status !== 200) return { ok: false, outcome: validated };
  const result = (validated.body.results as Array<{ ok: boolean; code?: string; message?: string; value?: unknown; published?: unknown }> | undefined)?.[0];
  if (!result) return { ok: false, outcome: fail(502, "CONFIG_SERVICE_ANSWER_INVALID", "The configuration service returned an unreadable answer") };
  if (!result.ok) return { ok: false, outcome: fail(422, result.code ?? "CONFIG_VALUE_INVALID", result.message ?? "The value is not valid") };
  if (result.published !== null && result.published !== undefined && sameConfigValue(result.published, result.value)) {
    return { ok: false, outcome: fail(422, "NO_CHANGE", "The value is the same as the published value") };
  }
  return { ok: true, value: result.value, published: result.published ?? undefined, currentVersionNo: Number(validated.body.currentVersionNo) || 0, missing: (validated.body.missingDependencies as unknown[]) ?? [] };
}

export async function createDraft(req: NextApiRequest, access: ConfigAccess, input: { settingKey: string; value: unknown; note: string | null }): Promise<ConfigOutcome> {
  const actor = access.session.keycloakUserId;
  const checked = await checkValue(access, input.settingKey, input.value);
  if (!checked.ok) return checked.outcome;
  const draftId = randomUUID();
  const value = checked.value;
  try {
    await withAdminTransaction(async (db) => {
      await db.query(
        `INSERT INTO admin_config_draft (draft_id, setting_key, draft_payload, status, created_by_admin_actor_id, created_at, updated_at, revision, author_ids, base_version_no)
         VALUES ($1, $2, $3::jsonb, 'draft', $4, NOW(), NOW(), 1, $5::jsonb, $6)`,
        [draftId, input.settingKey, JSON.stringify({ value, note: input.note }), actor, JSON.stringify([actor]), checked.currentVersionNo],
      );
      await recordDraftEvent(db, { draftId, revision: 1, action: "create", actor, value, previous: checked.published, note: input.note });
    });
  } catch (err) {
    if ((err as { code?: string }).code === "23505") return fail(409, "DRAFT_EXISTS", "This setting already has an open draft");
    throw err;
  }
  await configAudit(req, actor, "draft.create", "success", draftId, { settingKey: input.settingKey, value: checked.value, revision: 1, baseVersionNo: checked.currentVersionNo });
  return { status: 201, body: { draftId, revision: 1, missingDependencies: checked.missing } };
}

/**
 * One workflow action on a draft. The row is locked, the caller's revision must be the
 * stored one, and the maker-checker rule is evaluated on the locked row.
 */
export async function actOnDraft(
  req: NextApiRequest,
  access: ConfigAccess,
  draftId: string,
  action: DraftAction,
  input: { revision: number; value?: unknown; note?: string | null; justification?: string | null },
): Promise<ConfigOutcome> {
  const actor = access.session.keycloakUserId;
  if (access.permission !== actionPermission(action)) return fail(403, "FORBIDDEN", "This action needs another permission");

  let checked: Checked | null = null;
  if (action === "edit") {
    const key = (await query<{ setting_key: string }>("SELECT setting_key FROM admin_config_draft WHERE draft_id = $1", [draftId])).rows[0]?.setting_key;
    if (!key) return fail(404, "NOT_FOUND", "Draft not found");
    checked = await checkValue(access, key, input.value);
    if (!checked.ok) return checked.outcome;
  }

  const outcome = await withAdminTransaction(async (db): Promise<ConfigOutcome & { audit?: Record<string, unknown>; denied?: string }> => {
    const row = (await db.query<DraftRow>(`SELECT ${DRAFT_COLUMNS} FROM admin_config_draft WHERE draft_id = $1 FOR UPDATE`, [draftId])).rows[0];
    if (!row) return fail(404, "NOT_FOUND", "Draft not found");
    if (row.revision !== input.revision) return fail(409, "DRAFT_CHANGED", "The draft was changed by someone else. Reload it first.", { revision: row.revision });
    if (row.publication_id) return fail(409, "PUBLICATION_IN_PROGRESS", "This draft is part of a publication that has not finished");
    const denial = actionDenial(action, { status: row.status, authorIds: row.author_ids }, actor, access.superAdmin);
    if (denial) return { ...fail(denial.status, denial.code, denial.message), denied: denial.code };
    const next = statusAfter(action);
    const base = { settingKey: row.setting_key, fromStatus: row.status, toStatus: next };
    if (action === "edit" && checked?.ok) {
      const authors = row.author_ids.includes(actor) ? row.author_ids : [...row.author_ids, actor];
      await db.query(
        `UPDATE admin_config_draft SET draft_payload = $2::jsonb, status = 'draft', revision = revision + 1, author_ids = $3::jsonb,
                base_version_no = $4, updated_at = NOW() WHERE draft_id = $1`,
        [draftId, JSON.stringify({ value: checked.value, note: input.note ?? null }), JSON.stringify(authors), checked.currentVersionNo],
      );
      await recordDraftEvent(db, {
        draftId, revision: row.revision + 1, action: "edit", actor, value: checked.value, previous: row.draft_payload.value, note: input.note,
      });
      return {
        status: 200,
        body: { draftId, revision: row.revision + 1, status: next, missingDependencies: checked.missing },
        audit: { ...base, value: checked.value, previousValue: row.draft_payload.value, revision: row.revision + 1, approvalVoided: row.status === "approved" },
      };
    }
    if (action === "approve" || action === "reject") {
      await db.query(
        `INSERT INTO admin_config_approval (approval_id, draft_id, approver_admin_actor_id, decision, justification, decided_at, draft_revision)
         VALUES ($1, $2, $3, $4, $5, NOW(), $6)`,
        [randomUUID(), draftId, actor, action === "approve" ? "approved" : "rejected", input.justification ?? null, row.revision],
      );
    }
    await db.query("UPDATE admin_config_draft SET status = $2, updated_at = NOW() WHERE draft_id = $1", [draftId, next]);
    await recordDraftEvent(db, { draftId, revision: row.revision, action, actor, value: row.draft_payload.value, note: input.justification });
    return {
      status: 200,
      body: { draftId, revision: row.revision, status: next },
      audit: { ...base, revision: row.revision, value: row.draft_payload.value,
        ...(action === "approve" ? { approval: approvalKind(row.author_ids, actor) } : {}), ...(input.justification ? { justification: input.justification } : {}) },
    };
  });

  if (outcome.audit) await configAudit(req, actor, `draft.${action}`, "success", draftId, outcome.audit);
  else if (outcome.denied) await configAudit(req, actor, `draft.${action}.denied`, "denied", draftId, { reason: outcome.denied });
  return { status: outcome.status, body: outcome.body };
}

/**
 * Publishes approved drafts as one new configuration version.
 *
 * 1. The drafts are locked and each must hold an approval that is valid for its current
 *    revision. They are marked with one publication id.
 * 2. config-service is asked to publish, on the version this backend just read. It refuses
 *    if another publication got there first, and answers a repeated publication id with
 *    the version that id created, so a retry after a lost answer cannot publish twice.
 * 3. On success the drafts become `published`. When the outcome is unknown the mark stays, and
 *    repeating the same publication resolves it: config-service is first asked what that id
 *    did. The mark is removed, and the drafts are free again, only when no version can exist
 *    under the id: it was never sent before, or its content is refused now, which refuses a
 *    late first delivery too. "Not found" is true only for its moment: it frees nothing.
 */
export async function publishDrafts(req: NextApiRequest, access: ConfigAccess, draftIds: string[]): Promise<ConfigOutcome> {
  if (access.permission !== CONFIG_PUBLISH) return fail(403, "FORBIDDEN", "Publication needs config:publish");
  const key = `config-publish:${[...draftIds].sort().join(",")}`;
  const outcome = await withPublicationLock(key, () => publishLocked(req, access, draftIds));
  if (outcome === "busy") return fail(409, "PUBLICATION_IN_PROGRESS", "These drafts are being published by another request. Read the page again before repeating.");
  if (outcome === "unavailable") return fail(503, "PUBLICATION_LOCK_UNAVAILABLE", "The publication could not be started. Nothing was sent.");
  return outcome;
}

/** Publications that may wait on config-service at the same time in this process. */
export const PUBLICATION_CONNECTIONS = 2;
const PUBLICATION_WAIT_MS = 5_000;
let publicationPool: Pool | null = null;

/**
 * Runs `fn` while no other request publishes the same set of drafts. Two requests for one set
 * would share one publication id, and one could release the mark while the other publishes.
 * The lock is held while config-service is awaited, so it has connections of its own with a
 * bounded wait: publications cannot use up the panel's connections, and a request that gets
 * no lock connection is refused before anything is sent. If the connection breaks while `fn`
 * runs, the outcome of `fn` is still returned.
 */
async function withPublicationLock<T>(key: string, fn: () => Promise<T>): Promise<T | "busy" | "unavailable"> {
  await ensureAdminSchema();
  publicationPool ??= new Pool({
    connectionString: adminDbUrl(),
    max: PUBLICATION_CONNECTIONS,
    connectionTimeoutMillis: PUBLICATION_WAIT_MS,
    allowExitOnIdle: true,
  });
  if (publicationPool.listenerCount("error") === 0) publicationPool.on("error", () => undefined);
  let client: PoolClient;
  try {
    client = await publicationPool.connect();
  } catch {
    return "unavailable";
  }
  const broken = () => undefined;
  client.on("error", broken);
  try {
    let locked: boolean;
    try {
      await client.query("BEGIN");
      locked = (await client.query<{ ok: boolean }>("SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS ok", [key])).rows[0]?.ok === true;
    } catch {
      return "unavailable";
    }
    if (!locked) return "busy";
    return await fn();
  } finally {
    await client.query("ROLLBACK").catch(() => undefined);
    client.off("error", broken);
    client.release();
  }
}

async function publishLocked(req: NextApiRequest, access: ConfigAccess, draftIds: string[]): Promise<ConfigOutcome> {
  const actor = access.session.keycloakUserId;

  const claim = await withAdminTransaction(async (db): Promise<ConfigOutcome | { publicationId: string; retried: boolean; changes: Array<Record<string, unknown>> }> => {
    const rows = (await db.query<DraftRow>(`SELECT ${DRAFT_COLUMNS} FROM admin_config_draft WHERE draft_id = ANY($1::uuid[]) ORDER BY draft_id FOR UPDATE`, [draftIds])).rows;
    if (rows.length !== draftIds.length) return fail(404, "NOT_FOUND", "A draft was not found");
    const approvals = await latestApprovals(draftIds, db);
    for (const row of rows) {
      const a = approvals.get(row.draft_id);
      const valid = approvalIsValid(
        { status: row.status, revision: row.revision, authorIds: row.author_ids },
        a ? { decision: a.decision, draftRevision: a.draft_revision, approverId: a.approver_admin_actor_id } : null,
        readerOf(access),
      );
      if (!valid) return fail(409, "APPROVAL_REQUIRED", "Every draft needs a valid approval of its current content", { draftId: row.draft_id });
    }
    const marks = new Set(rows.map((r) => r.publication_id));
    let publicationId: string;
    // True when an earlier request may already have sent this id to config-service.
    const retried = marks.size === 1 && !marks.has(null);
    if (retried) {
      // An earlier attempt on exactly these drafts: it must cover no other draft.
      publicationId = rows[0].publication_id as string;
      const others = await db.query("SELECT 1 FROM admin_config_draft WHERE publication_id = $1 AND NOT (draft_id = ANY($2::uuid[]))", [publicationId, draftIds]);
      if (others.rowCount) return fail(409, "PUBLICATION_IN_PROGRESS", "These drafts belong to a publication that has not finished. Publish that same set again.");
    } else if (marks.size === 1) {
      publicationId = randomUUID();
      await db.query("UPDATE admin_config_draft SET publication_id = $1 WHERE draft_id = ANY($2::uuid[])", [publicationId, draftIds]);
    } else {
      return fail(409, "PUBLICATION_IN_PROGRESS", "Some of these drafts belong to a publication that has not finished. Publish that same set again.");
    }
    // Decision D-160: the version's evidence names the original author, every editor, the approver,
    // the approved revision and every action taken on the draft.
    const events = await draftEvents(db, draftIds);
    return {
      publicationId,
      retried,
      changes: rows.map((r) => {
        const approval = approvals.get(r.draft_id)!;
        return {
          settingKey: r.setting_key, value: r.draft_payload.value, draftId: r.draft_id,
          authorId: r.created_by_admin_actor_id, contributorIds: r.author_ids, approverId: approval.approver_admin_actor_id,
          draftRevision: r.revision, approvedAt: approval.decided_at.toISOString(), history: events.get(r.draft_id) ?? [],
        };
      }),
    };
  });
  if ("status" in claim) {
    await configAudit(req, actor, "publish.denied", "denied", null, { reason: claim.body.code, draftIds });
    return claim;
  }

  const release = () => query("UPDATE admin_config_draft SET publication_id = NULL WHERE publication_id = $1 AND status = 'approved'", [claim.publicationId]);
  const finish = async (version: Record<string, unknown>, replayed: boolean): Promise<ConfigOutcome> => {
    const NOT_MARKED = new Error("DRAFTS_NOT_MARKED");
    const marked = await withAdminTransaction(async (db) => {
      const done = await db.query<{ draft_id: string; revision: number; draft_payload: { value: unknown } }>(
        `UPDATE admin_config_draft SET status = 'published', published_config_version_id = $2, updated_at = NOW()
          WHERE publication_id = $1 AND status <> 'published' RETURNING draft_id, revision, draft_payload`,
        [claim.publicationId, version.configVersionId],
      );
      // Every claimed draft must become published. Fewer means the claim was disturbed: the transaction is rolled back and nothing is marked.
      if (done.rowCount !== draftIds.length) throw NOT_MARKED;
      for (const d of done.rows) {
        await recordDraftEvent(db, {
          draftId: d.draft_id, revision: d.revision, action: "publish", actor, value: d.draft_payload.value,
          note: `version ${String(version.versionNo)}`,
        });
      }
      return true;
    }).catch((err: unknown) => {
      if (err === NOT_MARKED) return false;
      throw err;
    });
    if (!marked) {
      await configAudit(req, actor, "publish", "failure", String(version.configVersionId), { reason: "drafts_not_marked", draftIds, publicationId: claim.publicationId, versionNo: version.versionNo });
      return fail(500, "PUBLICATION_STATE_INCONSISTENT", "A version was published, but its drafts could not be marked as published. Do not publish them again; report this.");
    }
    await configAudit(req, actor, "publish", "success", String(version.configVersionId), {
      draftIds, publicationId: claim.publicationId, versionNo: version.versionNo, replayed,
      changes: claim.changes.map((c) => ({
        settingKey: c.settingKey, value: c.value, authorId: c.authorId, contributorIds: c.contributorIds, approverId: c.approverId,
        approval: approvalKind(c.contributorIds as string[], String(c.approverId)), draftRevision: c.draftRevision, approvedAt: c.approvedAt,
      })),
    });
    return { status: 200, body: { configVersionId: version.configVersionId, versionNo: version.versionNo } };
  };
  const undetermined = async (reason: string, extra: Record<string, unknown> = {}): Promise<ConfigOutcome> => {
    await configAudit(req, actor, "publish", "failure", null, { reason, draftIds, publicationId: claim.publicationId, ...extra });
    return fail(503, "PUBLICATION_OUTCOME_UNKNOWN", "The configuration service did not confirm the publication. Check the state first; if it is not finished, publish the same drafts again.");
  };

  if (claim.retried) {
    // An earlier request may have published under this id. config-service says what the id did
    // before anything else is decided; while it cannot say, the mark stays.
    const earlier = await service(access, "GET", `/publications/${claim.publicationId}`);
    if (earlier.status === 200 && typeof earlier.body.configVersionId === "string") return finish(earlier.body, true);
    if (earlier.status === 401) return earlier;
    if (!(earlier.status === 404 && earlier.body.code === "PUBLICATION_NOT_FOUND")) return undetermined("earlier_outcome_unavailable");
  }
  // From here no version exists under the id: it is new, or config-service just said so. An earlier
  // delivery of a retried id may still arrive, so only a refusal of its content frees that id.
  // config-service lets the publisher read the version a publication is built on.
  const current = await service(access, "GET", "/current");
  if (current.status !== 200) {
    if (claim.retried) return current.status === 401 ? current : undetermined("current_version_unavailable");
    await release();
    await configAudit(req, actor, "publish", "failure", null, { reason: "current_version_unavailable", draftIds, publicationId: claim.publicationId });
    return current.status === 503 || current.status === 401 ? current : fail(502, "CONFIG_SERVICE_ANSWER_INVALID", "The current version could not be read. Nothing was published.");
  }
  const expectedVersionNo = Number(current.body.versionNo) || 0;
  const published = await service(access, "POST", "/publications", { publicationId: claim.publicationId, expectedVersionNo, changes: claim.changes }, claim.publicationId);

  if (published.status === 200 && typeof published.body.configVersionId === "string") return finish(published.body, published.body.replayed === true);
  // A used operator token says only that this delivery was refused. The one before it may have published, so
  // the drafts keep their id, and the next attempt first asks config-service what that id did.
  if (published.body.code === "OPERATOR_TOKEN_REPLAYED") return undetermined("operator_token_replayed", { expectedVersionNo });
  // A refusal is an answer of config-service itself (it carries a code) or of this backend before anything was sent.
  if (published.status >= 400 && published.status < 500 && typeof published.body.code === "string") {
    // A definite refusal: the drafts are free again. One about the caller says nothing about an earlier delivery.
    const aboutCaller = published.status === 401 || published.status === 403;
    if (!(claim.retried && aboutCaller)) await release();
    await configAudit(req, actor, "publish", "failure", null, { reason: published.body.code, draftIds, publicationId: claim.publicationId, expectedVersionNo });
    return published;
  }
  return undetermined("outcome_unknown", { expectedVersionNo });
}

export type AuditEntry = { at: string; actorId: string; action: string; status: string; target: string | null; detail: Record<string, unknown> | null };

/** Configuration audit history, newest first. Every draft action, decision, publication and denial is here. */
export async function configAuditHistory(limit: number, before: string | null): Promise<AuditEntry[]> {
  const rows = (await query<{ timestamp: Date; admin_actor_id: string; action: string; status: string; target_resource_id: string | null; detail: Record<string, unknown> | null }>(
    `SELECT timestamp, admin_actor_id, action, status, target_resource_id, detail FROM admin_panel_audit
      WHERE action LIKE 'admin.config.%' AND ($2::timestamptz IS NULL OR timestamp < $2)
      ORDER BY timestamp DESC LIMIT $1`,
    [Math.min(Math.max(limit, 1), 200), before],
  )).rows;
  return rows.map((r) => ({ at: r.timestamp.toISOString(), actorId: r.admin_actor_id, action: r.action.replace(/^admin\.config\./, ""), status: r.status, target: r.target_resource_id, detail: r.detail }));
}
