/** What a publication does with its drafts for each answer of config-service. Database and service are in memory. */
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
require("ts-node").register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});

const ID = "00000000-0000-4000-8000-000000000001";
let draft;
let audits;
let sent;
let answers;
let approver = "approver";
let superAdmin = false;
/** The statements publishDrafts uses; any other statement fails the test. */
async function run(sql, params = []) {
  const rows = (list) => ({ rows: list, rowCount: list.length });
  if (/FROM admin_config_draft WHERE draft_id = ANY/.test(sql)) return rows([{ ...draft }]);
  if (/FROM admin_config_approval/.test(sql)) {
    return rows([{ draft_id: ID, approver_admin_actor_id: approver, decision: "approved", justification: null, decided_at: new Date(0), draft_revision: 2 }]);
  }
  if (/SELECT 1 FROM admin_config_draft WHERE publication_id/.test(sql) || /FROM admin_config_draft_event/.test(sql)) return rows([]);
  if (/SET publication_id = \$1/.test(sql)) draft.publication_id = params[0];
  else if (/SET publication_id = NULL/.test(sql)) draft.publication_id = null;
  else if (/SET status = 'published'/.test(sql)) {
    draft.status = "published";
    return rows([{ draft_id: ID, revision: 2, draft_payload: draft.draft_payload }]);
  } else if (!/INSERT INTO admin_config_draft_event/.test(sql)) throw new Error(`unexpected statement: ${sql}`);
  return rows([]);
}
class Unavailable extends Error {}
const stubs = {
  pg: { Pool: class { on() {} listenerCount() { return 1; } async connect() { return { on() {}, off() {}, release() {}, query: async () => ({ rows: [{ ok: true }] }) }; } } },
  "./admin-db": { adminDbUrl: () => "postgres://unused", ensureAdminSchema: async () => undefined, query: run, withAdminTransaction: (fn) => fn({ query: run }) },
  "./admin-audit": { writeAdminAudit: async (entry) => void audits.push(entry) },
  "./admin-auth-service": { logoutSession: async () => undefined },
  "./admin-permission-gate": {},
  "./admin-rbac": {},
  "./http": { clientIp: () => null },
  "./token-guard": {},
  "./operator-token": { OperatorTokenRefused: class extends Error {}, forgetOperatorTokens() {} },
  "./config-command-client": {
    ConfigCommandUnavailable: Unavailable,
    dispatchConfigCommand: async (input) => {
      sent.push(input);
      const next = answers.shift();
      assert.ok(next, `no answer prepared for ${input.method} ${input.path}`);
      return { status: next[0], body: next[1] };
    },
  },
};
const load = Module._load;
Module._load = function (request, parent, isMain) {
  if (parent?.filename?.endsWith("config-admin.ts") && request in stubs) return stubs[request];
  return load.call(this, request, parent, isMain);
};
const { publishDrafts } = require("./config-admin.ts");
Module._load = load;

const publish = (...list) => {
  answers = list;
  sent = [];
  audits = [];
  return publishDrafts({ headers: {} }, { session: { keycloakUserId: "publisher", sessionId: "s" }, permission: "config:publish", superAdmin }, [ID]);
};
const reset = () => {
  draft = {
    draft_id: ID, setting_key: "k", draft_payload: { value: 7, note: null }, status: "approved", created_by_admin_actor_id: "author", created_at: new Date(0),
    updated_at: new Date(0), published_config_version_id: null, revision: 2, author_ids: ["author"], base_version_no: "0", publication_id: null,
  };
};
const CURRENT = [200, { versionNo: 4 }];
const VERSION = { configVersionId: "v5", versionNo: 5 };
const REPLAYED = [409, { code: "OPERATOR_TOKEN_REPLAYED" }];
const posts = () => sent.filter((c) => c.method === "POST");

