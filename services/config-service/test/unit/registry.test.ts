import assert from "node:assert/strict";
import { readFileSync } from "fs";
import { join } from "path";
import { test } from "../harness";
import { checkValue, findSetting, missingDependencies, SETTINGS } from "../../src/config/registry";

const S = (key: string) => findSetting(key)!;

test("registry: every setting has a type, labels in both languages and at least one consumer", () => {
  assert.equal(new Set(SETTINGS.map((s) => s.key)).size, SETTINGS.length);
  for (const s of SETTINGS) {
    assert.ok(s.labelEn && s.labelFa && s.consumers.length > 0, s.key);
    for (const dep of s.requires || []) assert.ok(findSetting(dep), `${s.key} requires a known setting`);
  }
});

test("registry: an open setting carries no documented value, and an approved one names its source", () => {
  for (const s of SETTINGS) {
    if (s.status === "open") assert.equal(s.documented, undefined, s.key);
    else assert.ok(s.documented && s.documented.source, s.key);
  }
  const open = SETTINGS.filter((s) => s.status === "open").map((s) => s.key).sort();
  assert.deepEqual(open, [
    "autobid.min_interval_seconds", "competition.rule_version", "policy.max_duration_minutes", "policy.min_duration_minutes",
    "publishing.currency_allowlist", "publishing.platform_timezone", "remainder.start_delay_minutes",
  ]);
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
      const keys = source.match(/"(publishing|policy|remainder|cancellation|competition|autobid|allocation|fees|documents)\.[a-z_0-9.]+"/g) || [];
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
  assert.equal(checkValue(list, ["IRR", "USD"]).ok, true);
  for (const bad of [["USD"], [], ["IRR", "IRR"], ["IRR", "usd"], "IRR"]) assert.equal(checkValue(list, bad).ok, false, JSON.stringify(bad));
});

test("dependencies: a snapshot must hold what its settings require", () => {
  assert.deepEqual(missingDependencies(new Map([["fees.fixed_percent", "1.0"]])), [{ key: "fees.fixed_percent", requires: "fees.tariff_model" }]);
  assert.deepEqual(missingDependencies(new Map<string, unknown>([["fees.fixed_percent", "1.0"], ["fees.tariff_model", "fixed"]])), []);
});
