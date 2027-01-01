const assert = require("assert");
const fs = require("fs");
const path = require("path");

const { register } = require("ts-node");
register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});

const policy = require("./config-admin-policy.ts");
const rbac = require("./admin-rbac.ts");
const nav = require("./admin-nav.ts");
const i18n = require("./config-i18n.ts");

const KEYS = ["config:view", "config:manage", "config:approve", "config:publish"];
assert.deepStrictEqual([...policy.CONFIG_PERMISSION_KEYS], KEYS);

// D-154: four approved, delegable, grantable keys. D-189: the Super Admin holds them without a grant, nobody else does.
for (const key of KEYS) {
  assert.strictEqual(rbac.classifyPermission(key), "delegable", key);
  assert.ok(rbac.hasGrantInterface(key), `${key} can be granted on the permissions page`);
  assert.ok(rbac.explicitGrantAllowed(key), key);
}
const superAdmin = rbac.effectivePermissions({ isSuperAdminSingleton: true, grants: [] });
assert.deepStrictEqual(superAdmin.permissions.filter((k) => k.startsWith("config:")).sort(), [...KEYS].sort(), "the Super Admin holds all four");
const titled = rbac.effectivePermissions({ isSuperAdminSingleton: false, grants: [] });
assert.ok(!titled.permissions.some((k) => k.startsWith("config:")));
// The keys are independent: holding one grants exactly that one.
for (const key of KEYS) {
  const held = rbac.effectivePermissions({ isSuperAdminSingleton: false, grants: [{ grantId: "g", permissionKey: key }] }).permissions;
  assert.deepStrictEqual(held.filter((k) => k.startsWith("config:")), [key], `${key} implies no other config key`);
}
for (const bad of ["config:*", "config", "config:admin", "Config:View", "config:view ", "config.view"]) {
  assert.ok(!rbac.isApprovedPermission(bad), `${bad} is not a key`);
  assert.ok(!rbac.effectivePermissions({ isSuperAdminSingleton: true, grants: [{ grantId: "g", permissionKey: bad }] }).permissions.includes(bad));
}

// Each action needs its own key.
assert.strictEqual(policy.actionPermission("edit"), "config:manage");
assert.strictEqual(policy.actionPermission("submit"), "config:manage");
assert.strictEqual(policy.actionPermission("withdraw"), "config:manage");
assert.strictEqual(policy.actionPermission("approve"), "config:approve");
assert.strictEqual(policy.actionPermission("reject"), "config:approve");

// Maker-checker.
const deny = (action, status, authors, actor) => policy.actionDenial(action, { status, authorIds: authors }, actor)?.code ?? null;
assert.strictEqual(deny("approve", "pending_approval", ["a"], "b"), null);
assert.strictEqual(deny("approve", "pending_approval", ["a"], "a"), "SELF_APPROVAL_REJECTED");
assert.strictEqual(deny("reject", "pending_approval", ["a"], "a"), "SELF_APPROVAL_REJECTED");
assert.strictEqual(deny("approve", "pending_approval", ["a", "c"], "c"), "SELF_APPROVAL_REJECTED", "an editor is an author too");
for (const status of ["draft", "approved", "rejected"]) assert.strictEqual(deny("approve", status, ["a"], "b"), "DRAFT_NOT_PENDING", status);
assert.strictEqual(deny("submit", "draft", ["a"], "a"), null);
for (const status of ["pending_approval", "approved", "rejected"]) assert.strictEqual(deny("submit", status, ["a"], "a"), "DRAFT_NOT_SUBMITTABLE");
for (const status of ["published", "superseded", "withdrawn"]) {
  for (const action of policy.DRAFT_ACTIONS) assert.strictEqual(deny(action, status, ["a"], "b"), "DRAFT_CLOSED", `${action} on ${status}`);
}
for (const status of policy.OPEN_DRAFT_STATUSES) assert.strictEqual(deny("edit", status, ["a"], "z"), null);
// An edit always returns the draft to `draft`.
assert.strictEqual(policy.statusAfter("edit"), "draft");
assert.strictEqual(policy.statusAfter("approve"), "approved");
assert.strictEqual(policy.statusAfter("withdraw"), "withdrawn");

