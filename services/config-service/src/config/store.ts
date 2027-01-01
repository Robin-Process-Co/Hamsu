import { randomUUID } from "crypto";
import { isDeepStrictEqual } from "util";
import type { PoolClient } from "pg";
import { getPool, query, withTransaction, type Db } from "../infra/db";
import { badRequest, conflict, forbidden, notFound, requireUuid, unprocessable } from "../infra/errors";
import { enqueueEvent } from "../infra/outbox";
import { checkValue, findSetting, missingDependencies, SETTINGS, snapshotProblems, type ConsumerService } from "./registry";

export const CONFIG_PUBLISHED = "config.published";
/** One publication at a time: version numbers are assigned inside this lock. */
const PUBLISH_LOCK = 7_153_001;

export type Entry = { settingKey: string; value: unknown };
export type VersionHead = {
  configVersionId: string;
  versionNo: number;
  publishedAt: string;
  publishedBy: string;
};
export type Snapshot = (VersionHead & { entries: Entry[] }) | { configVersionId: null; versionNo: 0; publishedAt: null; publishedBy: null; entries: [] };

type VersionRow = {
  config_version_id: string;
  version_no: string;
  published_at: Date;
  published_by_admin_actor_id: string;
  source_draft_ids: string[] | null;
  approval_evidence: unknown;
  publication_auth: unknown;
  changed_keys: ChangedKey[];
  publication_id: string;
};
export type ChangedKey = { settingKey: string; previous: unknown | null; value: unknown };

const head = (r: VersionRow): VersionHead => ({
  configVersionId: r.config_version_id,
  versionNo: Number(r.version_no),
  publishedAt: r.published_at.toISOString(),
  publishedBy: r.published_by_admin_actor_id,
});

const VERSION_COLUMNS =
  "config_version_id, version_no, published_at, published_by_admin_actor_id, source_draft_ids, approval_evidence, changed_keys, publication_id, publication_auth";

async function currentRow(db: Db): Promise<VersionRow | null> {
  return (await query<VersionRow>(`SELECT ${VERSION_COLUMNS} FROM published_config_version WHERE is_current`, [], db))[0] ?? null;
}

async function entriesOf(db: Db, versionId: string): Promise<Entry[]> {
  const rows = await query<{ setting_key: string; value: unknown }>(
    "SELECT setting_key, value FROM published_config_entry WHERE config_version_id = $1 ORDER BY setting_key",
    [versionId],
    db,
  );
  return rows.map((r) => ({ settingKey: r.setting_key, value: r.value }));
}

/** The current published snapshot, optionally limited to the settings one consumer reads. */
export async function currentSnapshot(consumer?: ConsumerService, db?: Db): Promise<Snapshot> {
  const row = await currentRow(db ?? getPool());
  if (!row) return { configVersionId: null, versionNo: 0, publishedAt: null, publishedBy: null, entries: [] };
  const all = await entriesOf(db ?? getPool(), row.config_version_id);
  const entries = consumer ? all.filter((e) => findSetting(e.settingKey)?.consumers.includes(consumer)) : all;
  return { ...head(row), entries };
}

export type PublicationChange = {
  settingKey?: unknown;
  value?: unknown;
  draftId?: unknown;
  authorId?: unknown;
  approverId?: unknown;
  /** Everyone who wrote or edited the draft, the original author included (Decision D-160). */
  contributorIds?: unknown;
  /** The draft revision the approval was given for. */
  draftRevision?: unknown;
  approvedAt?: unknown;
  /** Every action on the draft in order: who, when, which revision, which value. */
  history?: unknown;
};
export type PublicationInput = {
  publicationId?: unknown;
  expectedVersionNo?: unknown;
  changes?: unknown;
};

type HistoryEntry = { action: string; actorId: string; at: string; revision: number; value?: unknown; previous?: unknown; note?: string };

