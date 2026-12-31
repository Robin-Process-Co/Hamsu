import assert from "node:assert/strict";
import { readFileSync } from "fs";
import { join } from "path";
import { test } from "../harness";
import { FULL_OFFER_RULES_PREREQUISITES_MET, snapshotProblems, checkValue, findSetting, missingDependencies, SETTINGS, TIERED_PREREQUISITES_MET } from "../../src/config/registry";

const S = (key: string) => findSetting(key)!;

test("registry: every setting has a type, labels in both languages and, except retention, at least one consumer", () => {
  assert.equal(new Set(SETTINGS.map((s) => s.key)).size, SETTINGS.length);
  for (const s of SETTINGS) {
    assert.ok(s.labelEn && s.labelFa, s.key);
    assert.equal(s.consumers.length > 0, s.category !== "retention", s.key);
    for (const dep of s.requires || []) assert.ok(findSetting(dep), `${s.key} requires a known setting`);
  }
});

test("rule version: only a version the services know can be published; the documented value stays competition-v1", () => {
  const setting = findSetting("competition.rule_version")!;
  assert.equal(checkValue(setting, "competition-v1").ok, true);
  assert.equal(checkValue(setting, "competition-v2").ok, true);
  assert.equal(checkValue(setting, "competition-v3").ok, false);
  assert.equal(checkValue(setting, "rules-1").ok, false);
  assert.equal(setting.documented!.value, "competition-v1");
  // The value is known, but a snapshot that selects it is refused until its prerequisites are recorded as met.
  const codes = (entries: Record<string, unknown>) => snapshotProblems(new Map(Object.entries(entries))).map((p) => p.code);
  assert.equal(FULL_OFFER_RULES_PREREQUISITES_MET, false);
  assert.deepEqual(codes({ "competition.rule_version": "competition-v2" }), ["FULL_OFFER_RULES_NOT_AVAILABLE"]);
  assert.deepEqual(codes({ "competition.rule_version": "competition-v1" }), []);
});

test("registry D-158: no setting is open; every value the owner approved is documented with its source", () => {
  assert.deepEqual(SETTINGS.filter((s) => s.status === "open").map((s) => s.key), []);
  const documented = Object.fromEntries(SETTINGS.filter((s) => s.documented).map((s) => [s.key, s.documented!.value]));
  assert.deepEqual(
    ["publishing.currency_allowlist", "publishing.platform_timezone", "competition.rule_version", "autobid.default_interval_seconds",
      "autobid.min_interval_seconds", "policy.min_duration_minutes", "policy.max_duration_minutes", "remainder.start_delay_minutes"].map((k) => documented[k]),
    [["IRR"], "Asia/Tehran", "competition-v1", 120, 60, 240, 1440, 60],
  );
  for (const s of SETTINGS) if (s.documented) assert.ok(s.documented.source, s.key);
});

test("registry D-278: every document category has its own period, which no service reads and code never assumes", () => {
  const periods = SETTINGS.filter((s) => s.category === "retention");
  const names = periods.map((s) => s.key.replace(/^retention\.(.+)_months$/, "$1"));
  for (const required of ["identity", "corporate", "commercial_records", "contracts", "financial"]) assert.ok(names.includes(required), required);
  for (const s of periods) {
    assert.deepEqual([s.consumers.length, s.unit, s.status], [0, "months", "approved"], s.key);
    const code = (v: unknown) => { const r = checkValue(s, v); return r.ok ? "ok" : r.problem.code; };
    assert.deepEqual([1, 120, 1200, 0, -1, 1201, "1.5", ""].map(code),
      ["ok", "ok", "ok", "BELOW_MINIMUM", "BELOW_MINIMUM", "ABOVE_MAXIMUM", "NOT_AN_INTEGER", "NOT_A_NUMBER"], s.key);
  }
  // Only the support period is approved (D-178). The others wait for the legal review and suggest no value.
  assert.deepEqual(periods.filter((s) => s.documented).map((s) => [s.key, s.documented!.value, s.documented!.source]), [["retention.support_months", 24, "D-178"]]);
});

