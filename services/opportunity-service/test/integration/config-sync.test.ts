import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { test } from "../harness";
import { query } from "../../src/infra/db";
import { readConfig, requireConfig } from "../../src/infra/config";
import {
  applySnapshot, ConfigSyncUnavailable, evaluateStaleness, onConfigPublished, parseSnapshot, reconcileSeconds, requireSynchronizedConfig,
  setConfigSource, stalenessOf, synchronizeConfig, SYNC_POLICY, syncAgeSeconds, syncState,
  type ConfigSnapshot,
} from "../../src/infra/config-sync";
import { resetConfigSync } from "./helpers";

const A = "publishing.min_start_lead_hours";
const B = "publishing.daily_limit";
const snapshot = (versionNo: number, entries: Record<string, unknown>): ConfigSnapshot => ({
  configVersionId: randomUUID(), versionNo, entries: Object.entries(entries).map(([settingKey, value]) => ({ settingKey, value })),
});
const event = (versionNo: number, id = randomUUID()) => ({
  event_id: id, event_type: "config.published", schema_version: 1, occurred_at: new Date().toISOString(),
  aggregate_id: randomUUID(), payload: { version_no: versionNo }, headers: {},
}) as never;

/** A stand-in for config-service: serves `current`, can be switched off, counts calls. */
function fakeSource(initial: ConfigSnapshot | null) {
  const state = { current: initial, down: false, fetches: 0, acks: [] as number[] };
  setConfigSource({
    async fetchCurrent() {
      state.fetches += 1;
      if (state.down) throw new ConfigSyncUnavailable("CONFIG_SERVICE_UNAVAILABLE", "down");
      return state.current ?? { configVersionId: null, versionNo: 0, entries: [] };
    },
    async acknowledge(v) {
      if (state.down) throw new ConfigSyncUnavailable("CONFIG_SERVICE_UNAVAILABLE", "down");
      state.acks.push(v.versionNo);
    },
  });
  return state;
}
const model = async () =>
  Object.fromEntries((await query<{ setting_key: string; value: unknown; config_version_id: string }>("SELECT setting_key, value, config_version_id FROM config_local_read_model ORDER BY setting_key")).map((r) => [r.setting_key, [r.value, r.config_version_id]]));

test("config sync: nothing published leaves the model empty and required settings unavailable", async () => {
  await resetConfigSync();
  fakeSource(null);
  assert.deepEqual(await synchronizeConfig(), { ok: true, result: "unchanged", versionNo: 0 });
  assert.equal((await syncState()).appliedVersionNo, 0);
  assert.equal(await readConfig(A), null);
  await assert.rejects(requireConfig(A), (e: { code?: string; getStatus?: () => number }) => e.code === "CONFIGURATION_UNAVAILABLE" && e.getStatus?.() === 503);
});

test("config sync: the first synchronization fills the model from the API, bound to the published version, and reports it", async () => {
  await resetConfigSync();
  const v1 = snapshot(1, { [A]: 4 });
  const source = fakeSource(v1);
  assert.deepEqual(await synchronizeConfig(), { ok: true, result: "applied", versionNo: 1 });
  assert.deepEqual(await model(), { [A]: [4, v1.configVersionId] });
  assert.deepEqual(await requireConfig(A), { value: 4, configVersionId: v1.configVersionId });
  const state = await syncState();
  assert.equal(state.appliedConfigVersionId, v1.configVersionId);
  assert.equal(state.lastError, null);
  assert.deepEqual(source.acks, [1]);
});

test("config sync: a newer version replaces the whole model; a setting it no longer holds is gone, not kept", async () => {
  await resetConfigSync();
  const source = fakeSource(snapshot(1, { [A]: 4, [B]: 5 }));
  await synchronizeConfig();
  const v2 = snapshot(2, { [A]: 6 });
  source.current = v2;
  assert.deepEqual(await synchronizeConfig(), { ok: true, result: "applied", versionNo: 2 });
  assert.deepEqual(await model(), { [A]: [6, v2.configVersionId] });
});

test("config sync: duplicate events and repeated synchronization change nothing", async () => {
  await resetConfigSync();
  const v1 = snapshot(1, { [A]: 4 });
  const source = fakeSource(v1);
  await onConfigPublished(event(1));
  const before = await model();
  const fetches = source.fetches;
  await onConfigPublished(event(1));
  await onConfigPublished(event(1));
  assert.equal(source.fetches, fetches, "an already applied version needs no call");
  assert.deepEqual(await synchronizeConfig(), { ok: true, result: "unchanged", versionNo: 1 });
  assert.deepEqual(await model(), before);
});