/** The draft's action history as the Admin backend states it. Stored unchanged with the version; never interpreted. */
function historyOf(value: unknown): HistoryEntry[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 200) throw badRequest("VALIDATION_FAILED", "history must hold at most 200 entries");
  return value.map((raw) => {
    const e = raw as Partial<HistoryEntry> | null;
    const at = typeof e?.at === "string" && !Number.isNaN(Date.parse(e.at)) ? new Date(e.at).toISOString() : null;
    if (!e || typeof e.action !== "string" || !/^[a-z_.]{1,40}$/.test(e.action) || !at || !Number.isSafeInteger(e.revision)) {
      throw badRequest("VALIDATION_FAILED", "A history entry is not valid");
    }
    const out: HistoryEntry = { action: e.action, actorId: actorId(e.actorId, "history.actorId"), at, revision: e.revision as number };
    if (e.value !== undefined) out.value = e.value;
    if (e.previous !== undefined) out.previous = e.previous;
    if (typeof e.note === "string" && e.note) out.note = e.note.slice(0, 500);
    return out;
  });
}

function actorId(value: unknown, field: string): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text || text.length > 200) throw badRequest("VALIDATION_FAILED", `${field} is required`);
  return text;
}

/**
 * Publishes a new configuration version (Decision D-153).
 *
 * The new version is a complete snapshot: the current values with the approved changes
 * applied. It becomes current and its `config.published` event is written in one
 * transaction. The caller states the version it built on; if another publication got there
 * first the request is refused and nothing is written. Repeating a request with the same
 * `publicationId` returns the version that request created.
 *
 * The Admin backend owns drafts and approvals. This service still refuses a change whose
 * stated approver also wrote or edited it (TD-007), a setting that is unknown or not yet open
 * for publication, an invalid value, and a snapshot with a missing dependency. One exception:
 * the Super Admin may approve an own change and must then publish it in person (D-193, D-199).
 */
/**
 * How the publisher was authenticated (Decision D-161). `tokenId` makes the operator token
 * single use; the rest is stored with the version as evidence. No token is stored.
 */
export type PublicationAuth = { tokenId: string; tokenExpiresAt: number; sessionId: string; clientId: string; permission: string; superAdmin: boolean; requestId: string | null };

