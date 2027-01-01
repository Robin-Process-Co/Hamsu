import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { test } from "../harness";
import { query } from "../../src/infra/db";
import { acknowledge, consumerStatus, currentSnapshot, getVersion, listVersions, publicationOutcome, publish, validateChanges } from "../../src/config/store";

async function reset(): Promise<void> {
  // TRUNCATE is not a row delete, so the immutability triggers do not block test cleanup.
  await query("TRUNCATE consumer_sync_status, published_config_entry, published_config_version, outbox_message, operator_token_use CASCADE");
}
const change = (settingKey: string, value: unknown, extra: Record<string, unknown> = {}) => ({ settingKey, value, draftId: randomUUID(), authorId: "author-1", approverId: "approver-1", ...extra });
const code = async (p: Promise<unknown>) => p.then(() => "ok", (e) => (typeof e.getStatus === "function" ? `${e.getStatus()} ${e.code}` : `ERR ${e.message}`));
const first = () => publish({ publicationId: randomUUID(), expectedVersionNo: 0, changes: [change("fees.tariff_model", "fixed"), change("fees.fixed_percent", "1.0"), change("publishing.min_start_lead_hours", 4)] }, "publisher-1");

test("publish: the first version is a complete snapshot, becomes current and writes one event without values", async () => {
  await reset();
  assert.equal((await currentSnapshot()).versionNo, 0);
  const v = await first();
  assert.equal(v.versionNo, 1);
  assert.equal(v.replayed, false);
  const current = await currentSnapshot();
  assert.equal(current.configVersionId, v.configVersionId);
  assert.deepEqual(current.entries, [
    { settingKey: "fees.fixed_percent", value: "1.0" }, { settingKey: "fees.tariff_model", value: "fixed" }, { settingKey: "publishing.min_start_lead_hours", value: "4" },
  ]);
  const events = await query<{ event_type: string; aggregate_id: string; payload: Record<string, unknown>; headers: { actor_id: string } }>("SELECT event_type, aggregate_id, payload, headers FROM outbox_message");
  assert.equal(events.length, 1);
  assert.equal(events[0].event_type, "config.published");
  assert.equal(events[0].aggregate_id, v.configVersionId);
  assert.deepEqual(Object.keys(events[0].payload).sort(), ["config_version_id", "published_at", "version_no"]);
  assert.equal(events[0].headers.actor_id, "publisher-1");
});

test("publish: a later version carries unchanged settings forward and records previous values", async () => {
  await reset();
  await first();
  const v2 = await publish({ publicationId: randomUUID(), expectedVersionNo: 1, changes: [change("publishing.min_start_lead_hours", 6)] }, "publisher-2");
  assert.equal(v2.versionNo, 2);
  assert.deepEqual(v2.changedKeys, [{ settingKey: "publishing.min_start_lead_hours", previous: "4", value: "6" }]);
  assert.equal((await currentSnapshot()).entries.length, 3);
  const old = await getVersion(1);
  assert.equal(old.isCurrent, false);
  assert.equal(old.entries.find((e) => e.settingKey === "publishing.min_start_lead_hours")!.value, "4");
  assert.deepEqual((await listVersions(10)).map((x) => [x.versionNo, x.isCurrent]), [[2, true], [1, false]]);
  assert.equal((await query("SELECT 1 FROM published_config_version WHERE is_current")).length, 1);
});

test("publish D-278: a retention period is published with its history and reaches no service", async () => {
  await reset();
  await first();
  const v = await publish({ publicationId: randomUUID(), expectedVersionNo: 1, changes: [change("retention.financial_months", 120)] }, "p");
  assert.deepEqual(v.changedKeys, [{ settingKey: "retention.financial_months", previous: null, value: 120 }]);
  assert.equal((await currentSnapshot()).entries.find((e) => e.settingKey === "retention.financial_months")!.value, 120);
  for (const consumer of ["opportunity-service", "competition-service"] as const) {
    assert.equal((await currentSnapshot(consumer)).entries.some((e) => e.settingKey.startsWith("retention.")), false, consumer);
  }
});

test("publish: restoring an earlier value is a new version, never an edit", async () => {
  await reset();
  await first();
  await publish({ publicationId: randomUUID(), expectedVersionNo: 1, changes: [change("publishing.min_start_lead_hours", 6)] }, "p");
  const v3 = await publish({ publicationId: randomUUID(), expectedVersionNo: 2, changes: [change("publishing.min_start_lead_hours", 4)] }, "p");
  assert.equal(v3.versionNo, 3);
  assert.equal((await getVersion(2)).entries.find((e) => e.settingKey === "publishing.min_start_lead_hours")!.value, "6");
});