test("config sync: out-of-order events never move the applied version backwards", async () => {
  await resetConfigSync();
  const v3 = snapshot(3, { [A]: 8 });
  const source = fakeSource(v3);
  await onConfigPublished(event(3));
  await onConfigPublished(event(2));
  await onConfigPublished(event(1));
  assert.equal((await syncState()).appliedVersionNo, 3);
  // A source that answers with an older snapshot is ignored and recorded.
  source.current = snapshot(2, { [A]: 6 });
  assert.deepEqual(await synchronizeConfig(), { ok: true, result: "ignored_older", versionNo: 2 });
  assert.deepEqual(await model(), { [A]: [8, v3.configVersionId] });
  assert.equal((await syncState()).lastError, "source_behind_applied_version");
  assert.equal(await applySnapshot(snapshot(1, { [A]: 1 })), "ignored_older");
  assert.deepEqual(await model(), { [A]: [8, v3.configVersionId] });
});

test("config sync: the applied version number under another version id is refused and changes nothing", async () => {
  await resetConfigSync();
  const v2 = snapshot(2, { [A]: 8 });
  const source = fakeSource(v2);
  await synchronizeConfig();
  source.current = snapshot(2, { [A]: 99 });
  assert.deepEqual(await synchronizeConfig(), { ok: false, code: "CONFIG_VERSION_IDENTITY_CONFLICT" });
  assert.deepEqual(await model(), { [A]: [8, v2.configVersionId] });
  const state = await syncState();
  assert.equal(state.appliedConfigVersionId, v2.configVersionId);
  assert.equal(state.lastError, "version_identity_conflict");
  assert.deepEqual(source.acks, [2]);
  // The right source again: the conflict clears.
  source.current = v2;
  assert.deepEqual(await synchronizeConfig(), { ok: true, result: "unchanged", versionNo: 2 });
  assert.equal((await syncState()).lastError, null);
});

test("config sync: an event for a version the API does not serve yet fails so the broker redelivers it", async () => {
  await resetConfigSync();
  const source = fakeSource(snapshot(1, { [A]: 4 }));
  await assert.rejects(onConfigPublished(event(2)), /does not serve the announced version/);
  assert.equal((await syncState()).appliedVersionNo, 1);
  source.current = snapshot(2, { [A]: 6 });
  await onConfigPublished(event(2));
  assert.equal((await syncState()).appliedVersionNo, 2);
});

test("config sync: a missed event is recovered by reconciliation", async () => {
  await resetConfigSync();
  const source = fakeSource(snapshot(1, { [A]: 4 }));
  await synchronizeConfig();
  const v2 = snapshot(2, { [A]: 6 });
  source.current = v2; // published; its event never arrives
  assert.deepEqual(await synchronizeConfig(), { ok: true, result: "applied", versionNo: 2 });
  assert.deepEqual(await model(), { [A]: [6, v2.configVersionId] });
});

test("config sync: during a config-service outage the applied version stays in use and nothing is invented", async () => {
  await resetConfigSync();
  const v1 = snapshot(1, { [A]: 4 });
  const source = fakeSource(v1);
  await synchronizeConfig();
  source.down = true;
  assert.deepEqual(await synchronizeConfig(), { ok: false, code: "CONFIG_SERVICE_UNAVAILABLE" });
  await assert.rejects(onConfigPublished(event(2)), /CONFIG_SERVICE_UNAVAILABLE/);
  const state = await syncState();
  assert.equal(state.appliedVersionNo, 1);
  assert.equal(state.lastError, "CONFIG_SERVICE_UNAVAILABLE");
  assert.deepEqual(await model(), { [A]: [4, v1.configVersionId] });
  await assert.rejects(requireConfig(B), (e: { code?: string }) => e.code === "CONFIGURATION_UNAVAILABLE");
  source.down = false;
  source.current = snapshot(2, { [A]: 6, [B]: 5 });
  assert.equal((await synchronizeConfig()).ok, true);
  assert.equal((await syncState()).lastError, null);
  assert.equal((await requireConfig<number>(B)).value, 5);
});

test("config sync: an outage before the first synchronization leaves every setting unavailable", async () => {
  await resetConfigSync();
  const source = fakeSource(snapshot(1, { [A]: 4 }));
  source.down = true;
  assert.equal((await synchronizeConfig()).ok, false);
  assert.deepEqual(await model(), {});
  await assert.rejects(requireConfig(A), (e: { code?: string }) => e.code === "CONFIGURATION_UNAVAILABLE");
});