export async function publish(input: PublicationInput, operatorId: string, auth?: PublicationAuth): Promise<VersionHead & { replayed: boolean; changedKeys: ChangedKey[] }> {
  const publicationId = requireUuid(input.publicationId, "publicationId");
  const expected = Number(input.expectedVersionNo);
  if (!Number.isSafeInteger(expected) || expected < 0) throw badRequest("VALIDATION_FAILED", "expectedVersionNo must be a whole number");
  if (!Array.isArray(input.changes) || input.changes.length === 0 || input.changes.length > SETTINGS.length) {
    throw badRequest("VALIDATION_FAILED", "changes must hold at least one change");
  }
  const changes = (input.changes as PublicationChange[]).map((c) => {
    const setting = findSetting(c?.settingKey);
    if (!setting) throw unprocessable("CONFIG_KEY_UNKNOWN", "A change names a setting that is not in the registry", { settingKey: String(c?.settingKey).slice(0, 100) });
    if (setting.status !== "approved") {
      throw forbidden("CONFIG_KEY_NOT_APPROVED", `No approved decision allows publishing "${setting.key}"`);
    }
    const checked = checkValue(setting, c.value);
    if (!checked.ok) throw unprocessable("CONFIG_VALUE_INVALID", checked.problem.message, { settingKey: setting.key, reason: checked.problem.code });
    const authorId = actorId(c.authorId, "authorId");
    const approverId = actorId(c.approverId, "approverId");
    const listed = c.contributorIds === undefined ? [] : c.contributorIds;
    if (!Array.isArray(listed) || listed.length > 50) throw badRequest("VALIDATION_FAILED", "contributorIds must be a list");
    const contributorIds = [...new Set([authorId, ...listed.map((id) => actorId(id, "contributorIds"))])];
    const approval = contributorIds.includes(approverId) ? "self" : "independent";
    if (approval === "self" && !(auth?.superAdmin === true && approverId === operatorId)) {
      throw forbidden("SELF_APPROVAL_REJECTED", "An author or editor of a change cannot be its approver");
    }
    const draftRevision = c.draftRevision === undefined ? null : Number(c.draftRevision);
    if (draftRevision !== null && (!Number.isSafeInteger(draftRevision) || draftRevision < 1)) throw badRequest("VALIDATION_FAILED", "draftRevision must be a positive whole number");
    const approvedAt = typeof c.approvedAt === "string" && !Number.isNaN(Date.parse(c.approvedAt)) ? new Date(c.approvedAt).toISOString() : null;
    return {
      settingKey: setting.key, value: checked.value, draftId: requireUuid(c.draftId, "draftId"), authorId, approverId, approval,
      contributorIds, draftRevision, approvedAt, history: historyOf(c.history),
    };
  });
  if (new Set(changes.map((c) => c.settingKey)).size !== changes.length) {
    throw unprocessable("DUPLICATE_SETTING", "A setting appears in more than one change");
  }

  if (auth) {
    // Single use, recorded before the command and kept whatever its outcome (Decision D-161,
    // as the other services do): a token that was presented once is never accepted again,
    // also when the publication it came with was refused.
    await query("DELETE FROM operator_token_use WHERE expires_at < clock_timestamp() - interval '30 seconds'");
    const used = await query<{ token_id: string }>(
      "INSERT INTO operator_token_use (token_id, expires_at) VALUES ($1, to_timestamp($2::double precision / 1000)) ON CONFLICT DO NOTHING RETURNING token_id",
      [auth.tokenId, auth.tokenExpiresAt],
    );
    if (used.length !== 1) throw conflict("OPERATOR_TOKEN_REPLAYED", "This operator token was already used");
  }

  return withTransaction(async (db: PoolClient) => {
    await db.query("SELECT pg_advisory_xact_lock($1)", [PUBLISH_LOCK]);
    const again = (await query<VersionRow>(`SELECT ${VERSION_COLUMNS} FROM published_config_version WHERE publication_id = $1`, [publicationId], db))[0];
    if (again) {
      const same =
        again.changed_keys.length === changes.length &&
        changes.every((c) => again.changed_keys.some((k) => k.settingKey === c.settingKey && isDeepStrictEqual(k.value, c.value)));
      if (!same) throw conflict("PUBLICATION_ID_REUSED", "This publication id was used for a different publication");
      return { ...head(again), replayed: true, changedKeys: again.changed_keys };
    }

    const current = await currentRow(db);
    const currentNo = current ? Number(current.version_no) : 0;
    if (currentNo !== expected) {
      throw conflict("CONFIG_VERSION_CONFLICT", "Another configuration version was published first", { currentVersionNo: currentNo });
    }
    const snapshot = new Map((current ? await entriesOf(db, current.config_version_id) : []).map((e) => [e.settingKey, e.value]));
    const changedKeys: ChangedKey[] = [];
    for (const c of changes) {
      const previous = snapshot.has(c.settingKey) ? snapshot.get(c.settingKey) : null;
      // Compared by content: JSONB returns the keys of an object in its own order.
      if (previous !== null && isDeepStrictEqual(previous, c.value)) continue;
      changedKeys.push({ settingKey: c.settingKey, previous, value: c.value });
      snapshot.set(c.settingKey, c.value);
    }
    if (changedKeys.length !== changes.length) {
      throw unprocessable("NO_CHANGE", "A change repeats the value that is already published");
    }
    const missing = missingDependencies(snapshot);
    if (missing.length) throw unprocessable("CONFIG_DEPENDENCY_MISSING", "A setting needs another setting that is not published", { missing });
    const problems = snapshotProblems(snapshot);
    if (problems.length) throw unprocessable("CONFIG_SNAPSHOT_INVALID", "The resulting configuration is not consistent", { problems });

    const versionId = randomUUID();
    const versionNo = currentNo + 1;
    if (current) await db.query("UPDATE published_config_version SET is_current = FALSE WHERE config_version_id = $1", [current.config_version_id]);
    const inserted = await query<{ published_at: Date }>(
      `INSERT INTO published_config_version
         (config_version_id, version_no, published_at, published_by_admin_actor_id, source_draft_ids, is_current,
          publication_id, approval_evidence, changed_keys, publication_auth)
       VALUES ($1, $2, clock_timestamp(), $3, $4::jsonb, TRUE, $5, $6::jsonb, $7::jsonb, $8::jsonb)
       RETURNING published_at`,
      [
        versionId, versionNo, operatorId, JSON.stringify(changes.map((c) => c.draftId)), publicationId,
        JSON.stringify(changes.map((c) => ({
          settingKey: c.settingKey, draftId: c.draftId, authorId: c.authorId, contributorIds: c.contributorIds, approverId: c.approverId, approval: c.approval,
          draftRevision: c.draftRevision, approvedAt: c.approvedAt, publisherId: operatorId,
          previous: changedKeys.find((k) => k.settingKey === c.settingKey)?.previous ?? null, value: c.value, history: c.history,
        }))),
        JSON.stringify(changedKeys),
        auth ? JSON.stringify({ clientId: auth.clientId, operatorId, sessionId: auth.sessionId, permission: auth.permission, superAdmin: auth.superAdmin, requestId: auth.requestId }) : null,
      ],
      db,
    );
    for (const [settingKey, value] of snapshot) {
      await db.query(
        `INSERT INTO published_config_entry (config_entry_id, config_version_id, setting_key, value, created_at)
         VALUES ($1, $2, $3, $4::jsonb, clock_timestamp())`,
        [randomUUID(), versionId, settingKey, JSON.stringify(value)],
      );
    }
    const publishedAt = inserted[0].published_at.toISOString();
    // The event names the version only. Consumers read the values through the API.
    await enqueueEvent(db, {
      eventType: CONFIG_PUBLISHED,
      aggregateId: versionId,
      actorId: operatorId,
      payload: { config_version_id: versionId, version_no: versionNo, published_at: publishedAt },
    });
    return { configVersionId: versionId, versionNo, publishedAt, publishedBy: operatorId, replayed: false, changedKeys };
  });
}