test("publish: repeating a publication id returns the same version; reusing it for other changes is refused", async () => {
  await reset();
  const id = randomUUID();
  const body = { publicationId: id, expectedVersionNo: 0, changes: [change("publishing.min_start_lead_hours", "4")] };
  const a = await publish(body, "p");
  const b = await publish(body, "p");
  assert.equal(b.replayed, true);
  assert.equal(b.configVersionId, a.configVersionId);
  assert.equal((await query("SELECT 1 FROM published_config_version")).length, 1);
  assert.equal((await query("SELECT 1 FROM outbox_message")).length, 1);
  assert.equal(await code(publish({ publicationId: id, expectedVersionNo: 1, changes: [change("publishing.min_start_lead_hours", "6")] }, "p")), "409 PUBLICATION_ID_REUSED");
});

test("publish: weekly hours keep their meaning in the database, so a repeated publication is recognised and an unchanged week is refused", async () => {
  await reset();
  const id = randomUUID();
  const day = { open: "08:00", close: "20:00" };
  const week = { saturday: day, sunday: day, monday: day, tuesday: day, wednesday: day, thursday: day, friday: null };
  const hours = change("competition.operating_hours_weekly", week);
  const body = {
    publicationId: id, expectedVersionNo: 0,
    changes: [change("publishing.platform_timezone", "Asia/Tehran"), change("policy.min_duration_minutes", 240), change("policy.max_duration_minutes", 1440), hours],
  };
  await publish(body, "p");
  const stored = (await currentSnapshot()).entries.find((e) => e.settingKey === hours.settingKey)!.value as object;
  assert.deepEqual(stored, week);
  assert.notDeepEqual(Object.keys(stored), Object.keys(week), "the database returns the days in another order");
  assert.equal((await publish(body, "p")).replayed, true);
  assert.equal(await code(publish({ publicationId: randomUUID(), expectedVersionNo: 1, changes: [hours] }, "p")), "422 NO_CHANGE");
  const friday = change(hours.settingKey, { ...week, friday: day });
  assert.equal(await code(publish({ publicationId: id, expectedVersionNo: 1, changes: [...body.changes.slice(0, 3), friday] }, "p")), "409 PUBLICATION_ID_REUSED");
  assert.equal((await publish({ publicationId: randomUUID(), expectedVersionNo: 1, changes: [friday] }, "p")).versionNo, 2);
});

test("publication outcome: an id that published answers with its version; a refused or unused id answers that nothing carries it", async () => {
  await reset();
  const id = randomUUID();
  const done = await publish({ publicationId: id, expectedVersionNo: 0, changes: [change("publishing.min_start_lead_hours", "4")] }, "p");
  assert.deepEqual(await publicationOutcome(id), { configVersionId: done.configVersionId, versionNo: 1, publishedAt: done.publishedAt, publishedBy: "p" });
  assert.equal(await publicationOutcome(randomUUID()), null);
  // A refused publication leaves nothing under its id.
  const refused = randomUUID();
  assert.equal(await code(publish({ publicationId: refused, expectedVersionNo: 0, changes: [change("publishing.min_start_lead_hours", "6")] }, "p")), "409 CONFIG_VERSION_CONFLICT");
  assert.equal(await publicationOutcome(refused), null);
  assert.equal(await code(publicationOutcome("not-an-id")), "400 VALIDATION_FAILED");
  // Tiered cannot be published while its prerequisites are not recorded, with a complete schedule too.
  const tiered = [change("fees.tariff_model", "tiered"), change("fees.tiered_window_days", 30),
    change("fees.tiered_schedule", [{ upTo: "1000000", percent: "1.0" }, { upTo: null, percent: "0.5" }])];
  const answer = await publish({ publicationId: randomUUID(), expectedVersionNo: 1, changes: tiered }, "p").then(() => null, (e: { getResponse(): { code: string; details?: { problems?: Array<{ code: string }> } } }) => e.getResponse());
  assert.equal(answer?.code, "CONFIG_SNAPSHOT_INVALID");
  assert.deepEqual(answer?.details?.problems?.map((x) => x.code), ["TIERED_NOT_AVAILABLE"]);
  assert.equal((await query("SELECT 1 FROM published_config_version")).length, 1);
});