test("config sync: after a restart the applied version is still there and synchronization resumes from it", async () => {
  await resetConfigSync();
  const v1 = snapshot(1, { [A]: 4 });
  fakeSource(v1);
  await synchronizeConfig();
  // A new process has no memory: only the database state and a fresh source remain.
  const restarted = fakeSource(v1);
  assert.equal((await syncState()).appliedVersionNo, 1);
  assert.deepEqual(await synchronizeConfig(), { ok: true, result: "unchanged", versionNo: 1 });
  assert.deepEqual(await model(), { [A]: [4, v1.configVersionId] });
  assert.equal(restarted.fetches, 1);
});

test("config sync: concurrent synchronizations of the same version apply it once", async () => {
  await resetConfigSync();
  const v1 = snapshot(1, { [A]: 4, [B]: 5 });
  fakeSource(v1);
  const results = await Promise.all([1, 2, 3, 4, 5].map(() => synchronizeConfig()));
  assert.equal(results.filter((r) => r.ok && r.result === "applied").length, 1);
  assert.equal(results.filter((r) => r.ok && r.result === "unchanged").length, 4);
  assert.equal(Object.keys(await model()).length, 2);
});

test("config sync: a malformed snapshot is refused whole", async () => {
  const id = randomUUID();
  for (const bad of [
    null, {}, { configVersionId: id, versionNo: 1 }, { configVersionId: "x", versionNo: 1, entries: [] },
    { configVersionId: id, versionNo: 1.5, entries: [] }, { configVersionId: id, versionNo: 0, entries: [] },
    { configVersionId: null, versionNo: 0, entries: [{ settingKey: A, value: 1 }] },
    { configVersionId: id, versionNo: 1, entries: [{ settingKey: A, value: null }] },
    { configVersionId: id, versionNo: 1, entries: [{ settingKey: A, value: 1 }, { settingKey: A, value: 2 }] },
  ]) {
    assert.throws(() => parseSnapshot(bad), (e: { code?: string }) => e.code === "CONFIG_SNAPSHOT_INVALID", JSON.stringify(bad));
  }
  assert.equal(parseSnapshot({ configVersionId: id, versionNo: 2, entries: [{ settingKey: A, value: 1 }] }).versionNo, 2);
});

test("config sync: without a configured credential the service does not synchronize", async () => {
  await resetConfigSync();
  setConfigSource(null);
  for (const k of ["CONFIG_SERVICE_URL", "CONFIG_READ_TOKEN_URL", "CONFIG_READ_CLIENT_ID", "CONFIG_READ_CLIENT_SECRET_FILE"]) delete process.env[k];
  assert.deepEqual(await synchronizeConfig(), { ok: false, code: "CONFIG_SYNC_UNCONFIGURED" });
  process.env.CONFIG_SERVICE_URL = "http://127.0.0.1:1";
  assert.deepEqual(await synchronizeConfig(), { ok: false, code: "CONFIG_SYNC_UNCONFIGURED" });
  delete process.env.CONFIG_SERVICE_URL;
  assert.deepEqual(await model(), {});
});

test("config sync: an opportunity that is already Active keeps the version and values it was bound to", async () => {
  const { approveOpportunity } = await import("../../src/opportunity/review");
  const { runActivation } = await import("../../src/opportunity/lifecycle");
  const { ACTIVATE_JOB } = await import("../../src/opportunity/store");
  const h = await import("./helpers");
  await h.resetDb();
  await resetConfigSync();
  // The whole configuration arrives through synchronization, as one published version.
  const v1 = snapshot(1, { ...h.DEFAULT_CONFIG, "competition.rule_version": "rules-1" });
  const source = fakeSource(v1);
  await synchronizeConfig();
  const id = await h.pendingOpportunity(h.actor());
  await approveOpportunity(id, "approver-1", null);
  await h.shiftSchedule(id, -1000, 3_600_000);
  await runActivation(await h.lease(ACTIVATE_JOB, id), "w1");
  const bound = async () =>
    (await query<{ rule_version: string; bound_config_version_id: string; published_parameters: unknown }>(
      "SELECT rule_version, bound_config_version_id, published_parameters FROM opportunity WHERE opportunity_id = $1", [id],
    ))[0];
  const before = await bound();
  assert.equal(before.bound_config_version_id, v1.configVersionId);
  assert.equal(before.rule_version, "rules-1");

  source.current = snapshot(2, { ...h.DEFAULT_CONFIG, "competition.rule_version": "rules-2", "publishing.min_start_lead_hours": 9 });
  assert.deepEqual(await synchronizeConfig(), { ok: true, result: "applied", versionNo: 2 });
  assert.equal((await requireConfig<string>("competition.rule_version")).value, "rules-2");
  assert.deepEqual(await bound(), before);
});

