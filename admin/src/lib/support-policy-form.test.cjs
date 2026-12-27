const assert = require("assert");
const path = require("path");

const { register } = require("ts-node");
register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});

const { readPolicyForm, readCategory, toForm } = require("./support-policy-form.ts");

const target = (first, resolution = null) => ({ firstResponseMinutes: first, resolutionMinutes: resolution, clock: "business" });
const policy = {
  timezone: "Asia/Tehran", week: { 6: [["09:00", "17:00"]] }, holidays: ["2027-03-21"],
  targets: { critical: target(30), high: target(120), normal: target(480), low: target(1440) },
  categories: [], escalation: { atPercent: 80, groupId: null },
};
const form = () => structuredClone(toForm(policy));
const edited = (change) => { const f = form(); change(f); return readPolicyForm(f); };

assert.deepEqual(readPolicyForm(form()).policy, policy, "a stored policy survives the form unchanged");

// Persian and Arabic-Indic digits are numbers, in every numeric field.
const local = edited((f) => {
  f.targets.critical = { first: "۳۰", resolution: "٦٠", clock: "business" };
  f.atPercent = "۷۵";
  f.week["6"] = "۰۹:۰۰-۱۷:۰۰";
  f.holidays = "۲۰۲۷-۰۳-۲۱";
});
assert.deepEqual(local.policy.targets.critical, target(30, 60));
assert.equal(local.policy.escalation.atPercent, 75);
assert.deepEqual(local.policy.week, { 6: [["09:00", "17:00"]] });
assert.deepEqual(local.policy.holidays, ["2027-03-21"]);

// Empty optional means no target; unreadable is an error and nothing is sent.
assert.equal(edited((f) => { f.targets.high.resolution = "  "; }).policy.targets.high.resolutionMinutes, null);
for (const bad of ["abc", "1,440", "12.5", "-5", "0", "۱۲ دقیقه", "1e3"]) {
  const read = edited((f) => { f.targets.high.resolution = bad; });
  assert.equal(read.policy, null, bad);
  assert.ok(read.errors["resolution.high"], bad);
  assert.ok(edited((f) => { f.targets.low.first = bad; }).errors["first.low"], bad);
}
assert.ok(edited((f) => { f.targets.low.first = ""; }).errors["first.low"]);
assert.ok(edited((f) => { f.targets.low.resolution = "10"; }).errors["resolution.low"], "below first response");
assert.ok(edited((f) => { f.atPercent = ""; }).errors.atPercent);
assert.ok(edited((f) => { f.atPercent = "101"; }).errors.atPercent);
assert.ok(edited((f) => { f.timezone = " "; }).errors.timezone);
assert.ok(edited((f) => { f.holidays = "2027-02-30"; }).errors.holidays);
assert.ok(edited((f) => { f.week["6"] = "17:00-09:00"; }).errors["week.6"]);
assert.ok(edited((f) => { f.week["6"] = "09:00-12:00, 11:00-13:00"; }).errors["week.6"]);
assert.ok(edited((f) => { f.week["6"] = ""; }).errors.week);

assert.equal(readCategory({ key: "account", nameFa: "حساب", nameEn: "Account" }, []).category.key, "account");
assert.deepEqual(Object.keys(readCategory({ key: "", nameFa: "", nameEn: "" }, []).errors), ["key", "nameFa", "nameEn"]);
assert.ok(readCategory({ key: "account", nameFa: "ح", nameEn: "A" }, [{ key: "account" }]).errors.key);

console.log("support policy form tests passed");