// An approval counts only for the revision it was given on, by a non-author, on an approved draft.
const ok = { decision: "approved", draftRevision: 2, approverId: "b" };
assert.ok(policy.approvalIsValid({ status: "approved", revision: 2, authorIds: ["a"] }, ok));
assert.ok(!policy.approvalIsValid({ status: "approved", revision: 3, authorIds: ["a"] }, ok), "edited after approval");
assert.ok(!policy.approvalIsValid({ status: "draft", revision: 2, authorIds: ["a"] }, ok));
assert.ok(!policy.approvalIsValid({ status: "pending_approval", revision: 2, authorIds: ["a"] }, ok));
assert.ok(!policy.approvalIsValid({ status: "approved", revision: 2, authorIds: ["a", "b"] }, ok), "the approver later became an author");
assert.ok(!policy.approvalIsValid({ status: "approved", revision: 2, authorIds: ["a"] }, { ...ok, decision: "rejected" }));
assert.ok(!policy.approvalIsValid({ status: "approved", revision: 2, authorIds: ["a"] }, null));

// The Super Admin alone decides on an own draft, and only that approval of theirs counts, for them (D-193, D-199).
const own = { status: "pending_approval", authorIds: ["root"] };
for (const action of ["approve", "reject"]) {
  assert.strictEqual(policy.actionDenial(action, own, "root", true), null);
  assert.strictEqual(policy.actionDenial(action, own, "root", false).code, "SELF_APPROVAL_REJECTED");
}
assert.strictEqual(policy.actionDenial("approve", { ...own, status: "draft" }, "root", true).code, "DRAFT_NOT_PENDING", "every other rule stays");
const self = { decision: "approved", draftRevision: 2, approverId: "root" };
const approved = { status: "approved", revision: 2, authorIds: ["root"] };
assert.ok(policy.approvalIsValid(approved, self, { actorId: "root", superAdmin: true }));
for (const reader of [undefined, { actorId: "root", superAdmin: false }, { actorId: "b", superAdmin: true }]) assert.ok(!policy.approvalIsValid(approved, self, reader));
assert.ok(!policy.approvalIsValid({ ...approved, revision: 3 }, self, { actorId: "root", superAdmin: true }), "edited after approval");
assert.deepStrictEqual([policy.approvalKind(["root"], "root"), policy.approvalKind(["a"], "root")], ["self", "independent"]);

// Input shapes.
const id = "11111111-1111-4111-8111-111111111111";
const id2 = "22222222-2222-4222-8222-222222222222";
assert.deepStrictEqual(policy.publicationDraftIds([id2, id]), [id, id2]);
for (const bad of [[], [id, id], [id, "x"], "x", null, Array(51).fill(id)]) assert.strictEqual(policy.publicationDraftIds(bad), null);
assert.ok(policy.isSettingKey("fees.fixed_percent"));
for (const bad of ["fees", "Fees.x", "fees..x", "fees.x;drop", "", 5]) assert.ok(!policy.isSettingKey(bad), String(bad));
assert.ok(policy.configValueShape(4) && policy.configValueShape("1.0") && policy.configValueShape(["IRR"]));
for (const bad of [null, undefined, {}, [1], NaN, Infinity, true, "x".repeat(201)]) assert.ok(!policy.configValueShape(bad));
assert.ok(policy.configValueShape([{ upTo: "1000", percent: "1.5" }, { upTo: null, percent: "1" }]), "tariff tiers are a storable shape");
assert.ok(policy.configValueShape([{ upTo: "1000" }, { upTo: null, percent: "1" }]), "an incomplete tier reaches the typed check, which names the problem");
for (const bad of [[{ upTo: "1", percent: "1", extra: 1 }], [{ upTo: {}, percent: "1" }], [{ upTo: null, percent: "x".repeat(41) }], [["IRR"]], ["IRR", { upTo: null, percent: "1" }]]) assert.ok(!policy.configValueShape(bad), JSON.stringify(bad));
// Weekly hours (D-262) reach the typed check; anything that is not a week of short times does not.
const day = { open: "08:00", close: "20:00" };
const week = { saturday: day, sunday: day, monday: day, tuesday: day, wednesday: day, thursday: day, friday: null };
assert.ok(policy.configValueShape(week) && policy.configValueShape({ friday: null }), "an incomplete week is named by the typed check");
for (const bad of [{ holiday: null }, { friday: "08:00" }, { friday: { open: "08:00" } }, { friday: { ...day, note: "x" } }, { friday: { open: "08:00:00", close: "20:00" } }, { friday: [] }, { friday: { open: 8, close: 20 } }]) {
  assert.ok(!policy.configValueShape(bad), JSON.stringify(bad));
}
// The database returns the keys in its own order: the same week is still no change.
const reordered = Object.fromEntries(Object.entries(week).reverse());
assert.ok(policy.sameConfigValue(week, reordered) && !policy.sameConfigValue(week, { ...reordered, friday: day }));
assert.ok(policy.sameConfigValue(["a", "b"], ["a", "b"]) && !policy.sameConfigValue(["a", "b"], ["b", "a"]) && !policy.sameConfigValue("4", 4));
assert.strictEqual(policy.configRevision(1), 1);
for (const bad of [0, 1.5, "1", null]) assert.strictEqual(policy.configRevision(bad), null);
assert.strictEqual(policy.configText("  a \n b  "), "a b");
assert.strictEqual(policy.configText("   "), null);

