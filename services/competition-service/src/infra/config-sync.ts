import { readFileSync } from "fs";
import type { PoolClient } from "pg";
import { query, withTransaction } from "./db";
import type { EventHandler } from "./amqp";
import { unavailable } from "./errors";

/**
 * Keeps `config_local_read_model` equal to the current published version in config-service
 * (Decisions D-104, D-116, D-153).
 *
 * - On start, on every `config.published` event and on a periodic reconciliation the
 *   service reads the current snapshot through the config-service API.
 * - A newer snapshot replaces the whole local model in one transaction, so readers never
 *   see values from two versions.
 * - Applied versions only move forward: a duplicate, late or older answer changes nothing.
 * - Reconciliation runs every 60 s; 300 s without a successful synchronization alerts the
 *   operators and 900 s stops new publications and activations (Decision D-157).
 * - When config-service cannot be reached the local model is left as it is. Nothing is
 *   filled in, and a setting that was never published stays absent, so the commands that
 *   need it keep failing closed.
 */
export const CONSUMER_SERVICE = "competition-service";
export const CONFIG_PUBLISHED = "config.published";

export type ConfigSnapshot = {
  configVersionId: string | null;
  versionNo: number;
  entries: Array<{ settingKey: string; value: unknown }>;
};
export type ConfigSource = {
  fetchCurrent(): Promise<ConfigSnapshot>;
  acknowledge(version: { configVersionId: string; versionNo: number }): Promise<void>;
};

export class ConfigSyncUnavailable extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

let tokenCache: { token: string; expiresAt: number } | null = null;

/**
 * Service credential for config-service. Which identity provider issues it is a deployment
 * decision that is still open; until the three values are set, synchronization does not run.
 */
async function serviceToken(): Promise<string> {
  const tokenUrl = process.env.CONFIG_READ_TOKEN_URL;
  const clientId = process.env.CONFIG_READ_CLIENT_ID;
  const secretFile = process.env.CONFIG_READ_CLIENT_SECRET_FILE;
  if (!tokenUrl || !clientId || !secretFile) throw new ConfigSyncUnavailable("CONFIG_SYNC_UNCONFIGURED", "Configuration synchronization is not configured");
  if (tokenCache && tokenCache.expiresAt - 30_000 > Date.now()) return tokenCache.token;
  let secret: string;
  try {
    secret = readFileSync(secretFile, "utf8").trim();
  } catch {
    throw new ConfigSyncUnavailable("CONFIG_SYNC_UNCONFIGURED", "Configuration synchronization credential is not readable");
  }
  if (!secret) throw new ConfigSyncUnavailable("CONFIG_SYNC_UNCONFIGURED", "Configuration synchronization credential is empty");
  let res: Response;
  try {
    res = await fetch(tokenUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: clientId, client_secret: secret }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    throw new ConfigSyncUnavailable("CONFIG_TOKEN_UNAVAILABLE", "The service credential could not be obtained");
  }
  const body = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
  if (!res.ok || !body?.access_token) throw new ConfigSyncUnavailable("CONFIG_TOKEN_UNAVAILABLE", "The service credential could not be obtained");
  tokenCache = { token: body.access_token, expiresAt: Date.now() + Math.max(30, Number(body.expires_in) || 60) * 1000 };
  return tokenCache.token;
}