test("registry D-323: the review limit and the greatest extension are whole hours that never exceed 48 and 24", () => {
  for (const [key, max] of [["result_confirmation.review_limit_hours", 48], ["result_confirmation.review_extension_max_hours", 24]] as const) {
    const s = findSetting(key)!;
    assert.deepEqual([s.consumers, s.unit, s.type, s.status, s.documented], [["competition-service"], "hours", "integer", "approved", { value: max, source: "D-323" }], key);
    const code = (v: unknown) => { const r = checkValue(s, v); return r.ok ? "ok" : r.problem.code; };
    assert.deepEqual([1, max, max + 1, 0, "1.5", ""].map(code), ["ok", "ok", "ABOVE_MAXIMUM", "BELOW_MINIMUM", "NOT_AN_INTEGER", "NOT_A_NUMBER"], key);
  }
});

test("registry D-156: document limits are 1024-based byte counts", () => {
  const value = (key: string) => findSetting(key)!.documented!.value;
  assert.deepEqual(
    ["documents.max_file_bytes", "documents.max_total_bytes", "documents.max_participant_total_bytes", "documents.download_url_ttl_seconds"].map(value),
    [10_485_760, 52_428_800, 52_428_800, 300],
  );
});

test("registry D-166, D-170: the Tiered defaults are draft values only; they are valid and never the active model", () => {
  const window = findSetting("fees.tiered_window_days")!;
  const schedule = findSetting("fees.tiered_schedule")!;
  assert.deepEqual([window.status, window.documented], ["approved", { value: 30, source: "D-166" }]);
  assert.equal(schedule.documented!.source, "D-170");
  assert.deepEqual(schedule.documented!.value, [
    { upTo: "100000000000", percent: "1.0" },
    { upTo: "500000000000", percent: "0.8" },
    { upTo: "1000000000000", percent: "0.6" },
    { upTo: null, percent: "0.4" },
  ]);
  const checked = checkValue(schedule, schedule.documented!.value);
  assert.equal(checked.ok, true);
  assert.equal(checkValue(window, 30).ok, true);
  // The documented model stays Fixed: a default schedule does not select Tiered.
  assert.equal(findSetting("fees.tariff_model")!.documented!.value, "fixed");
  assert.equal(findSetting("fees.fixed_percent")!.documented!.value, "1.0"); // the approved Fixed 1% stays available
  assert.equal(SETTINGS.some((s) => /tolerance/.test(s.key)), false); // D-158 R7: no quantity tolerance setting
});

test("values D-158: the currency list is IRR only in this phase", () => {
  const list = findSetting("publishing.currency_allowlist")!;
  assert.deepEqual(checkValue(list, ["IRR"]), { ok: true, value: ["IRR"] });
  for (const bad of [["IRR", "USD"], ["USD"], ["irr", "eur"]]) {
    const r = checkValue(list, bad);
    assert.equal(r.ok, false, JSON.stringify(bad));
  }
  const withUsd = checkValue(list, ["IRR", "USD"]);
  assert.equal(!withUsd.ok && withUsd.problem.code, "ENTRY_NOT_ENABLED");
});

test("values D-159: a tariff schedule needs ascending whole-IRR bounds, a rate per tier and an unbounded last tier", () => {
  const s = findSetting("fees.tiered_schedule")!;
  const code = (v: unknown) => { const r = checkValue(s, v); return r.ok ? "ok" : r.problem.code; };
  assert.deepEqual(checkValue(s, [{ upTo: 1000, percent: 2 }, { upTo: "5000", percent: "1.5" }, { upTo: null, percent: "0" }]),
    { ok: true, value: [{ upTo: "1000", percent: "2" }, { upTo: "5000", percent: "1.5" }, { upTo: null, percent: "0" }] });
  assert.equal(code([{ upTo: null, percent: "1" }]), "SCHEDULE_REQUIRED");
  assert.equal(code("fixed"), "SCHEDULE_REQUIRED");
  assert.equal(code([{ upTo: "1000", percent: "1" }, { upTo: "2000", percent: "1" }]), "LAST_TIER_BOUNDED");
  assert.equal(code([{ upTo: "2000", percent: "1" }, { upTo: "2000", percent: "1" }, { upTo: null, percent: "1" }]), "TIER_BOUNDS_NOT_ASCENDING");
  assert.equal(code([{ upTo: "10.5", percent: "1" }, { upTo: null, percent: "1" }]), "TIER_BOUND_INVALID");
  assert.equal(code([{ upTo: null, percent: "1" }, { upTo: null, percent: "1" }]), "TIER_BOUND_INVALID");
  assert.equal(code([{ upTo: "1000" }, { upTo: null, percent: "1" }]), "TIER_RATE_INVALID");
  assert.equal(code([{ upTo: "1000", percent: "101" }, { upTo: null, percent: "1" }]), "TIER_RATE_INVALID");
  assert.equal(code([{ upTo: "1000", percent: "-1" }, { upTo: null, percent: "1" }]), "TIER_RATE_INVALID");
});