// Navigation: the page appears only with config:view; another config key or the Super Admin title is not enough.
const ctx = (permissions, isSingletonSuperAdmin) => ({ phase: "ready", permissions, isSingletonSuperAdmin });
const hrefs = (c) => nav.visibleDestinations ? nav.visibleDestinations(c).map((d) => d.href) : null;
const entry = nav.ADMIN_DESTINATIONS.find((d) => d.id === "config");
assert.deepStrictEqual(entry.access, { type: "permission", key: "config:view" });
assert.strictEqual(entry.groupId, "system");
if (hrefs(ctx([], false))) {
  assert.ok(hrefs(ctx(["config:view"], false)).includes("/system/configuration"));
  assert.ok(!hrefs(ctx(["config:manage", "config:approve", "config:publish"], false)).includes("/system/configuration"));
  assert.ok(!hrefs(ctx([], true)).includes("/system/configuration"));
}

// The Admin backend never writes published configuration and reaches config-service only through its own client.
const lib = (name) => fs.readFileSync(path.join(__dirname, name), "utf8");
const workflow = lib("config-admin.ts");
assert.ok(!/(FROM|INTO|UPDATE|TABLE)\s+(published_config_version|published_config_entry)\b|config_local_read_model/.test(workflow), "no published-configuration table is touched by Admin");
const client = lib("config-command-client.ts");
assert.ok(client.includes("CONFIG_COMMAND_CLIENT_ID") && client.includes("CONFIG_COMMAND_CLIENT_SECRET_FILE"));
assert.ok(!/MARKET_COMMAND|KYC_COMMAND/.test(client), "no credential is shared with another command client");
assert.ok(!/console\.|logger/.test(client), "the client logs nothing");
// Every route is gated before it does anything.
const apiDir = path.join(__dirname, "../pages/api/config");
const routes = [];
(function walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) walk(full);
    else routes.push(full);
  }
})(apiDir);
assert.ok(routes.length >= 7);
for (const file of routes) {
  const source = fs.readFileSync(file, "utf8");
  assert.ok(source.includes("requireConfigAccess("), `${path.basename(file)} is gated`);
  assert.ok(!/req\.body[^;]*operatorId|x-admin-operator/.test(source), "the operator never comes from the browser");
}

