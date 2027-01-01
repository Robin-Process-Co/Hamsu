/** The filters of the directory: what stands in the address, and what is asked of the service. */
const assert = require("assert");
const path = require("path");
const { register } = require("ts-node");
register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});
const v = require("./parties-view.ts");
const q = require("./parties-query.ts");

const NONE = { chosen: {}, page: 1, size: 25 };
assert.deepEqual(v.readPartyView({}, "users"), NONE);
assert.deepEqual(v.partyViewQuery(NONE), {}, "nothing chosen leaves nothing in the address");

// The address and back again.
const view = { chosen: { type: "iranian_individual", kyc: "no_case" }, page: 3, size: 50 };
assert.deepEqual(v.readPartyView(v.partyViewQuery(view), "users"), view);

// Only known values are read, also the ones that stand in one list alone. A search is never read from an address.
assert.deepEqual(v.readPartyView({ type: "x", status: ["active"], kyb: "approved", q: "a", page: "0", size: "7" }, "users"), NONE);
assert.deepEqual(v.readPartyView({ type: "iranian_individual", kyb: "approved", page: "1.5", size: "100" }, "organizations"), { chosen: { kyb: "approved" }, page: 1, size: 100 });
assert.equal(JSON.stringify(v.partyViewQuery({ ...view, search: "secret" })).includes("secret"), false);

assert.equal(v.partyListUrl("users", view, "علی"), `/api/identity/parties/users?limit=50&offset=100&q=${encodeURIComponent("علی")}&accountCategory=iranian_individual&kycCaseStatus=no_case`);
assert.equal(v.partyListUrl("organizations", { ...NONE, chosen: { place: "true" } }, ""), "/api/identity/parties/organizations?limit=25&offset=0&isForeign=true");

// Every choice has words, and the service accepts it.
for (const filter of [...v.PARTY_FILTERS.users, ...v.PARTY_FILTERS.organizations]) for (const [value, text] of filter.options) assert.ok(value && text, `${filter.key}: ${value}`);
const values = (tab, key) => v.PARTY_FILTERS[tab].find((filter) => filter.key === key).options.map(([value]) => value);
assert.deepEqual(values("users", "kyc"), [...q.CASE_STATUSES]);
assert.deepEqual(values("users", "stage"), [...q.USER_LIFECYCLES]);
assert.deepEqual(values("organizations", "status"), [...q.ORG_STATUSES]);

const note = (registrationLifecycle, passwordConfigured, status = "active") => v.accountNote({ status, registrationLifecycle, passwordConfigured });
assert.equal(note("active", true), null);
assert.equal(note("pending_password", false), "ثبت‌نام: در انتظار تعیین رمز عبور", "the missing password is said once");
assert.match(note("active", false), /بدون رمز عبور/);
assert.match(note("deactivated_incomplete", false, "disabled"), /^ثبت‌نام: .*، بدون رمز عبور$/);
assert.equal(v.countryName("??"), "??");

console.log("parties-view.test.cjs: ok");