test("publish: a publication built on a superseded version is refused and writes nothing", async () => {
  await reset();
  await first();
  assert.equal(await code(publish({ publicationId: randomUUID(), expectedVersionNo: 0, changes: [change("publishing.daily_limit", 5)] }, "p")), "409 CONFIG_VERSION_CONFLICT");
  assert.equal((await currentSnapshot()).versionNo, 1);
});

test("publish: of concurrent publications on the same base exactly one succeeds", async () => {
  await reset();
  await first();
  const attempts = await Promise.all(
    [5, 6, 7, 8, 9, 10].map((hours) =>
      code(publish({ publicationId: randomUUID(), expectedVersionNo: 1, changes: [change("allocation.response_deadline_hours", hours)] }, `p-${hours}`))),
  );
  assert.equal(attempts.filter((x) => x === "ok").length, 1);
  assert.equal(attempts.filter((x) => x === "409 CONFIG_VERSION_CONFLICT").length, 5);
  assert.deepEqual((await query<{ version_no: string }>("SELECT version_no FROM published_config_version ORDER BY version_no")).map((r) => Number(r.version_no)), [1, 2]);
  assert.equal((await query("SELECT 1 FROM outbox_message")).length, 2);
});

test("publish: self-approval, a non-IRR currency, inconsistent settings, an unknown setting, an invalid value and a missing dependency are refused", async () => {
  await reset();
  const p = (changes: unknown[]) => code(publish({ publicationId: randomUUID(), expectedVersionNo: 0, changes }, "p"));
  assert.equal(await p([change("fees.tariff_model", "fixed", { approverId: "author-1" })]), "403 SELF_APPROVAL_REJECTED");
  assert.equal(await p([change("fees.tariff_model", "fixed", { approverId: "" })]), "400 VALIDATION_FAILED");
  // Decision D-158: IRR only; a non-IRR currency cannot be published in this phase.
  assert.equal(await p([change("publishing.currency_allowlist", ["IRR", "USD"])]), "422 CONFIG_VALUE_INVALID");
  // Cross-setting rules of the resulting snapshot.
  assert.equal(await p([change("policy.min_duration_minutes", 1441), change("policy.max_duration_minutes", 1440)]), "422 CONFIG_SNAPSHOT_INVALID");
  assert.equal(await p([change("policy.min_duration_minutes", 240)]), "422 CONFIG_DEPENDENCY_MISSING");
  assert.equal(await p([change("autobid.default_interval_seconds", 30), change("autobid.min_interval_seconds", 60)]), "422 CONFIG_SNAPSHOT_INVALID");
  // Decision D-159: Tiered cannot be selected without its schedule, and Fixed values do not stand in for it.
  assert.equal(await p([change("fees.tariff_model", "tiered"), change("fees.fixed_percent", "1.0")]), "422 CONFIG_SNAPSHOT_INVALID");
  assert.equal(await p([change("fees.tariff_model", "fixed")]), "422 CONFIG_SNAPSHOT_INVALID");
  assert.equal(await p([change("fees.tiered_volume_window", 30)]), "422 CONFIG_KEY_UNKNOWN");
  assert.equal(await p([change("fees.tariff_model", "flat")]), "422 CONFIG_VALUE_INVALID");
  assert.equal(await p([change("fees.fixed_percent", "1.0")]), "422 CONFIG_DEPENDENCY_MISSING");
  assert.equal(await p([change("fees.tariff_model", "fixed"), change("fees.tariff_model", "tiered")]), "422 DUPLICATE_SETTING");
  assert.equal(await p([]), "400 VALIDATION_FAILED");
  assert.equal((await query("SELECT 1 FROM published_config_version")).length, 0);
  assert.equal((await query("SELECT 1 FROM outbox_message")).length, 0);
  await first();
  assert.equal(await code(publish({ publicationId: randomUUID(), expectedVersionNo: 1, changes: [change("fees.tariff_model", "fixed")] }, "p")), "422 NO_CHANGE");
});