// Both languages carry the same texts, and values keep their meaning in either.
assert.deepStrictEqual(Object.keys(i18n.CONFIG_TEXT.en).sort(), Object.keys(i18n.CONFIG_TEXT.fa).sort());
for (const lang of ["fa", "en"]) for (const [k, v] of Object.entries(i18n.CONFIG_TEXT[lang])) assert.ok(typeof v === "string" && (v || k === "unit_count"), `${lang}.${k}`);
const S = (type, unit, extra = {}) => ({ key: "k.k", type, unit, ...extra });
assert.strictEqual(i18n.displayValue("en", S("integer", "bytes"), 10485760), "10 MB");
assert.strictEqual(i18n.displayValue("fa", S("integer", "bytes"), 52428800), "۵۰ مگابایت");
assert.strictEqual(i18n.displayValue("fa", S("decimal", "percent"), "1.0"), "۱٫۰٪");
assert.strictEqual(i18n.displayValue("en", S("decimal", "percent"), "1.0"), "1.0%");
assert.strictEqual(i18n.displayValue("en", S("decimal", "hours"), 4), "4 h");
assert.strictEqual(i18n.displayValue("fa", S("integer", "seconds"), 120), "۱۲۰ ثانیه");
assert.ok(i18n.displayValue("fa", S("integer", "points"), -1).includes("−۱"));
assert.strictEqual(i18n.displayValue("fa", S("enum", null), "fixed"), "ثابت");
assert.strictEqual(i18n.displayValue("en", S("integer", "count"), 1234567), "1,234,567");
assert.strictEqual(i18n.editorValue(S("integer", "count"), "۱۲"), 12);
assert.strictEqual(i18n.editorValue(S("integer", "count"), "1.5"), null);
assert.strictEqual(i18n.editorValue(S("decimal", "percent"), "۱٫۵"), "1.5");
assert.strictEqual(i18n.editorValue(S("integer", "bytes"), "10"), 10485760);
assert.strictEqual(i18n.editorText(S("integer", "bytes"), 10485760), "10");
assert.strictEqual(i18n.editorValue(S("integer", "count"), "abc"), null);
assert.deepStrictEqual(i18n.editorValue(S("string_list", null), "irr، usd"), ["IRR", "USD"]);
assert.strictEqual(i18n.configErrorText("en", "NOPE"), i18n.CONFIG_TEXT.en.err_default);
assert.ok(i18n.configDate("en", "2026-12-23T10:00:00Z").includes("2026"));
assert.ok(/[۰-۹]/.test(i18n.configDate("fa", "2026-12-23T10:00:00Z")));

// Decision D-159: the tier editor turns what the operator typed into the stored shape and refuses gaps.
const TIERS = S("tariff_schedule", null);
const typed = JSON.stringify([{ upTo: "۵٬۰۰۰٬۰۰۰٬۰۰۰", percent: "۱٫۰" }, { upTo: "15,000,000,000", percent: "0.8" }, { upTo: null, percent: "0.4" }]);
assert.deepStrictEqual(i18n.editorValue(TIERS, typed), [{ upTo: "5000000000", percent: "1.0" }, { upTo: "15000000000", percent: "0.8" }, { upTo: null, percent: "0.4" }]);
assert.strictEqual(i18n.editorValue(TIERS, JSON.stringify([{ upTo: "", percent: "1" }, { upTo: null, percent: "1" }])), null);
assert.strictEqual(i18n.editorValue(TIERS, i18n.editorText(TIERS, null)), null, "an empty schedule is never a value: nothing is pre-filled");
assert.strictEqual(i18n.displayValue("fa", TIERS, [{ upTo: "1000", percent: "2" }, { upTo: null, percent: "1" }]), "تا ۱٬۰۰۰ ریال: ۲٪؛ بالاتر: ۱٪");
assert.strictEqual(i18n.displayValue("fa", S("integer", "days"), 30), "۳۰ روز");

// D-262: the week editor pre-fills nothing, never closes a day by omission and stores what was typed as HH:MM.
const HOURS = S("weekly_hours", null);
const hoursText = (patch) => JSON.stringify({ ...JSON.parse(i18n.editorText(HOURS, week)), ...patch });
assert.strictEqual(i18n.editorValue(HOURS, i18n.editorText(HOURS, null)), null, "nothing is pre-filled");
assert.strictEqual(i18n.dayProblem(i18n.editorWeek(i18n.editorText(HOURS, null)).friday), "dayUnset");
assert.deepStrictEqual(i18n.editorValue(HOURS, i18n.editorText(HOURS, reordered)), week, "a stored week opens and saves unchanged");
assert.deepStrictEqual(i18n.editorValue(HOURS, hoursText({ saturday: { state: "open", open: "۷:۳۰", close: " ٢٠:١٥ " } })).saturday, { open: "07:30", close: "20:15" });
assert.strictEqual(i18n.editorValue(HOURS, hoursText({ saturday: { state: "closed", open: "x", close: "" } })).saturday, null, "the times of a closed day do not matter");
assert.strictEqual(i18n.editorValue(HOURS, hoursText({ monday: { state: "", open: "", close: "" } })), null, "one undecided day holds the whole week");
for (const [open, close] of [["1 2:00", "20:00"], ["08:00", "2 0:00"], ["20:00", "08:00"], ["08:00", "08:00"], ["", "20:00"], ["08:00", "24:00"], ["8", "20:00"], ["08:60", "20:00"]]) {
  assert.strictEqual(i18n.dayProblem({ state: "open", open, close }), "dayTimes", `${open}-${close}`);
  assert.strictEqual(i18n.editorValue(HOURS, hoursText({ monday: { state: "open", open, close } })), null);
}
assert.ok(i18n.displayValue("fa", HOURS, reordered).startsWith("شنبه: ۰۸:۰۰ تا ۲۰:۰۰؛ یکشنبه:") && i18n.displayValue("fa", HOURS, week).endsWith("جمعه: بدون رقابت"));