test("snapshot rules: duration range, automatic-bid range and a complete tariff model", () => {
  const codes = (entries: Record<string, unknown>) => snapshotProblems(new Map(Object.entries(entries))).map((p) => p.code);
  assert.deepEqual(codes({ "policy.min_duration_minutes": 240, "policy.max_duration_minutes": 1440 }), []);
  assert.deepEqual(codes({ "policy.min_duration_minutes": 240, "policy.max_duration_minutes": 240 }), []);
  assert.deepEqual(codes({ "policy.min_duration_minutes": 241, "policy.max_duration_minutes": 240 }), ["DURATION_RANGE_INVALID"]);
  assert.deepEqual(codes({ "autobid.default_interval_seconds": 120, "autobid.min_interval_seconds": 60 }), []);
  assert.deepEqual(codes({ "autobid.default_interval_seconds": 59, "autobid.min_interval_seconds": 60 }), ["AUTOBID_DEFAULT_BELOW_MINIMUM"]);
  assert.deepEqual(codes({ "fees.tariff_model": "fixed", "fees.fixed_percent": "1.0" }), []);
  assert.deepEqual(codes({ "fees.tariff_model": "fixed" }), ["FIXED_RATE_MISSING"]);
  // Fixed values present do not complete a Tiered selection.
  assert.deepEqual(codes({ "fees.tariff_model": "tiered", "fees.fixed_percent": "1.0" }), ["TIERED_SCHEDULE_MISSING", "TIERED_NOT_AVAILABLE"]);
  // Tiered cannot be selected while its prerequisites are not recorded, however complete its settings are.
  assert.equal(TIERED_PREREQUISITES_MET, false);
  assert.deepEqual(codes({ "fees.tariff_model": "tiered", "fees.tiered_schedule": [], "fees.tiered_window_days": 30 }), ["TIERED_NOT_AVAILABLE"]);
  // Its schedule and window alone can be part of a Fixed snapshot.
  assert.deepEqual(codes({ "fees.tariff_model": "fixed", "fees.fixed_percent": "1.0", "fees.tiered_schedule": [], "fees.tiered_window_days": 30 }), []);
});

test("operating hours D-236, D-262: a weekly schedule is one window per weekday or none; hours that cannot hold the minimum duration are refused", () => {
  const setting = findSetting("competition.operating_hours_weekly")!;
  const day = { open: "08:00", close: "20:00" };
  const week = { saturday: day, sunday: day, monday: day, tuesday: day, wednesday: day, thursday: day, friday: null };
  assert.deepEqual([setting.status, setting.documented], ["approved", { value: week, source: "D-262" }]);
  assert.deepEqual(checkValue(setting, week), { ok: true, value: week });
  const code = (value: unknown) => {
    const result = checkValue(setting, value);
    return result.ok ? "ok" : result.problem.code;
  };
  // A window that would cross midnight cannot be stated, nor a day left out, nor a text.
  assert.deepEqual(
    [code({ ...week, saturday: { open: "20:00", close: "02:00" } }), code({ saturday: day }), code("08:00-20:00"), code([day]), code({ ...week, friday: { open: "08:00", close: "08:00" } })],
    Array(5).fill("WEEKLY_HOURS_INVALID"),
  );
  const codes = (entries: Record<string, unknown>) => snapshotProblems(new Map(Object.entries(entries))).map((p) => p.code);
  const hours = "competition.operating_hours_weekly";
  assert.deepEqual(codes({ [hours]: week, "policy.min_duration_minutes": 240, "policy.max_duration_minutes": 1440 }), []);
  // The longest window is 720 minutes: a minimum of 720 still fits, 721 does not (TD-032).
  assert.deepEqual(codes({ [hours]: week, "policy.min_duration_minutes": 720, "policy.max_duration_minutes": 1440 }), []);
  assert.deepEqual(codes({ [hours]: week, "policy.min_duration_minutes": 721, "policy.max_duration_minutes": 1440 }), ["OPERATING_HOURS_SHORTER_THAN_MINIMUM_DURATION"]);
  const closed = Object.fromEntries(Object.keys(week).map((k) => [k, null]));
  assert.deepEqual(codes({ [hours]: closed, "policy.min_duration_minutes": 1, "policy.max_duration_minutes": 1440 }), ["OPERATING_HOURS_SHORTER_THAN_MINIMUM_DURATION"]);
  assert.deepEqual(setting.requires, ["publishing.platform_timezone", "policy.min_duration_minutes"]);
});

