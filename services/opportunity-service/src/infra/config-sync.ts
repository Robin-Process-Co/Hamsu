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
export const CONSUMER_SERVICE = "opportunity-service";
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
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: clientId, client_secret: secret, scope: "hamsu-config-read" }),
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

/** `nothing_published`: the source answered, but no version exists yet; that is not a successful synchronization. */
export type ApplyResult = "applied" | "unchanged" | "nothing_published" | "ignored_older" | "conflicting_identity";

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
    if (snapshot.versionNo === 0) {
      // Nothing was ever published. Reaching the source is not a synchronization (D-157): the
      // service stays blocked until version 1 is applied, so `last_synced_at` is left as it is.
      await db.query("UPDATE config_sync_state SET last_attempt_at = clock_timestamp(), last_error = 'nothing_published'");
      return "nothing_published";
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

/**
 * The operations this service refuses from 900 s (Decision D-157), named in every blocked
 * alert. Both are guarded by `requireSynchronizedConfig`: review approval, which publishes,
 * and the activation job.
 */
export const RESTRICTED_OPERATIONS: readonly string[] = ["opportunity.publication", "competition.activation"];

export type StalenessAlert = {
  event: "config.sync_stale" | "config.sync_blocked" | "config.sync_recovered";
  /** Seconds since the last successful synchronization; null when none ever succeeded. */
  ageSeconds: number | null;
  appliedVersionNo: number;
  appliedConfigVersionId: string | null;
  /** When this outage was first reported. The same on every event of one outage, so it identifies the incident. */
  incidentStartedAt: string;
  observedAt: string;
  lastSyncedAt: string | null;
};

/** Version of the payload below, sent as the envelope's `schema_version`. Version 1 carried only `service`, `age_seconds` and `applied_version_no`. */
export const SYNC_ALERT_SCHEMA_VERSION = 2;

/**
 * Payload of `config.sync_stale`, `config.sync_blocked` and `config.sync_recovered`
 * (CFG-operational-configuration.md §14). The events state facts about synchronization.
 * Choosing recipients and delivering a message belongs to the shared notification platform;
 * nothing here says that anybody was told.
 */
export function syncAlertPayload(alert: StalenessAlert): Record<string, unknown> {
  const incidentId = `config-sync:${CONSUMER_SERVICE}:${alert.incidentStartedAt}`;
  const failing = alert.event !== "config.sync_recovered";
  const recoveredAt = failing ? null : alert.lastSyncedAt;
  const restricted = alert.event === "config.sync_blocked" ? [...RESTRICTED_OPERATIONS] : [];
  return {
    // Version 1 fields, unchanged.
    service: CONSUMER_SERVICE,
    age_seconds: alert.ageSeconds,
    applied_version_no: alert.appliedVersionNo,
    // Correlation and deduplication: one incident per outage, one event of each type per incident.
    incident_id: incidentId,
    dedupe_key: `${incidentId}:${alert.event}`,
    affected_service: CONSUMER_SERVICE,
    severity: alert.event === "config.sync_blocked" ? "critical" : failing ? "warning" : "info",
    applied_config_version_id: alert.appliedConfigVersionId,
    incident_started_at: alert.incidentStartedAt,
    observed_at: alert.observedAt,
    // The failure: since the last successful synchronization. Null duration means none ever succeeded.
    failure_started_at: failing ? alert.lastSyncedAt : null,
    failure_duration_seconds: failing && alert.ageSeconds !== null ? Math.floor(alert.ageSeconds) : null,
    // What this service itself refuses now (Decision D-157). A reader needs no knowledge of the service to tell.
    restriction_active: restricted.length > 0,
    restricted_operations: restricted,
    // Recovery: the synchronization that ended the outage, and how long the incident was open.
    recovered_at: recoveredAt,
    incident_duration_seconds: recoveredAt === null ? null : Math.max(0, Math.floor((Date.parse(recoveredAt) - Date.parse(alert.incidentStartedAt)) / 1000)),
    thresholds: { reconcile_seconds: SYNC_POLICY.reconcileSeconds, alert_seconds: SYNC_POLICY.alertSeconds, restriction_seconds: SYNC_POLICY.blockSeconds },
  };
}

/**
 * Decides, once per outage and per level, that operators must be told. Each alert is written
 * to the outbox in the same transaction as its marker, so it is neither lost nor repeated.
 * Delivery to people is done by the notification integration that consumes these events.
 */
export async function evaluateStaleness(enqueue: (db: PoolClient, alert: StalenessAlert) => Promise<void>): Promise<StalenessAlert[]> {
  return withTransaction(async (db: PoolClient) => {
    const row = (await query<{
      now: Date; age: string | null; applied_version_no: string; applied_config_version_id: string | null;
      last_synced_at: Date | null; stale_alerted_at: Date | null; blocked_alerted_at: Date | null;
    }>(
      `SELECT date_trunc('milliseconds', clock_timestamp()) AS now, EXTRACT(EPOCH FROM clock_timestamp() - last_synced_at)::text AS age,
              applied_version_no, applied_config_version_id, last_synced_at, stale_alerted_at, blocked_alerted_at
         FROM config_sync_state FOR UPDATE`, [], db,
    ))[0];
    const ageSeconds = row.age === null ? null : Number(row.age);
    const level = stalenessOf(ageSeconds);
    const appliedVersionNo = Number(row.applied_version_no);
    const alerts: StalenessAlert[] = [];
    // The first marker of the outage is the incident's identity until recovery clears it.
    const facts = {
      ageSeconds, appliedVersionNo, appliedConfigVersionId: row.applied_config_version_id,
      incidentStartedAt: (row.stale_alerted_at ?? row.blocked_alerted_at ?? row.now).toISOString(),
      observedAt: row.now.toISOString(), lastSyncedAt: row.last_synced_at ? row.last_synced_at.toISOString() : null,
    };
    if (level !== "fresh" && !row.stale_alerted_at) {
      alerts.push({ event: "config.sync_stale", ...facts });
      await db.query("UPDATE config_sync_state SET stale_alerted_at = $1", [row.now]);
    }
    if (level === "blocked" && !row.blocked_alerted_at) {
      alerts.push({ event: "config.sync_blocked", ...facts });
      await db.query("UPDATE config_sync_state SET blocked_alerted_at = $1", [row.now]);
    }
    if (level === "fresh" && (row.stale_alerted_at || row.blocked_alerted_at)) {
      alerts.push({ event: "config.sync_recovered", ...facts });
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