// Decision D-160: the Admin Panel is Persian only. The configuration page offers no language
// choice and always renders Persian; the English texts stay as a resource.
const page = fs.readFileSync(path.join(__dirname, "../pages/system/configuration/index.tsx"), "utf8");
assert.ok(/<ConfigScreen lang="fa" \/>/.test(page), "the page renders Persian");
assert.ok(!/aria-pressed|>English<|localStorage|setLang/.test(page), "no language switch on the page");
assert.ok(Object.keys(i18n.CONFIG_TEXT.en).length > 100, "English resources are kept");
const screen = fs.readFileSync(path.join(__dirname, "../components/config/ConfigScreen.tsx"), "utf8");
assert.ok(/dir=\{lang === "fa" \? "rtl" : "ltr"\}/.test(screen), "the screen is RTL in Persian");
const persianOnly = /^[^A-Za-z]*$/;
const latinAllowed = new Set(["unitMb"]);
for (const [k, v] of Object.entries(i18n.CONFIG_TEXT.fa)) {
  if (!latinAllowed.has(k)) assert.ok(persianOnly.test(v.replace(/config:[a-z]+|PDF|JPG|PNG|IRR|MB/g, "")), `fa.${k} is Persian: ${v}`);
}

// Decision D-160: every draft action writes its history entry with the action, and publication
// sends every contributor, the approved revision and the history to config-service.
assert.strictEqual((workflow.match(/await recordDraftEvent\(/g) || []).length, 4, "create, edit, decision/submit/withdraw and publish are recorded");
assert.ok(/contributorIds: r\.author_ids/.test(workflow) && /draftRevision: r\.revision/.test(workflow) && /history: events\.get/.test(workflow));
const schema = fs.readFileSync(path.join(__dirname, "../../../infra/postgres/admin-schema.sql"), "utf8");
assert.ok(/BEFORE UPDATE OR DELETE OR TRUNCATE ON admin_config_draft_event\s+FOR EACH STATEMENT EXECUTE FUNCTION admin_append_only\(\)/.test(schema), "the draft history is append-only");
// An author or any later editor cannot decide on the draft.
assert.strictEqual(policy.actionDenial("approve", { status: "pending_approval", authorIds: ["a", "b"] }, "b").code, "SELF_APPROVAL_REJECTED");
assert.strictEqual(policy.actionDenial("approve", { status: "pending_approval", authorIds: ["a", "b"] }, "c"), null);
// An approval binds the exact revision it was given on.
assert.strictEqual(policy.approvalIsValid({ status: "approved", revision: 3, authorIds: ["a"] }, { decision: "approved", draftRevision: 2, approverId: "c" }), false);
assert.strictEqual(policy.approvalIsValid({ status: "approved", revision: 3, authorIds: ["a"] }, { decision: "approved", draftRevision: 3, approverId: "c" }), true);

// Decision D-161: the command client states no operator. It sends the operator's own
// exchanged token; publication takes a new one every time; no token is logged or stored.
assert.ok(!/x-admin-operator-id|operatorId/.test(client), "no operator id is sent to config-service");
assert.ok(/"x-admin-operator-token": operator/.test(client) && /fresh: input\.sensitive/.test(client));
assert.ok(/sensitive: path === "\/publications"/.test(workflow), "publication uses a single-use operator token");
assert.ok(/OperatorTokenRefused[\s\S]{0,400}logoutSession\(access\.session\)[\s\S]{0,200}fail\(401, "OPERATOR_TOKEN_INVALID"/.test(workflow), "a refused exchange ends the session with 401");
const exchange = lib("operator-token.ts");
assert.ok(/urn:ietf:params:oauth:grant-type:token-exchange/.test(exchange) && /audience: request\.audience/.test(exchange) && /scope: request\.scope/.test(exchange));
assert.ok(!/console\.|logger|localStorage|setHeader|res\.json/.test(exchange), "tokens are never logged or returned");
// "configuration" as an ordinary word (the panel's own client configuration) is not a configuration-platform specific.
assert.ok(!/config-service|config-command-client|config-admin|admin_config|CONFIG_|config:/.test(exchange.replace(/hamsu-config-command(-aud)?/g, "")), "the helper is generic: nothing of the configuration platform");
assert.ok(/ADMIN_OIDC_CLIENT_ID/.test(exchange) && /ADMIN_OIDC_CLIENT_SECRET/.test(exchange) && !/process\.env\.(?!ADMIN_OIDC_CLIENT_ID|ADMIN_OIDC_CLIENT_SECRET)/.test(exchange), "no new environment name");
for (const code of ["OPERATOR_TOKEN_INVALID", "OPERATOR_MISMATCH", "OPERATOR_TOKEN_REPLAYED", "SIGNING_KEYS_STALE", "COMMAND_CLIENT_REJECTED"]) {
  assert.ok(i18n.CONFIG_TEXT.fa[`err_${code}`] && i18n.configErrorText("fa", code) !== i18n.CONFIG_TEXT.fa.err_default, code);
}
assert.strictEqual(i18n.configErrorText("fa", "OPERATOR_TOKEN_INVALID"), "نشست شما معتبر نیست. دوباره وارد شوید.");

console.log("config-admin-policy.test.cjs: ok");

// An unknown outcome is never shown as a confirmed failure, and a publication id is released
// only when no version can exist under it.
const delivery = require("./command-delivery.ts");
assert.ok(/redirect: "manual"/.test(client) && /neverSent\(err\)/.test(client) && /answerIsProof\(response\.status, body\)/.test(client), "the command client uses the shared delivery rules");
assert.ok(/input\.changes && !neverSent\(err\)\) throw new CommandOutcomeUnknown/.test(client) && /changes: method === "POST" && path !== "\/validate"/.test(workflow), "a read or a validation is never an unknown outcome");
// One publication of a set of drafts at a time, and a version whose drafts could not all be marked is reported, not called a success.
assert.ok(/withPublicationLock\(key, \(\) => publishLocked\(req, access, draftIds\)\)/.test(workflow) && /pg_try_advisory_xact_lock\(hashtextextended\(\$1, 0\)\)/.test(workflow) && /fail\(409, "PUBLICATION_IN_PROGRESS"/.test(workflow));
// The lock has connections of its own with a bounded wait, so publications cannot use up the panel's pool.
assert.ok(/publicationPool \?\?= new Pool\(\{[\s\S]{0,200}max: PUBLICATION_CONNECTIONS,[\s\S]{0,80}connectionTimeoutMillis: PUBLICATION_WAIT_MS/.test(workflow) && /publicationPool\.on\("error"/.test(workflow) && /client\.on\("error", broken\)/.test(workflow));
assert.ok(/fail\(503, "PUBLICATION_LOCK_UNAVAILABLE"/.test(workflow) && /"PUBLICATION_STATE_INCONSISTENT"\]\)/.test(lib("use-config-admin.ts")));
assert.ok(/if \(done\.rowCount !== draftIds\.length\) throw NOT_MARKED;/.test(workflow) && /if \(!marked\) \{[\s\S]{0,400}fail\(500, "PUBLICATION_STATE_INCONSISTENT"/.test(workflow));
assert.ok(i18n.CONFIG_TEXT.fa.err_PUBLICATION_STATE_INCONSISTENT && i18n.CONFIG_TEXT.en.err_PUBLICATION_STATE_INCONSISTENT);
assert.ok(/err instanceof CommandOutcomeUnknown\) return fail\(504, OUTCOME_UNKNOWN_BODY\.code/.test(workflow));
assert.ok(!/Nothing was (changed|recorded|published)/.test(delivery.OUTCOME_UNKNOWN_BODY.message));
const publish = workflow.slice(workflow.indexOf("export async function publishDrafts"), workflow.indexOf("export type AuditEntry"));
// A retried id is first looked up; the mark goes only after "not found" or for an id that was never sent.
const lookup = publish.indexOf("service(access, \"GET\", `/publications/${claim.publicationId}`)");
const firstRelease = publish.indexOf("await release();");
assert.ok(lookup > 0 && firstRelease > lookup, "nothing is released before the earlier outcome is known");
assert.ok(/if \(claim\.retried\) \{[\s\S]{0,700}earlier\.status === 404 && earlier\.body\.code === "PUBLICATION_NOT_FOUND"\)\) return undetermined\("earlier_outcome_unavailable"\)/.test(publish));
assert.ok(/earlier\.status === 200 && typeof earlier\.body\.configVersionId === "string"\) return finish\(earlier\.body, true\)/.test(publish), "a version found under the id finishes the drafts");
assert.strictEqual((publish.match(/await release\(\);/g) || []).length, 2);
assert.ok(/published\.status >= 400 && published\.status < 500 && typeof published\.body\.code === "string"/.test(publish), "only a refusal with a code frees the drafts");
assert.ok(/return undetermined\("outcome_unknown"/.test(publish));
// The page: a failed write without proof is an unknown outcome, in both languages, and holds further writes until a read.
const hook = lib("use-config-admin.ts");
// The only way to write is the command path of the panel, whose behaviour unknown-outcome.test.cjs runs.
assert.ok(/return init \? write<T>\(path, init\.body\) : read<T>\(path\)/.test(hook) && /sendAdminCommand\(`\/api\/config\$\{path\}`, body\)/.test(hook));
assert.strictEqual((hook.match(/\bfetch\(/g) || []).length, 1, "one direct call, the read");
assert.ok(!/method:/.test(hook), "and it is a GET");
assert.ok(/redirect: "manual"/.test(lib("admin-command.ts")));
assert.ok(/useHoldRefresh\(async/.test(hook), "a held page reads its configuration again");
const { commandOutcome } = require("./command-outcome.ts");
for (const status of [200, 409, 500, 503, 504]) {
  for (const code of ["COMMAND_OUTCOME_UNKNOWN", "PUBLICATION_OUTCOME_UNKNOWN", "PUBLICATION_STATE_INCONSISTENT"]) {
    assert.strictEqual(commandOutcome(status, code), "unknown", `${code} ${status}`);
  }
}
for (const [status, code] of [[0, null], [408, null], [500, null], [502, null], [503, "A_NEW_CODE"], [502, "CONFIG_SERVICE_ANSWER_INVALID"]]) {
  assert.strictEqual(commandOutcome(status, code), "unknown", `${code} ${status} proves nothing`);
}
for (const code of ["PUBLICATION_LOCK_UNAVAILABLE", "CONFIG_COMMAND_UNAVAILABLE", "CONFIG_COMMAND_UNCONFIGURED"]) {
  assert.strictEqual(commandOutcome(503, code), "refused", code);
}
// Why the lock refusal is certain: it is given only before the publication is started.
const lock = workflow.slice(workflow.indexOf("async function withPublicationLock"), workflow.indexOf("async function publishLocked"));
assert.ok(lock.lastIndexOf('return "unavailable"') > 0 && lock.lastIndexOf('return "unavailable"') < lock.indexOf("return await fn();"));
// Why "unavailable" is certain for a publication: once it is claimed, a 5xx answer becomes unknown.
assert.ok(/published\.status >= 400 && published\.status < 500/.test(publish) && /return undetermined\("outcome_unknown"/.test(publish));
for (const lang of ["fa", "en"]) {
  const text = i18n.CONFIG_TEXT[lang];
  for (const key of ["err_NETWORK", "err_default", "err_COMMAND_OUTCOME_UNKNOWN", "err_PUBLICATION_OUTCOME_UNKNOWN", "err_PUBLICATION_STATE_INCONSISTENT", "err_READ_PENDING", "err_COMMAND_IN_FLIGHT"]) {
    assert.ok(text[key] && !/Nothing was|تغییری (انجام|ثبت) نشد|چیزی منتشر نشد/.test(text[key]), `${lang}.${key} claims nothing about the outcome`);
  }
  assert.notStrictEqual(i18n.configErrorText(lang, "COMMAND_OUTCOME_UNKNOWN"), text.err_default);
}