// ---------------------------------------------------------------- Decision D-157: outage policy

const backdate = (seconds: number) =>
  query("UPDATE config_sync_state SET last_synced_at = clock_timestamp() - make_interval(secs => $1)", [seconds]);
const collect = async () => {
  const seen: string[] = [];
  await evaluateStaleness(async (_db, alert) => { seen.push(alert.event); });
  return seen;
};

test("sync policy: 60 s reconciliation, alert at exactly 300 s, block at exactly 900 s", async () => {
  assert.deepEqual(SYNC_POLICY, { reconcileSeconds: 60, alertSeconds: 300, blockSeconds: 900 });
  delete process.env.CONFIG_RECONCILE_SECONDS;
  assert.equal(reconcileSeconds(), 60);
  assert.deepEqual([0, 299.999, 300, 300.001, 899.999, 900, 900.001, 86_400].map(stalenessOf),
    ["fresh", "fresh", "alert", "alert", "alert", "blocked", "blocked", "blocked"]);
  assert.equal(stalenessOf(null), "blocked"); // never synchronized: fail closed
});

test("sync policy: the age runs from the last successful synchronization and a verification of the current version resets it", async () => {
  await resetConfigSync();
  const v1 = snapshot(1, { [A]: 4 });
  const source = fakeSource(v1);
  assert.equal(await syncAgeSeconds(), null);
  await synchronizeConfig();
  await backdate(800);
  assert.ok((await syncAgeSeconds())! >= 800);
  // Nothing new was published: the comparison alone is a successful validated synchronization.
  assert.deepEqual(await synchronizeConfig(), { ok: true, result: "unchanged", versionNo: 1 });
  assert.ok((await syncAgeSeconds())! < 30);
  // A failed attempt does not reset it.
  await backdate(400);
  source.down = true;
  await synchronizeConfig();
  assert.ok((await syncAgeSeconds())! >= 400);
});

test("sync policy: one alert at 300 s, one at 900 s, none repeated, recovery announced after the latest version is applied", async () => {
  await resetConfigSync();
  const source = fakeSource(snapshot(1, { [A]: 4 }));
  await synchronizeConfig();
  source.down = true;
  await backdate(290);
  assert.deepEqual(await collect(), []);
  await backdate(301);
  assert.deepEqual(await collect(), ["config.sync_stale"]);
  assert.deepEqual(await collect(), []);
  await backdate(890);
  assert.deepEqual(await collect(), []);
  await backdate(901);
  assert.deepEqual(await collect(), ["config.sync_blocked"]);
  // A restarted process has only the database: the alerts are not sent again.
  fakeSource(null).down = true;
  assert.deepEqual(await collect(), []);
  await assert.rejects(requireSynchronizedConfig(), (e: { code?: string }) => e.code === "CONFIGURATION_STALE");

  // Recovery: versions published during the outage were missed; the latest one is applied first.
  const v3 = snapshot(3, { [A]: 9 });
  fakeSource(v3);
  assert.deepEqual(await synchronizeConfig(), { ok: true, result: "applied", versionNo: 3 });
  assert.deepEqual(await model(), { [A]: [9, v3.configVersionId] });
  assert.deepEqual(await collect(), ["config.sync_recovered"]);
  assert.deepEqual(await collect(), []);
  await requireSynchronizedConfig();
});

test("sync policy: a prolonged outage that starts past both thresholds raises both alerts once", async () => {
  await resetConfigSync();
  fakeSource(snapshot(1, { [A]: 4 }));
  await synchronizeConfig();
  await backdate(7200);
  assert.deepEqual(await collect(), ["config.sync_stale", "config.sync_blocked"]);
  assert.deepEqual(await collect(), []);
});

test("sync policy: operations are allowed just under 900 s and refused from 900 s; never synchronized is refused", async () => {
  await resetConfigSync();
  await assert.rejects(requireSynchronizedConfig(), (e: { code?: string }) => e.code === "CONFIGURATION_STALE");
  fakeSource(snapshot(1, { [A]: 4 }));
  await synchronizeConfig();
  await backdate(895);
  await requireSynchronizedConfig();
  await backdate(900);
  await assert.rejects(requireSynchronizedConfig(), (e: { code?: string; getStatus?: () => number }) => e.code === "CONFIGURATION_STALE" && e.getStatus?.() === 503);
  // The applied values stay readable: bound rules and existing obligations keep working.
  assert.equal((await requireConfig<number>(A)).value, 4);
});