/** Checks proposed values against the registry and the current snapshot. Writes nothing. */
/**
 * The version a publication id created, or null when no version carries it. It waits for a
 * publication that is being written, so "null" is not answered while that id may still commit.
 * A publisher uses it to learn the outcome of a publication whose answer was lost.
 */
export async function publicationOutcome(publicationId: unknown): Promise<VersionHead | null> {
  const id = requireUuid(publicationId, "publicationId");
  return withTransaction(async (db: PoolClient) => {
    await db.query("SELECT pg_advisory_xact_lock($1)", [PUBLISH_LOCK]);
    const row = (await query<VersionRow>(`SELECT ${VERSION_COLUMNS} FROM published_config_version WHERE publication_id = $1`, [id], db))[0];
    return row ? head(row) : null;
  });
}

export async function validateChanges(changes: unknown): Promise<{ results: Array<{ settingKey: string; ok: boolean; code?: string; message?: string; value?: unknown; published?: unknown }>; missingDependencies: Array<{ key: string; requires: string }>; snapshotProblems: Array<{ code: string; keys: string[] }>; currentVersionNo: number }> {
  if (!Array.isArray(changes) || changes.length === 0 || changes.length > SETTINGS.length) {
    throw badRequest("VALIDATION_FAILED", "changes must hold at least one change");
  }
  const current = await currentSnapshot();
  const snapshot = new Map<string, unknown>(current.entries.map((e) => [e.settingKey, e.value]));
  const results = (changes as Entry[]).map((c) => {
    const settingKey = String(c?.settingKey ?? "").slice(0, 100);
    const setting = findSetting(c?.settingKey);
    if (!setting) return { settingKey, ok: false, code: "CONFIG_KEY_UNKNOWN", message: "The setting is not in the registry" };
    if (setting.status !== "approved") return { settingKey, ok: false, code: "CONFIG_KEY_NOT_APPROVED", message: "No approved decision allows publishing this setting" };
    const checked = checkValue(setting, c.value);
    if (!checked.ok) return { settingKey, ok: false, code: checked.problem.code, message: checked.problem.message };
    const published = snapshot.has(setting.key) ? snapshot.get(setting.key) : null;
    snapshot.set(setting.key, checked.value);
    return { settingKey, ok: true, value: checked.value, published };
  });
  return { results, missingDependencies: missingDependencies(snapshot), snapshotProblems: snapshotProblems(snapshot), currentVersionNo: current.versionNo };
}