async function call(path: string, init: { method: "GET" | "POST"; body?: unknown }): Promise<unknown> {
  const base = process.env.CONFIG_SERVICE_URL?.replace(/\/$/, "");
  if (!base) throw new ConfigSyncUnavailable("CONFIG_SYNC_UNCONFIGURED", "Configuration synchronization is not configured");
  const token = await serviceToken();
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, {
      method: init.method,
      headers: { authorization: `Bearer ${token}`, accept: "application/json", ...(init.body ? { "content-type": "application/json" } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    throw new ConfigSyncUnavailable("CONFIG_SERVICE_UNAVAILABLE", "config-service did not answer");
  }
  if (res.status === 401) tokenCache = null;
  if (!res.ok) throw new ConfigSyncUnavailable("CONFIG_SERVICE_REFUSED", `config-service answered ${res.status}`);
  return res.status === 204 ? null : res.json().catch(() => null);
}

export const httpConfigSource: ConfigSource = {
  async fetchCurrent() {
    return parseSnapshot(await call("/internal/config/sync/current", { method: "GET" }));
  },
  async acknowledge(version) {
    await call("/internal/config/sync/ack", { method: "POST", body: version });
  },
};

let source: ConfigSource = httpConfigSource;
/** Test seam only. */
export function setConfigSource(next: ConfigSource | null): void {
  source = next ?? httpConfigSource;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Accepts only a well-formed snapshot. Anything else is refused whole, never applied in part. */
export function parseSnapshot(body: unknown): ConfigSnapshot {
  const bad = () => new ConfigSyncUnavailable("CONFIG_SNAPSHOT_INVALID", "config-service returned a snapshot this service cannot read");
  if (!body || typeof body !== "object") throw bad();
  const b = body as { configVersionId?: unknown; versionNo?: unknown; entries?: unknown };
  const versionNo = b.versionNo;
  if (typeof versionNo !== "number" || !Number.isSafeInteger(versionNo) || versionNo < 0 || !Array.isArray(b.entries)) throw bad();
  if (versionNo === 0) {
    if (b.configVersionId !== null || b.entries.length !== 0) throw bad();
    return { configVersionId: null, versionNo: 0, entries: [] };
  }
  if (typeof b.configVersionId !== "string" || !UUID_RE.test(b.configVersionId)) throw bad();
  const seen = new Set<string>();
  const entries = b.entries.map((e) => {
    const entry = e as { settingKey?: unknown; value?: unknown };
    if (!entry || typeof entry.settingKey !== "string" || !entry.settingKey || entry.value === undefined || entry.value === null || seen.has(entry.settingKey)) throw bad();
    seen.add(entry.settingKey);
    return { settingKey: entry.settingKey, value: entry.value };
  });
  return { configVersionId: b.configVersionId.toLowerCase(), versionNo, entries };
}

export type SyncState = {
  appliedVersionNo: number;
  appliedConfigVersionId: string | null;
  lastSyncedAt: string | null;
  lastAttemptAt: string | null;
  lastError: string | null;
};

export async function syncState(): Promise<SyncState> {
  const row = (await query<{ applied_version_no: string; applied_config_version_id: string | null; last_synced_at: Date | null; last_attempt_at: Date | null; last_error: string | null }>(
    "SELECT applied_version_no, applied_config_version_id, last_synced_at, last_attempt_at, last_error FROM config_sync_state",
  ))[0];
  return {
    appliedVersionNo: Number(row.applied_version_no),
    appliedConfigVersionId: row.applied_config_version_id,
    lastSyncedAt: row.last_synced_at?.toISOString() ?? null,
    lastAttemptAt: row.last_attempt_at?.toISOString() ?? null,
    lastError: row.last_error,
  };
}

export type ApplyResult = "applied" | "unchanged" | "ignored_older" | "conflicting_identity";

/**
 * Applies a snapshot if it is newer than the applied one. The state row serialises concurrent calls.
 * A snapshot with the applied version number and another version id is refused: one number names one
 * version, so the source is not the store this service synchronized with.
 */
export async function applySnapshot(snapshot: ConfigSnapshot): Promise<ApplyResult> {
  return withTransaction(async (db: PoolClient) => {
    const state = (await query<{ applied_version_no: string; applied_config_version_id: string | null }>(
      "SELECT applied_version_no, applied_config_version_id FROM config_sync_state FOR UPDATE", [], db,
    ))[0];
    const applied = Number(state.applied_version_no);
    if (snapshot.versionNo < applied) {
      await db.query("UPDATE config_sync_state SET last_attempt_at = clock_timestamp(), last_error = 'source_behind_applied_version'");
      return "ignored_older";
    }
    if (snapshot.versionNo === applied && applied > 0 && snapshot.configVersionId !== state.applied_config_version_id) {
      await db.query("UPDATE config_sync_state SET last_attempt_at = clock_timestamp(), last_error = 'version_identity_conflict'");
      return "conflicting_identity";
    }
    if (snapshot.versionNo === applied) {
      await db.query("UPDATE config_sync_state SET last_synced_at = clock_timestamp(), last_attempt_at = clock_timestamp(), last_error = NULL");
      return "unchanged";
    }
    await db.query("DELETE FROM config_local_read_model");
    for (const entry of snapshot.entries) {
      await db.query(
        "INSERT INTO config_local_read_model (setting_key, config_version_id, value, updated_at) VALUES ($1, $2, $3::jsonb, clock_timestamp())",
        [entry.settingKey, snapshot.configVersionId, JSON.stringify(entry.value)],
      );
    }
    await db.query(
      `UPDATE config_sync_state
          SET applied_version_no = $1, applied_config_version_id = $2, last_synced_at = clock_timestamp(),
              last_attempt_at = clock_timestamp(), last_error = NULL`,
      [snapshot.versionNo, snapshot.configVersionId],
    );
    return "applied";
  });
}

/**
 * One synchronization: read the current snapshot, apply it, report what is applied.
 * A failure is recorded and returned; it never changes the local model.
 */
export async function synchronizeConfig(): Promise<{ ok: true; result: ApplyResult; versionNo: number } | { ok: false; code: string }> {
  try {
    const snapshot = await source.fetchCurrent();
    const result = await applySnapshot(snapshot);
    if (result === "conflicting_identity") return { ok: false, code: "CONFIG_VERSION_IDENTITY_CONFLICT" };
    if (result !== "ignored_older" && snapshot.configVersionId) {
      // Reporting is for the operators' status view; its failure does not undo the applied version.
      await source.acknowledge({ configVersionId: snapshot.configVersionId, versionNo: snapshot.versionNo }).catch(() => undefined);
    }
    return { ok: true, result, versionNo: snapshot.versionNo };
  } catch (err) {
    const code = err instanceof ConfigSyncUnavailable ? err.code : "CONFIG_SYNC_FAILED";
    await query("UPDATE config_sync_state SET last_attempt_at = clock_timestamp(), last_error = $1", [code]).catch(() => undefined);
    return { ok: false, code };
  }
}

/**
 * `config.published` names a version and carries no values. A version that is already
 * applied needs nothing; otherwise the service synchronizes, and a failure is thrown so
 * the broker redelivers the event.
 */
export const onConfigPublished: EventHandler = async (envelope) => {
  const announced = Number((envelope.payload as { version_no?: unknown }).version_no);
  if (!Number.isSafeInteger(announced) || announced < 1) return;
  if ((await syncState()).appliedVersionNo >= announced) return;
  const outcome = await synchronizeConfig();
  if (!outcome.ok) throw new Error(`configuration synchronization failed: ${outcome.code}`);
  if ((await syncState()).appliedVersionNo < announced) throw new Error("config-service does not serve the announced version yet");
};

/**
 * Synchronization and outage policy (Decision D-157). The age is measured from the last
 * successful validated synchronization — a comparison that found the applied version still
 * current counts — and never from a publication time. The state is in the database, so it
 * survives a restart.
 */
export const SYNC_POLICY = { reconcileSeconds: 60, alertSeconds: 300, blockSeconds: 900 } as const;
export type Staleness = "fresh" | "alert" | "blocked";

/** `null` age means no synchronization ever succeeded. */
export function stalenessOf(ageSeconds: number | null): Staleness {
  if (ageSeconds === null || ageSeconds >= SYNC_POLICY.blockSeconds) return "blocked";
  return ageSeconds >= SYNC_POLICY.alertSeconds ? "alert" : "fresh";
}

export async function syncAgeSeconds(db?: PoolClient): Promise<number | null> {
  const row = (await query<{ age: string | null }>(
    "SELECT EXTRACT(EPOCH FROM clock_timestamp() - last_synced_at)::text AS age FROM config_sync_state", [], db,
  ))[0];
  return row.age === null ? null : Number(row.age);
}

/**
 * Guards the operations D-157 stops during a long outage: publishing a new opportunity and
 * activating a competition. Everything already bound keeps running on its bound rules.
 */
export async function requireSynchronizedConfig(db?: PoolClient): Promise<void> {
  if (stalenessOf(await syncAgeSeconds(db)) === "blocked") {
    throw unavailable("CONFIGURATION_STALE", "Configuration has not been synchronized recently enough for this operation");
  }
}

export type StalenessAlert = { event: "config.sync_stale" | "config.sync_blocked" | "config.sync_recovered"; ageSeconds: number | null; appliedVersionNo: number };

/**
 * Decides, once per outage and per level, that operators must be told. Each alert is written
 * to the outbox in the same transaction as its marker, so it is neither lost nor repeated.
 * Delivery to people is done by the notification integration that consumes these events.
 */
export async function evaluateStaleness(enqueue: (db: PoolClient, alert: StalenessAlert) => Promise<void>): Promise<StalenessAlert[]> {
  return withTransaction(async (db: PoolClient) => {
    const row = (await query<{ age: string | null; applied_version_no: string; stale_alerted_at: Date | null; blocked_alerted_at: Date | null }>(
      `SELECT EXTRACT(EPOCH FROM clock_timestamp() - last_synced_at)::text AS age, applied_version_no, stale_alerted_at, blocked_alerted_at
         FROM config_sync_state FOR UPDATE`, [], db,
    ))[0];
    const ageSeconds = row.age === null ? null : Number(row.age);
    const level = stalenessOf(ageSeconds);
    const appliedVersionNo = Number(row.applied_version_no);
    const alerts: StalenessAlert[] = [];
    if (level !== "fresh" && !row.stale_alerted_at) {
      alerts.push({ event: "config.sync_stale", ageSeconds, appliedVersionNo });
      await db.query("UPDATE config_sync_state SET stale_alerted_at = clock_timestamp()");
    }
    if (level === "blocked" && !row.blocked_alerted_at) {
      alerts.push({ event: "config.sync_blocked", ageSeconds, appliedVersionNo });
      await db.query("UPDATE config_sync_state SET blocked_alerted_at = clock_timestamp()");
    }
    if (level === "fresh" && (row.stale_alerted_at || row.blocked_alerted_at)) {
      alerts.push({ event: "config.sync_recovered", ageSeconds, appliedVersionNo });
      await db.query("UPDATE config_sync_state SET stale_alerted_at = NULL, blocked_alerted_at = NULL");
    }
    for (const alert of alerts) await enqueue(db, alert);
    return alerts;
  });
}

/** Seconds between reconciliations: 60 (Decision D-157) unless the deployment sets another whole number. */
export function reconcileSeconds(): number {
  const n = Number(process.env.CONFIG_RECONCILE_SECONDS);
  return Number.isInteger(n) && n > 0 ? n : SYNC_POLICY.reconcileSeconds;
}