test("immutability: the database refuses edits and deletes of published versions and entries", async () => {
  await reset();
  const v = await first();
  const sql = (text: string) => code(query(text, [v.configVersionId]));
  assert.match(await sql("UPDATE published_config_entry SET value = '5'::jsonb WHERE config_version_id = $1"), /immutable/);
  assert.match(await sql("DELETE FROM published_config_entry WHERE config_version_id = $1"), /immutable/);
  assert.match(await sql("DELETE FROM published_config_version WHERE config_version_id = $1"), /never deleted/);
  assert.match(await sql("UPDATE published_config_version SET published_by_admin_actor_id = 'x' WHERE config_version_id = $1"), /immutable/);
  assert.match(await sql("UPDATE published_config_version SET changed_keys = '[]'::jsonb WHERE config_version_id = $1"), /immutable/);
  await publish({ publicationId: randomUUID(), expectedVersionNo: 1, changes: [change("allocation.signature_deadline_hours", 24)] }, "p");
  assert.match(await sql("UPDATE published_config_version SET is_current = TRUE WHERE config_version_id = $1"), /cannot become current again|duplicate key/);
});

test("sync: a consumer receives only its own settings; acknowledgements never move backwards", async () => {
  await reset();
  const v1 = await first();
  const opp = await currentSnapshot("opportunity-service");
  const comp = await currentSnapshot("competition-service");
  // Decision D-155: fee conditions are bound by opportunity-service at publication, so it reads them.
  assert.deepEqual(opp.entries.map((e) => e.settingKey), ["fees.fixed_percent", "fees.tariff_model", "publishing.min_start_lead_hours"]);
  assert.deepEqual(comp.entries.map((e) => e.settingKey), []);
  assert.equal(opp.versionNo, 1);
  const v2 = await publish({ publicationId: randomUUID(), expectedVersionNo: 1, changes: [change("allocation.response_deadline_hours", 24)] }, "p");
  await acknowledge("competition-service", { configVersionId: v2.configVersionId, versionNo: 2 });
  await acknowledge("competition-service", { configVersionId: v1.configVersionId, versionNo: 1 });
  const status = await consumerStatus();
  assert.equal(status.find((s) => s.consumer === "competition-service")!.appliedVersionNo, 2);
  assert.equal(status.find((s) => s.consumer === "opportunity-service")!.appliedVersionNo, null);
  assert.equal(await code(acknowledge("opportunity-service", { configVersionId: randomUUID(), versionNo: 9 })), "422 CONFIG_VERSION_UNKNOWN");
  assert.equal(await code(acknowledge("opportunity-service", { configVersionId: v1.configVersionId, versionNo: 2 })), "422 CONFIG_VERSION_UNKNOWN");
});

test("validate: reports each value and the dependencies of the resulting snapshot, and writes nothing", async () => {
  await reset();
  const r = await validateChanges([{ settingKey: "fees.fixed_percent", value: "1.0" }, { settingKey: "fees.tariff_model", value: "flat" }, { settingKey: "competition.rule_version", value: "competition-v1" }, { settingKey: "nope", value: 1 }]);
  assert.deepEqual(r.results.map((x) => [x.settingKey, x.ok, x.code ?? null]), [
    ["fees.fixed_percent", true, null], ["fees.tariff_model", false, "NOT_AN_ALLOWED_VALUE"], ["competition.rule_version", true, null], ["nope", false, "CONFIG_KEY_UNKNOWN"],
  ]);
  assert.deepEqual(r.missingDependencies, [{ key: "fees.fixed_percent", requires: "fees.tariff_model" }]);
  assert.equal(r.results[0].published, null);
  await first();
  assert.equal((await validateChanges([{ settingKey: "fees.fixed_percent", value: "2" }])).results[0].published, "1.0");
  await reset();
  assert.equal(r.currentVersionNo, 0);
  assert.equal((await query("SELECT 1 FROM published_config_version")).length, 0);
});