test("registry: a percentage stops at 100 and a deadline must be greater than zero", () => {
  const value = (key: string, v: unknown) => { const r = checkValue(findSetting(key)!, v); return r.ok ? "ok" : r.problem.code; };
  assert.deepEqual(["0", "1.0", "100", "100.00000001", "101"].map((v) => value("fees.fixed_percent", v)), ["ok", "ok", "ok", "ABOVE_MAXIMUM", "ABOVE_MAXIMUM"]);
  // D-033: the payment period of a fee debt is a setting, documented as 72 hours; no code holds the number.
  assert.deepEqual(findSetting("fees.payment_deadline_hours")!.documented, { value: "72", source: "D-033" });
  for (const key of ["allocation.response_deadline_hours", "allocation.signature_deadline_hours", "fees.payment_deadline_hours"]) {
    assert.deepEqual(["0", "0.0", "0.5", "24"].map((v) => value(key, v)), ["BELOW_MINIMUM", "BELOW_MINIMUM", "ok", "ok"]);
  }
  // A lead time of zero stays allowed: its consumer accepts it.
  assert.equal(value("publishing.min_start_lead_hours", "0"), "ok");
});

test("registry: documented values pass their own validation", () => {
  for (const s of SETTINGS) if (s.documented) assert.equal(checkValue(s, s.documented.value).ok, true, s.key);
});

test("registry: the registry covers every key the two consumers read", () => {
  const root = join(__dirname, "..", "..", "..");
  for (const [service, files] of [
    ["opportunity-service", ["src/infra/config.ts"]],
    ["competition-service", ["src/infra/config.ts", "src/competition/autobid.ts"]],
  ] as const) {
    for (const file of files) {
      const source = readFileSync(join(root, service, file), "utf8");
      const keys = source.match(/"(publishing|policy|remainder|cancellation|competition|autobid|allocation|fees|documents|result_confirmation)\.[a-z_0-9.]+"/g) || [];
      for (const quoted of keys) {
        const key = quoted.slice(1, -1);
        if (/^competition\.(view|closed|allocation|remainder)|^allocation\.(created|confirmed|finalized|released)/.test(key)) continue;
        assert.ok(findSetting(key)?.consumers.includes(service), `${key} read by ${service}`);
      }
    }
  }
});

test("values: integers refuse fractions, text and values under the structural minimum", () => {
  const limit = S("publishing.daily_limit");
  assert.deepEqual(checkValue(limit, 5), { ok: true, value: 5 });
  assert.deepEqual(checkValue(limit, "5"), { ok: true, value: 5 });
  for (const bad of [5.5, "5.0", "five", "", null, -1, {}, [5], true]) assert.equal(checkValue(limit, bad).ok, false, JSON.stringify(bad));
  assert.equal(checkValue(S("cancellation.self_cancel_penalty_points"), -1).ok, true);
});

test("values: a decimal given as text keeps its text form", () => {
  assert.deepEqual(checkValue(S("fees.fixed_percent"), "1.0"), { ok: true, value: "1.0" });
  assert.equal(checkValue(S("fees.fixed_percent"), "-0.1").ok, false);
  assert.equal(checkValue(S("fees.fixed_percent"), "1e3").ok, false);
});

test("values: enum, time zone and currency list", () => {
  assert.equal(checkValue(S("fees.tariff_model"), "fixed").ok, true);
  assert.equal(checkValue(S("fees.tariff_model"), "Fixed").ok, false);
  assert.equal(checkValue(S("publishing.platform_timezone"), "Not/AZone").ok, false);
  const list = S("publishing.currency_allowlist");
  assert.equal(checkValue(list, ["IRR"]).ok, true);
  for (const bad of [["USD"], [], ["IRR", "IRR"], ["IRR", "usd"], "IRR"]) assert.equal(checkValue(list, bad).ok, false, JSON.stringify(bad));
});

test("dependencies: a snapshot must hold what its settings require", () => {
  assert.deepEqual(missingDependencies(new Map([["fees.fixed_percent", "1.0"]])), [{ key: "fees.fixed_percent", requires: "fees.tariff_model" }]);
  assert.deepEqual(missingDependencies(new Map<string, unknown>([["fees.fixed_percent", "1.0"], ["fees.tariff_model", "fixed"]])), []);
});