export async function listVersions(limit: number, beforeVersionNo?: number): Promise<Array<VersionHead & { changedKeys: ChangedKey[]; isCurrent: boolean }>> {
  const rows = await query<VersionRow & { is_current: boolean }>(
    `SELECT ${VERSION_COLUMNS}, is_current FROM published_config_version
      WHERE ($2::bigint IS NULL OR version_no < $2) ORDER BY version_no DESC LIMIT $1`,
    [Math.min(Math.max(limit, 1), 100), beforeVersionNo ?? null],
  );
  return rows.map((r) => ({ ...head(r), changedKeys: r.changed_keys, isCurrent: r.is_current }));
}

export async function getVersion(versionNo: number) {
  const row = (await query<VersionRow & { is_current: boolean }>(
    `SELECT ${VERSION_COLUMNS}, is_current FROM published_config_version WHERE version_no = $1`,
    [versionNo],
  ))[0];
  if (!row) throw notFound("Configuration version not found");
  return {
    ...head(row),
    isCurrent: row.is_current,
    changedKeys: row.changed_keys,
    sourceDraftIds: row.source_draft_ids ?? [],
    approvalEvidence: row.approval_evidence,
    publicationAuth: row.publication_auth ?? null,
    entries: await entriesOf(getPool(), row.config_version_id),
  };
}

/**
 * Records what a consumer reports as applied. A report never moves backwards, and a
 * version this store does not know is refused.
 */
export async function acknowledge(consumer: ConsumerService, body: { configVersionId?: unknown; versionNo?: unknown }): Promise<void> {
  const versionId = requireUuid(body.configVersionId, "configVersionId");
  const versionNo = Number(body.versionNo);
  const known = await query("SELECT 1 FROM published_config_version WHERE config_version_id = $1 AND version_no = $2", [versionId, versionNo]);
  if (!known.length) throw unprocessable("CONFIG_VERSION_UNKNOWN", "The reported version is not a published version");
  await query(
    `INSERT INTO consumer_sync_status (consumer_service, applied_config_version_id, applied_version_no, reported_at)
     VALUES ($1, $2, $3, clock_timestamp())
     ON CONFLICT (consumer_service) DO UPDATE
        SET applied_config_version_id = EXCLUDED.applied_config_version_id,
            applied_version_no = EXCLUDED.applied_version_no,
            reported_at = EXCLUDED.reported_at
      WHERE consumer_sync_status.applied_version_no <= EXCLUDED.applied_version_no`,
    [consumer, versionId, versionNo],
  );
}

export async function consumerStatus(): Promise<Array<{ consumer: string; appliedVersionNo: number | null; reportedAt: string | null }>> {
  const rows = await query<{ consumer_service: string; applied_version_no: string; reported_at: Date }>(
    "SELECT consumer_service, applied_version_no, reported_at FROM consumer_sync_status",
  );
  const by = new Map(rows.map((r) => [r.consumer_service, r]));
  return (["opportunity-service", "competition-service"] as const).map((consumer) => {
    const r = by.get(consumer);
    return { consumer, appliedVersionNo: r ? Number(r.applied_version_no) : null, reportedAt: r ? r.reported_at.toISOString() : null };
  });
}