test("evidence D-160: a version records author, every editor, approver, publisher, approved revision, values and the action history", async () => {
  await reset();
  const history = [
    { action: "create", actorId: "author-1", at: "2026-12-24T08:00:00.000Z", revision: 1, value: "1.5" },
    { action: "edit", actorId: "editor-2", at: "2026-12-24T08:05:00.000Z", revision: 2, value: "1.0", previous: "1.5" },
    { action: "submit", actorId: "editor-2", at: "2026-12-24T08:06:00.000Z", revision: 2 },
    { action: "approve", actorId: "approver-1", at: "2026-12-24T08:10:00.000Z", revision: 2 },
  ];
  const v = await publish({
    publicationId: randomUUID(), expectedVersionNo: 0,
    changes: [
      change("fees.tariff_model", "fixed"),
      change("fees.fixed_percent", "1.0", { contributorIds: ["author-1", "editor-2"], draftRevision: 2, approvedAt: "2026-12-24T08:10:00.000Z", history }),
    ],
  }, "publisher-9");
  const stored = await getVersion(v.versionNo);
  const evidence = (stored!.approvalEvidence as Array<Record<string, unknown>>).find((e) => e.settingKey === "fees.fixed_percent")!;
  assert.deepEqual(
    [evidence.authorId, evidence.contributorIds, evidence.approverId, evidence.publisherId, evidence.draftRevision, evidence.approvedAt, evidence.previous, evidence.value],
    ["author-1", ["author-1", "editor-2"], "approver-1", "publisher-9", 2, "2026-12-24T08:10:00.000Z", null, "1.0"],
  );
  assert.deepEqual(evidence.history, history);
  assert.equal(stored!.publishedBy, "publisher-9");
  assert.ok(stored!.publishedAt);
  // The evidence is part of the immutable version.
  await assert.rejects(query("UPDATE published_config_version SET approval_evidence = '[]'::jsonb WHERE version_no = 1"));
});

test("evidence D-160: an approver who wrote or edited the draft is refused, whoever the first author was", async () => {
  await reset();
  const p = (extra: Record<string, unknown>) => code(publish({
    publicationId: randomUUID(), expectedVersionNo: 0, changes: [change("fees.tariff_model", "fixed"), change("fees.fixed_percent", "1.0", extra)],
  }, "p"));
  assert.equal(await p({ contributorIds: ["author-1", "approver-1"] }), "403 SELF_APPROVAL_REJECTED");
  assert.equal(await p({ contributorIds: ["author-1", "editor-2"], approverId: "editor-2" }), "403 SELF_APPROVAL_REJECTED");
  assert.equal(await p({ contributorIds: "editor-2" }), "400 VALIDATION_FAILED");
  assert.equal(await p({ draftRevision: 0 }), "400 VALIDATION_FAILED");
  assert.equal(await p({ history: [{ action: "edit", actorId: "", at: "x", revision: 1 }] }), "400 VALIDATION_FAILED");
  assert.equal((await query("SELECT 1 FROM published_config_version")).length, 0);
  assert.equal(await p({ contributorIds: ["author-1", "editor-2"] }), "ok");
});

test("publish D-193/D-199: the Super Admin publishes what only they wrote and approved; the version says so; nobody else does", async () => {
  await reset();
  const auth = (superAdmin: boolean) => ({
    tokenId: randomUUID(), tokenExpiresAt: Date.now() + 60_000, sessionId: "s", clientId: "c", permission: "config:publish", superAdmin, requestId: null,
  });
  const own = { authorId: "root", approverId: "root", contributorIds: ["root"] };
  const body = (extra: Record<string, unknown>) => ({
    publicationId: randomUUID(), expectedVersionNo: 0, changes: [change("fees.tariff_model", "fixed"), change("fees.fixed_percent", "1.0", extra)],
  });
  const refused = "403 SELF_APPROVAL_REJECTED";
  assert.equal(await code(publish(body(own), "root")), refused, "no proof of the caller");
  assert.equal(await code(publish(body(own), "root", auth(false))), refused, "an ordinary operator (TD-007)");
  assert.equal(await code(publish(body(own), "another", auth(true))), refused, "the approval of a person who does not publish it");
  assert.equal(await code(publish(body({ contributorIds: ["author-1", "approver-1"] }), "root", auth(true))), refused, "the self-approval of somebody else");
  assert.equal((await query("SELECT 1 FROM published_config_version")).length, 0);
  const version = await publish(body(own), "root", auth(true));
  const stored = await getVersion(version.versionNo);
  const kinds = Object.fromEntries((stored.approvalEvidence as Array<{ settingKey: string; approval: string }>).map((e) => [e.settingKey, e.approval]));
  assert.deepEqual(kinds, { "fees.tariff_model": "independent", "fees.fixed_percent": "self" });
  assert.equal((stored.publicationAuth as { superAdmin: boolean }).superAdmin, true, "the ground of the approval is stored with the version");
});