(async () => {
  // A used token does not say what the delivery before it did.
  reset();
  let result = await publish(CURRENT, REPLAYED);
  assert.deepEqual([result.status, result.body.code], [503, "PUBLICATION_OUTCOME_UNKNOWN"]);
  assert.doesNotMatch(result.body.message, /Nothing was/);
  const id = draft.publication_id;
  assert.ok(id && draft.status === "approved", "the drafts stay held under their id");
  assert.equal(posts().length, 1, "nothing is sent again by itself");
  assert.equal(audits.at(-1).detail.reason, "operator_token_replayed");

  // The operator repeats it. The service is asked first; while it cannot say, nothing is sent.
  result = await publish([503, {}]);
  assert.equal(result.body.code, "PUBLICATION_OUTCOME_UNKNOWN");
  assert.equal(draft.publication_id, id);
  assert.equal(posts().length, 0);
  // The earlier delivery had published: the drafts are finished without a second publication.
  result = await publish([200, VERSION]);
  assert.deepEqual([result.status, result.body.versionNo, draft.status], [200, 5, "published"]);
  assert.equal(sent[0].path, `/publications/${id}`);
  assert.equal(posts().length, 0);

  // It had not: the same id is used again, so a late first delivery cannot make a second version.
  reset();
  await publish(CURRENT, REPLAYED);
  const second = draft.publication_id;
  result = await publish([404, { code: "PUBLICATION_NOT_FOUND" }], CURRENT, [200, VERSION]);
  assert.equal(result.status, 200);
  assert.equal(posts()[0].body.publicationId, second);

  // "Not found" is true only for its moment: a retried id is kept when the state cannot be read or the
  // caller is refused, and freed only by a refusal that a late first delivery would get too.
  const NOT_FOUND = [404, { code: "PUBLICATION_NOT_FOUND" }];
  for (const [answers_, code, kept] of [
    [[[503, {}]], "PUBLICATION_OUTCOME_UNKNOWN", true],
    [[[401, { code: "OPERATOR_TOKEN_INVALID" }]], "OPERATOR_TOKEN_INVALID", true],
    [[CURRENT, [403, { code: "FORBIDDEN" }]], "FORBIDDEN", true],
    [[CURRENT, [401, { code: "OPERATOR_TOKEN_INVALID" }]], "OPERATOR_TOKEN_INVALID", true],
    [[CURRENT, REPLAYED], "PUBLICATION_OUTCOME_UNKNOWN", true],
    [[CURRENT, [409, { code: "CONFIG_VERSION_CONFLICT" }]], "CONFIG_VERSION_CONFLICT", false],
    [[CURRENT, [409, { code: "NO_CHANGE" }]], "NO_CHANGE", false],
  ]) {
    reset();
    await publish(CURRENT, REPLAYED);
    const held = draft.publication_id;
    result = await publish(NOT_FOUND, ...answers_);
    assert.equal(result.body.code, code);
    assert.equal(draft.publication_id, kept ? held : null, code);
  }
  // A new id was never sent: a state that cannot be read, or a refused caller, frees the drafts.
  for (const list of [[[503, {}]], [CURRENT, [403, { code: "FORBIDDEN" }]]]) {
    reset();
    await publish(...list);
    assert.equal(draft.publication_id, null);
  }

  // A real refusal still frees the drafts, and any other unproven answer still holds them.
  reset();
  result = await publish(CURRENT, [409, { code: "CONFIG_VERSION_CONFLICT" }]);
  assert.equal(result.body.code, "CONFIG_VERSION_CONFLICT");
  assert.equal(draft.publication_id, null);
  reset();
  result = await publish(CURRENT, [502, {}]);
  assert.equal(result.body.code, "PUBLICATION_OUTCOME_UNKNOWN");
  assert.ok(draft.publication_id);

  // An approval of an own draft counts only for the Super Admin who gave it, and is recorded as such (D-193, D-199).
  for (const [by, asSuperAdmin, code] of [["publisher", false, "APPROVAL_REQUIRED"], ["another", true, "APPROVAL_REQUIRED"], ["publisher", true, undefined]]) {
    reset();
    draft.author_ids = ["author", "publisher", "another"];
    approver = by;
    superAdmin = asSuperAdmin;
    result = await publish(CURRENT, [200, VERSION]);
    assert.equal(result.body.code, code);
    assert.equal(posts().length, code ? 0 : 1);
  }
  assert.equal(sent.every((input) => input.superAdmin === true), true, "config-service is told and checks the role itself");
  assert.equal(audits.at(-1).detail.changes[0].approval, "self");
  approver = "approver";
  reset();
  await publish(CURRENT, [200, VERSION]);
  assert.equal(audits.at(-1).detail.changes[0].approval, "independent");

  console.log("config-publication-outcome.test.cjs: ok");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