test("publish D-158: the approved initial values form one consistent first version", async () => {
  await reset();
  const { SETTINGS } = await import("../../src/config/registry");
  // The Tiered defaults (D-166, D-170) are draft values an operator may propose; they are not part of the first version.
  const changes = SETTINGS.filter((s) => s.documented && !s.key.startsWith("fees.tiered_")).map((s) => change(s.key, s.documented!.value));
  const v = await publish({ publicationId: randomUUID(), expectedVersionNo: 0, changes }, "publisher-1");
  assert.equal(v.versionNo, 1);
  const entries = Object.fromEntries((await currentSnapshot()).entries.map((e) => [e.settingKey, e.value]));
  assert.deepEqual(
    [entries["publishing.currency_allowlist"], entries["publishing.platform_timezone"], entries["competition.rule_version"], entries["fees.tariff_model"], entries["fees.fixed_percent"]],
    [["IRR"], "Asia/Tehran", "competition-v1", "fixed", "1.0"],
  );
  assert.equal("fees.tiered_schedule" in entries, false); // a default is published only when operators draft, approve and publish it
  // The rules identifier is not the configuration version: a new version leaves it as it is.
  const v2 = await publish({ publicationId: randomUUID(), expectedVersionNo: 1, changes: [change("remainder.start_delay_minutes", 90)] }, "publisher-1");
  assert.equal(v2.versionNo, 2);
  assert.equal((await currentSnapshot()).entries.find((e) => e.settingKey === "competition.rule_version")!.value, "competition-v1");
});

test("publish D-161: an operator token is used once; a replay publishes nothing; the version records how its publisher was authenticated", async () => {
  await reset();
  const auth = (tokenId: string, expiresIn = 60_000) => ({ tokenId, tokenExpiresAt: Date.now() + expiresIn, sessionId: "sess-9", clientId: "hamsu-admin-config-command", permission: "config:publish", superAdmin: false, requestId: "req-1" });
  const body = (value: string, expectedVersionNo: number) => ({ publicationId: randomUUID(), expectedVersionNo, changes: [change("publishing.min_start_lead_hours", value)] });
  const v1 = await publish(body("4", 0), "operator-1", auth("jti-a"));
  assert.equal(v1.versionNo, 1);
  // The same token again, for another publication: refused, nothing written.
  assert.equal(await code(publish(body("6", 1), "operator-1", auth("jti-a"))), "409 OPERATOR_TOKEN_REPLAYED");
  assert.equal((await query("SELECT 1 FROM published_config_version")).length, 1);
  assert.equal((await query("SELECT 1 FROM outbox_message")).length, 1);
  // A refused command consumes its token too: a token that was presented once is never accepted again.
  assert.equal(await code(publish(body("6", 0), "operator-1", auth("jti-b"))), "409 CONFIG_VERSION_CONFLICT");
  assert.equal(await code(publish(body("6", 1), "operator-1", auth("jti-b"))), "409 OPERATOR_TOKEN_REPLAYED");
  assert.equal((await query("SELECT 1 FROM published_config_version")).length, 1);
  assert.equal((await publish(body("6", 1), "operator-1", auth("jti-b2"))).versionNo, 2);
  // Two requests with one token at the same time: exactly one publishes.
  const both = await Promise.all([code(publish(body("8", 2), "operator-1", auth("jti-c"))), code(publish(body("9", 2), "operator-1", auth("jti-c")))]);
  assert.deepEqual(both.sort(), ["409 OPERATOR_TOKEN_REPLAYED", "ok"]);
  const stored = await getVersion(1);
  assert.deepEqual(stored!.publicationAuth, { clientId: "hamsu-admin-config-command", operatorId: "operator-1", sessionId: "sess-9", permission: "config:publish", superAdmin: false, requestId: "req-1" });
  assert.equal(stored!.publishedBy, "operator-1");
  assert.equal(JSON.stringify(stored).includes("jti-a"), false, "no token id is exposed with the version");
  await assert.rejects(query("UPDATE published_config_version SET publication_auth = '{}'::jsonb WHERE version_no = 1"));
  // Expired token ids are removed by a later command; live ones stay.
  await query("UPDATE operator_token_use SET expires_at = clock_timestamp() - interval '5 minutes' WHERE token_id = 'jti-a'");
  await publish(body("10", 3), "operator-1", auth("jti-d"));
  assert.deepEqual((await query<{ token_id: string }>("SELECT token_id FROM operator_token_use ORDER BY token_id")).map((r) => r.token_id), ["jti-b", "jti-b2", "jti-c", "jti-d"]);
});
