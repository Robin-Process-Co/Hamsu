import "reflect-metadata";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign } from "crypto";
import { createServer } from "http";
import type { AddressInfo } from "net";
import { ValidationPipe, type INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "../../src/app.module";
import { setDocumentScanner } from "../../src/documents/scanner";
import { setDocumentStorage } from "../../src/documents/storage";
import { TRANSPORT_LIMIT_BYTES, useUploadParser } from "../../src/http/documents.controller";
import { approveOpportunity } from "../../src/opportunity/review";
import { query } from "../../src/infra/db";
import { DomainError } from "../../src/infra/errors";
import { setIdentityPort, type ParticipationContext } from "../../src/infra/identity";
import { test } from "../harness";
import { count, DEFAULT_CONFIG, draftInput, events, memoryStorage, PDF, resetDb, setConfig, state } from "./helpers";

const accounts = new Map<string, { accountId: string; context: ParticipationContext }>();
const sessionName = (cookie?: string) => /(?:^|;\s*)s=([a-z0-9]+)/.exec(cookie ?? "")?.[1];
function account(name: string, organizerAllowed = true): void {
  accounts.set(name, {
    accountId: randomUUID(),
    context: {
      partyId: randomUUID(), partyType: "legal_entity",
      organizer: { allowed: organizerAllowed, reasons: organizerAllowed ? [] : ["under_review"] },
      participant: { allowed: true, reasons: [] },
    },
  });
}
setIdentityPort({
  async resolveSession(headers) {
    const found = accounts.get(sessionName(headers.cookie) ?? "");
    if (!found) throw new DomainError("UNAUTHORIZED", "Session required", 401);
    return { userAccountId: found.accountId };
  },
  async participationContext(userAccountId) {
    for (const a of accounts.values()) if (a.accountId === userAccountId) return a.context;
    throw new Error("unknown account");
  },
  async sessionCsrfToken(cookie) {
    return `csrf-${sessionName(cookie)}`;
  },
});

const { adminRealm, rsaKey } = require("../../../../packages/shared/test/admin-tokens.cjs");
const realm = adminRealm({ audience: "hamsu-market-command", clientId: "market-command" });

let app: INestApplication | null = null;
let base = "";
async function start(): Promise<void> {
  if (app) return;
  Object.assign(process.env, realm.environment);
  process.env.MARKET_COMMAND_CLIENT_ID = "market-command";
  process.env.MARKET_COMMAND_AUDIENCE = "hamsu-market-command";
  process.env.IDEMPOTENCY_TTL_OPPORTUNITY_CREATE_SECONDS = "600";
  app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: false });
  useUploadParser(app as NestExpressApplication);
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }));
  await app.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
}

type CallOptions = { method?: string; session?: string; csrf?: string | null; key?: string | null; body?: unknown; headers?: Record<string, string> };
async function call(path: string, o: CallOptions = {}) {
  const method = o.method ?? "GET";
  const headers: Record<string, string> = { ...(o.headers ?? {}) };
  if (o.session) headers.cookie = `s=${o.session}`;
  if (o.session && method !== "GET" && o.csrf !== null) headers["x-hamsu-csrf"] = o.csrf ?? `csrf-${o.session}`;
  if (o.key) headers["idempotency-key"] = o.key;
  if (o.body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(base + path, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: (text ? JSON.parse(text) : null) as Record<string, any> };
}
const admin = (permission: string, extra: Record<string, string> = {}) => ({
  ...realm.headers(permission), ...extra,
});
async function fresh(): Promise<void> {
  await start();
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  accounts.clear();
}

test("http: session, CSRF, Idempotency-Key and If-Match are all enforced", async () => {
  await fresh();
  account("org");
  account("other");
  assert.equal((await call("/api/v1/opportunities")).status, 401);
  assert.equal((await call("/api/v1/opportunities", { method: "POST", body: draftInput() })).status, 401);
  const noCsrf = await call("/api/v1/opportunities", { method: "POST", session: "org", csrf: null, key: randomUUID(), body: draftInput() });
  assert.deepEqual([noCsrf.status, noCsrf.body.code], [403, "CSRF_TOKEN_INVALID"]);
  const stolen = await call("/api/v1/opportunities", { method: "POST", session: "org", csrf: "csrf-other", key: randomUUID(), body: draftInput() });
  assert.equal(stolen.status, 403);
  const noKey = await call("/api/v1/opportunities", { method: "POST", session: "org", body: draftInput() });
  assert.deepEqual([noKey.status, noKey.body.code], [400, "IDEMPOTENCY_KEY_REQUIRED"]);
  assert.equal(await count("opportunity"), 0);

  const key = randomUUID();
  const input = draftInput();
  const created = await call("/api/v1/opportunities", { method: "POST", session: "org", key, body: input });
  assert.equal(created.status, 201);
  const replay = await call("/api/v1/opportunities", { method: "POST", session: "org", key, body: input });
  assert.deepEqual([replay.status, replay.headers.get("idempotency-replayed"), replay.body.opportunityId], [201, "true", created.body.opportunityId]);
  assert.equal(await count("opportunity"), 1);
  const changed = await call("/api/v1/opportunities", { method: "POST", session: "org", key, body: { ...input, title: "Other" } });
  assert.deepEqual([changed.status, changed.body.code], [409, "IDEMPOTENCY_KEY_REUSED"]);

  const id = created.body.opportunityId;
  const noMatch = await call(`/api/v1/opportunities/${id}`, { method: "PATCH", session: "org", body: { title: "x" } });
  assert.deepEqual([noMatch.status, noMatch.body.code], [400, "IF_MATCH_REQUIRED"]);
  const stale = await call(`/api/v1/opportunities/${id}`, { method: "PATCH", session: "org", body: { title: "x" }, headers: { "if-match": "9" } });
  assert.deepEqual([stale.status, stale.body.code], [409, "VERSION_CONFLICT"]);
  const unknown = await call(`/api/v1/opportunities/${id}`, { method: "PATCH", session: "org", body: { organizerPartyId: randomUUID() }, headers: { "if-match": "1" } });
  assert.equal(unknown.status, 400);
  // Another account cannot see or change the draft.
  assert.equal((await call(`/api/v1/opportunities/${id}`, { session: "other" })).status, 404);
  assert.equal((await call(`/api/v1/opportunities/${id}/submit`, { method: "POST", session: "other", headers: { "if-match": "1" } })).status, 404);
});

test("http: an organizer under review cannot create or submit, and the reason is not leaked", async () => {
  await fresh();
  account("held", false);
  const res = await call("/api/v1/opportunities", { method: "POST", session: "held", key: randomUUID(), body: draftInput() });
  assert.equal(res.status, 403);
  assert.equal(JSON.stringify(res.body).includes("under_review"), false);
  assert.equal(await count("opportunity"), 0);
});

test("http: an account that identity does not allow as organizer is refused on create, edit and submit, and nothing of its draft changes", async () => {
  await fresh();
  account("org");
  const created = await call("/api/v1/opportunities", { method: "POST", session: "org", key: randomUUID(), body: draftInput() });
  assert.equal(created.status, 201);
  const id = created.body.opportunityId;
  const before = await state(id);
  // Identity now answers that this account may not act as organizer: verification is not complete, for example.
  accounts.get("org")!.context.organizer = { allowed: false, reasons: ["KYC_NOT_VERIFIED"] };
  const refused = {
    create: await call("/api/v1/opportunities", { method: "POST", session: "org", key: randomUUID(), body: draftInput() }),
    edit: await call(`/api/v1/opportunities/${id}`, { method: "PATCH", session: "org", key: randomUUID(), body: { title: "Changed" }, headers: { "if-match": "1" } }),
    submit: await call(`/api/v1/opportunities/${id}/submit`, { method: "POST", session: "org", key: randomUUID(), headers: { "if-match": "1" } }),
  };
  for (const [command, res] of Object.entries(refused)) {
    assert.deepEqual([res.status, res.body.code], [403, "ORGANIZER_NOT_ALLOWED"], command);
    assert.equal(JSON.stringify(res.body).includes("KYC_NOT_VERIFIED"), false, `${command}: the reason is not leaked`);
  }
  assert.equal(await count("opportunity"), 1);
  assert.equal(await state(id), before);
  assert.equal(await count("opportunity WHERE title = 'Changed'"), 0);
  // Reading its own draft is not a command and stays possible.
  assert.equal((await call(`/api/v1/opportunities/${id}`, { session: "org" })).status, 200);
  assert.equal((await call("/api/v1/opportunities/mine", { session: "org" })).status, 200);
});

test("http D-362: where only test accounts may act, create, edit, submit and cancel of another account are refused and change nothing; reads stay", async () => {
  await fresh();
  account("org");
  account("listed");
  accounts.get("listed")!.context.syntheticTest = true;
  const create = (session: string) => call("/api/v1/opportunities", { method: "POST", session, key: randomUUID(), body: draftInput() });
  const created = await create("org");
  assert.equal(created.status, 201);
  const id = created.body.opportunityId;
  const before = await state(id);
  const environment = process.env.HAMSU_APP_ENV;
  try {
    // Stage, an environment without a name and one with an unknown name: the same rule.
    for (const name of ["stage", undefined, "Production", ""]) {
      if (name === undefined) delete process.env.HAMSU_APP_ENV; else process.env.HAMSU_APP_ENV = name;
      const opportunities = await count("opportunity");
      // Allowed as organizer by identity, and still refused; so is anything but the exact boolean.
      for (const stated of [undefined, false, "true", 1] as unknown[]) {
        accounts.get("org")!.context.syntheticTest = stated as boolean | undefined;
        const refused = {
          create: await create("org"),
          edit: await call(`/api/v1/opportunities/${id}`, { method: "PATCH", session: "org", key: randomUUID(), body: { title: "Changed" }, headers: { "if-match": "1" } }),
          submit: await call(`/api/v1/opportunities/${id}/submit`, { method: "POST", session: "org", key: randomUUID(), headers: { "if-match": "1" } }),
          cancel: await call(`/api/v1/opportunities/${id}/cancel`, { method: "POST", session: "org", key: randomUUID(), body: {} }),
        };
        for (const [command, res] of Object.entries(refused)) {
          assert.deepEqual([res.status, res.body.code], [403, "SYNTHETIC_ACCOUNT_REQUIRED"], `${name} ${String(stated)} ${command}`);
        }
      }
      assert.equal(await count("opportunity"), opportunities);
      assert.equal(await state(id), before);
      assert.equal((await call(`/api/v1/opportunities/${id}`, { session: "org" })).status, 200);
      // A document's download link is a read: it is answered for what it is (here an unknown document), not refused by this rule.
      assert.notEqual((await call(`/api/v1/opportunities/documents/${randomUUID()}/download`, { method: "POST", session: "org", key: randomUUID() })).body.code, "SYNTHETIC_ACCOUNT_REQUIRED");
      // A listed account passes in each of these environments.
      assert.equal((await create("listed")).status, 201, String(name));
    }
    // The listing ended: the next command is refused.
    accounts.get("listed")!.context.syntheticTest = false;
    assert.equal((await create("listed")).body.code, "SYNTHETIC_ACCOUNT_REQUIRED");
    // Where the environment's own gates decide, this rule adds nothing.
    for (const name of ["development", "production"]) {
      process.env.HAMSU_APP_ENV = name;
      assert.equal((await create("org")).status, 201, name);
    }
  } finally {
    if (environment === undefined) delete process.env.HAMSU_APP_ENV; else process.env.HAMSU_APP_ENV = environment;
  }
});

test("http internal: no token, a forged token, a wrong audience or a wrong client are refused", async () => {
  await fresh();
  account("org");
  const created = await call("/api/v1/opportunities", { method: "POST", session: "org", key: randomUUID(), body: draftInput() });
  const path = `/internal/marketplace/opportunities/${created.body.opportunityId}/cancel`;
  const body = { reason: "Regulatory hold" };
  const token = realm.service;
  const headers = { "x-admin-permission": "opportunity:cancel", "x-admin-operator-token": realm.operator() };
  const other = rsaKey("k1");
  const attempts: Array<[string | undefined, number]> = [
    [undefined, 401],
    ["Bearer not-a-jwt", 401],
    [`Bearer ${token({}, other)}`, 401],
    [`Bearer ${token({ exp: Math.floor(Date.now() / 1000) - 45 })}`, 401],
    [`Bearer ${token({ iss: "https://main-idp.test/realms/hamsu" })}`, 401],
    [`Bearer ${token({ aud: "hamsu-kyc-command" })}`, 401],
    [`Bearer ${token({ azp: "kyc-command", client_id: "kyc-command" })}`, 403],
  ];
  for (const [authorization, expected] of attempts) {
    const res = await call(path, { method: "POST", body, headers: { ...headers, ...(authorization ? { authorization } : {}) } });
    assert.equal(res.status, expected, String(authorization).slice(0, 30));
  }
  // A Main session is not a command credential.
  assert.equal((await call(path, { method: "POST", session: "org", body, headers })).status, 401);
  assert.equal(await state(created.body.opportunityId), "Draft");
});

test("http internal: commands without an approved permission key are refused for every caller", async () => {
  await fresh();
  account("org");
  const created = await call("/api/v1/opportunities", { method: "POST", session: "org", key: randomUUID(), body: draftInput() });
  const id = created.body.opportunityId;
  await call(`/api/v1/opportunities/${id}/submit`, { method: "POST", session: "org", headers: { "if-match": "1" } });
  assert.equal(await state(id), "Pending approval");
  const refused: Array<[string, string, unknown?]> = [
    ["GET", "/internal/marketplace/opportunities"],
    ["GET", `/internal/marketplace/opportunities/${id}`],
    ["POST", `/internal/marketplace/opportunities/${id}/approve`],
    ["POST", `/internal/marketplace/opportunities/${id}/reject`, { reason: "Not acceptable" }],
  ];
  for (const [method, path, body] of refused) {
    for (const permission of ["opportunity:cancel", "opportunity:approve", "*", "super_admin"]) {
      const res = await call(path, { method, body, headers: admin(permission) });
      assert.deepEqual([res.status, res.body.code], [403, "PERMISSION_KEY_NOT_APPROVED"], `${path} ${permission}`);
    }
  }
  assert.equal(await state(id), "Pending approval");

  // D-191: the review key opens the two reads, and neither decision.
  const list = await call("/internal/marketplace/opportunities", { headers: admin("opportunity:review") });
  assert.deepEqual([list.status, list.body.items.map((i: { opportunityId: string }) => i.opportunityId)], [200, [id]]);
  assert.equal((await call(`/internal/marketplace/opportunities/${id}`, { headers: admin("opportunity:review") })).status, 200);
  for (const [method, path, body] of refused.filter(([method]) => method === "POST")) {
    const res = await call(path, { method, body, headers: admin("opportunity:review") });
    assert.deepEqual([res.status, res.body.code], [403, "PERMISSION_KEY_NOT_APPROVED"], path);
  }
  assert.equal((await call("/internal/marketplace/opportunities", { headers: { "x-admin-permission": "opportunity:review", "x-admin-operator-token": realm.operator() } })).status, 401);
  assert.equal((await call("/internal/marketplace/opportunities", { session: "org", headers: { "x-admin-permission": "opportunity:review" } })).status, 401);
  assert.equal(await state(id), "Pending approval");

  // Configuration cannot activate an unresolved command over HTTP either (TASK 14N).
  const names = ["MARKET_COMMAND_KEY_OPPORTUNITY_REVIEW", "MARKET_COMMAND_KEY_OPPORTUNITY_APPROVE", "MARKET_COMMAND_KEY_OPPORTUNITY_REJECT"];
  for (const name of names) process.env[name] = "opportunity:approve";
  try {
    for (const [method, path, body] of refused) {
      for (const permission of ["opportunity:approve", "opportunity:cancel"]) {
        const res = await call(path, { method, body, headers: admin(permission) });
        assert.deepEqual([res.status, res.body.code], [403, "PERMISSION_KEY_NOT_APPROVED"], `configured ${path} ${permission}`);
      }
    }
  } finally {
    for (const name of names) delete process.env[name];
  }
  assert.equal(await state(id), "Pending approval");
  // The caller is authenticated before the permission is looked at: no bearer, no answer about keys.
  const anonymous = await call(`/internal/marketplace/opportunities/${id}/approve`, { method: "POST", headers: { "x-admin-permission": "opportunity:approve", "x-admin-operator-token": realm.operator() } });
  assert.equal(anonymous.status, 401);
});

test("http internal D-362: approve and reject open on Stage with its setting only, for the Super Admin and for opportunities of listed test accounts", async () => {
  await fresh();
  const { requireStageReviewSetting, stageReviewOpen } = require("../../src/infra/stage-review");
  // The setting: the exact word, on Stage only; any other combination that is not "off" stops the start.
  assert.deepEqual([
    stageReviewOpen({}), stageReviewOpen({ HAMSU_APP_ENV: "stage" }), stageReviewOpen({ HAMSU_APP_ENV: "stage", STAGE_OPPORTUNITY_REVIEW_ENABLED: "TRUE" }),
    stageReviewOpen({ HAMSU_APP_ENV: "production", STAGE_OPPORTUNITY_REVIEW_ENABLED: "true" }), stageReviewOpen({ STAGE_OPPORTUNITY_REVIEW_ENABLED: "true" }),
    stageReviewOpen({ HAMSU_APP_ENV: "stage", STAGE_OPPORTUNITY_REVIEW_ENABLED: "true" }),
  ], [false, false, false, false, false, true]);
  for (const env of [{}, { HAMSU_APP_ENV: "production", STAGE_OPPORTUNITY_REVIEW_ENABLED: "false" }, { HAMSU_APP_ENV: "stage", STAGE_OPPORTUNITY_REVIEW_ENABLED: "true" }]) requireStageReviewSetting(env);
  for (const env of [{ HAMSU_APP_ENV: "production", STAGE_OPPORTUNITY_REVIEW_ENABLED: "true" }, { STAGE_OPPORTUNITY_REVIEW_ENABLED: "true" }, { HAMSU_APP_ENV: "stage", STAGE_OPPORTUNITY_REVIEW_ENABLED: "yes" }, { HAMSU_APP_ENV: "stage", STAGE_OPPORTUNITY_REVIEW_ENABLED: "" }]) {
    assert.throws(() => requireStageReviewSetting(env), /Stage only/, JSON.stringify(env));
  }

  const submitted = async (name: string): Promise<string> => {
    account(name);
    const created = await call("/api/v1/opportunities", { method: "POST", session: name, key: randomUUID(), body: draftInput() });
    await call(`/api/v1/opportunities/${created.body.opportunityId}/submit`, { method: "POST", session: name, headers: { "if-match": "1" } });
    assert.equal(await state(created.body.opportunityId), "Pending approval");
    return created.body.opportunityId;
  };
  const real = await submitted("real");
  const test1 = await submitted("testa");
  const test2 = await submitted("testb");
  accounts.get("testa")!.context.syntheticTest = true;
  accounts.get("testb")!.context.syntheticTest = true;
  const SUPER = { realm_access: { roles: ["super_admin"] } };
  const superAdmin = (permission: string, claims: object = {}) => realm.headers(permission, { ...SUPER, ...claims });
  const approve = (id: string, headers: Record<string, string>) => call(`/internal/marketplace/opportunities/${id}/approve`, { method: "POST", headers });
  const reject = (id: string, headers: Record<string, string>) => call(`/internal/marketplace/opportunities/${id}/reject`, { method: "POST", headers, body: { reason: "Not acceptable" } });
  const saved = [process.env.HAMSU_APP_ENV, process.env.STAGE_OPPORTUNITY_REVIEW_ENABLED];
  try {
    // Every server but Stage, and Stage without the exact word: refused for the Super Admin too.
    for (const [environment, setting] of [[undefined, undefined], ["stage", undefined], ["stage", "false"], ["production", "true"], ["development", "true"], ["stage", "TRUE"]] as const) {
      for (const [name, value] of [["HAMSU_APP_ENV", environment], ["STAGE_OPPORTUNITY_REVIEW_ENABLED", setting]] as const) {
        if (value === undefined) delete process.env[name]; else process.env[name] = value;
      }
      for (const res of [await approve(test1, superAdmin("opportunity:approve")), await reject(test1, superAdmin("opportunity:reject"))]) {
        assert.deepEqual([res.status, res.body.code], [403, "PERMISSION_KEY_NOT_APPROVED"], `${environment} ${setting}`);
      }
    }
    process.env.HAMSU_APP_ENV = "stage";
    process.env.STAGE_OPPORTUNITY_REVIEW_ENABLED = "true";

    // Another permission, and an operator who is not the Super Admin whatever is stated.
    for (const permission of ["opportunity:review", "opportunity:reject", "opportunity:cancel", "super_admin", "*"]) {
      assert.deepEqual([(await approve(test1, superAdmin(permission))).body.code], ["PERMISSION_KEY_NOT_APPROVED"], permission);
    }
    assert.equal((await reject(test1, superAdmin("opportunity:approve"))).body.code, "PERMISSION_KEY_NOT_APPROVED");
    for (const res of [await approve(test1, realm.headers("opportunity:approve")), await reject(test1, realm.headers("opportunity:reject", { realm_access: { roles: ["admin", "approver"] } })),
      await approve(test1, { ...realm.headers("opportunity:approve"), "x-admin-role": "super_admin" })]) {
      assert.deepEqual([res.status, res.body.code], [403, "SUPER_ADMIN_ONLY"]);
    }
    // No tokens: no answer about keys.
    assert.equal((await call(`/internal/marketplace/opportunities/${test1}/approve`, { method: "POST", headers: { "x-admin-permission": "opportunity:approve" } })).status, 401);

    // An opportunity of an account that is not a listed test account is never decided here; no answer of identity is a refusal too.
    for (const res of [await approve(real, superAdmin("opportunity:approve")), await reject(real, superAdmin("opportunity:reject"))]) {
      assert.deepEqual([res.status, res.body.code], [403, "SYNTHETIC_ACCOUNT_REQUIRED"]);
    }
    const known = accounts.get("testa")!;
    accounts.delete("testa");
    assert.deepEqual([(await approve(test1, superAdmin("opportunity:approve"))).status, (await approve(test1, superAdmin("opportunity:approve"))).body.code], [503, "SYNTHETIC_STANDING_UNAVAILABLE"]);
    accounts.set("testa", known);
    // The test account now acts for another party than the organizer of the opportunity: refused.
    const party = known.context.partyId;
    known.context.partyId = randomUUID();
    assert.equal((await approve(test1, superAdmin("opportunity:approve"))).body.code, "SYNTHETIC_ACCOUNT_REQUIRED");
    known.context.partyId = party;
    assert.equal((await approve(randomUUID(), superAdmin("opportunity:approve"))).status, 404);
    // D-018 stands: never the organizer's own account.
    assert.equal((await approve(test1, superAdmin("opportunity:approve", { sub: known.accountId }))).body.code, "SELF_APPROVAL_FORBIDDEN");
    assert.deepEqual([await state(real), await state(test1), await state(test2), await count("opportunity_approval")], ["Pending approval", "Pending approval", "Pending approval", 0]);

    // The decision: recorded with the operator of the token; an operator token works once.
    const once = superAdmin("opportunity:approve");
    const approved = await approve(test1, once);
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    assert.deepEqual([approved.body.state, approved.body.approvals], [await state(test1), 1]);
    assert.equal(await state(test1), "Published");
    assert.deepEqual([(await approve(test2, once)).status, (await approve(test2, once)).body.code], [409, "OPERATOR_TOKEN_REPLAYED"]);
    const rejected = await reject(test2, superAdmin("opportunity:reject"));
    assert.equal(rejected.status, 200, JSON.stringify(rejected.body));
    assert.equal(await state(test2), "Draft");
    assert.deepEqual(
      await query("SELECT opportunity_id, approver_actor_id, decision FROM opportunity_approval ORDER BY decision"),
      [{ opportunity_id: test1, approver_actor_id: "operator-7", decision: "approved" }, { opportunity_id: test2, approver_actor_id: "operator-7", decision: "rejected" }],
    );
    assert.equal(await state(real), "Pending approval");

    // Switched off again: closed at once.
    process.env.STAGE_OPPORTUNITY_REVIEW_ENABLED = "false";
    assert.equal((await approve(real, superAdmin("opportunity:approve"))).body.code, "PERMISSION_KEY_NOT_APPROVED");
  } finally {
    for (const [i, name] of ["HAMSU_APP_ENV", "STAGE_OPPORTUNITY_REVIEW_ENABLED"].entries()) {
      if (saved[i] === undefined) delete process.env[name]; else process.env[name] = saved[i];
    }
  }
});

test("http internal: administrative cancellation works with the approved key and needs a reason (D-075)", async () => {
  await fresh();
  account("org");
  const created = await call("/api/v1/opportunities", { method: "POST", session: "org", key: randomUUID(), body: draftInput() });
  const id = created.body.opportunityId;
  const path = `/internal/marketplace/opportunities/${id}/cancel`;
  const early = await call(path, { method: "POST", body: { reason: "Too early" }, headers: admin("opportunity:cancel") });
  assert.deepEqual([early.status, early.body.code], [409, "NOT_CANCELLABLE"]); // a draft is the organizer's to discard
  await call(`/api/v1/opportunities/${id}/submit`, { method: "POST", session: "org", headers: { "if-match": "1" } });
  // Approval has no approved permission key, so no HTTP caller can perform it. The test moves the
  // opportunity with the domain function directly: simulated authorization, test code only.
  await approveOpportunity(id, "operator-7", null);
  assert.equal(await state(id), "Published");
  const noReason = await call(path, { method: "POST", body: {}, headers: admin("opportunity:cancel") });
  assert.equal(noReason.status, 400);
  const done = await call(path, { method: "POST", body: { reason: "Regulatory hold on the product" }, headers: admin("opportunity:cancel") });
  assert.deepEqual([done.status, done.body.state], [200, "Cancelled"]);
  const audit = await call(path, { method: "POST", body: { reason: "again" }, headers: admin("opportunity:cancel") });
  assert.equal(audit.status, 409);
  assert.deepEqual((await events("opportunity.cancelled", id)).map((e) => e.cancelled_by), ["admin"]);
  assert.equal(await count("opportunity_cancellation WHERE cancelled_by_actor_id = 'admin:operator-7'"), 1);
});

test("http internal: the operator comes from the token only, and a sensitive command takes each token once (D-161)", async () => {
  await fresh();
  account("org");
  const created = await call("/api/v1/opportunities", { method: "POST", session: "org", key: randomUUID(), body: draftInput() });
  const id = created.body.opportunityId;
  const path = `/internal/marketplace/opportunities/${id}/cancel`;
  const body = { reason: "Regulatory hold on the product" };
  const send = (headers: Record<string, string>, payload: unknown = body) => call(path, { method: "POST", body: payload, headers });

  const { "x-admin-operator-token": _omitted, ...serviceOnly } = admin("opportunity:cancel");
  const named = await send({ ...serviceOnly, "x-admin-operator-id": "operator-7" });
  assert.deepEqual([named.status, named.body.code], [401, "OPERATOR_TOKEN_INVALID"], "a stated operator is not an operator");
  const other = await send(admin("opportunity:cancel", { "x-admin-operator-id": "operator-8" }));
  assert.deepEqual([other.status, other.body.code], [403, "OPERATOR_MISMATCH"]);

  // The token is spent by a command that fails, too.
  const headers = admin("opportunity:cancel");
  const failed = await send(headers);
  assert.deepEqual([failed.status, failed.body.code], [409, "NOT_CANCELLABLE"]);
  const again = await send(headers);
  assert.deepEqual([again.status, again.body.code], [409, "OPERATOR_TOKEN_REPLAYED"]);
  assert.equal(await state(id), "Draft");

  // Parallel use of one token runs the command at most once.
  const shared = admin("opportunity:cancel");
  const results = await Promise.all([1, 2, 3, 4].map(() => send(shared)));
  assert.equal(results.filter((r) => r.body.code === "OPERATOR_TOKEN_REPLAYED").length, 3, JSON.stringify(results.map((r) => r.status)));

  // A read may reuse its token.
  const read = admin("catalog:view");
  for (let i = 0; i < 2; i += 1) assert.equal((await call("/internal/marketplace/catalog", { headers: read })).status, 200);
});

test("http internal: the four catalog and document keys are independent and no wildcard stands for them (D-149)", async () => {
  await fresh();
  const routes: Array<[string, string]> = [
    ["/internal/marketplace/catalog", "catalog:view"],
    ["/internal/marketplace/documents?opportunityId=" + randomUUID(), "opportunity_document:review"],
  ];
  const keys = ["catalog:view", "catalog:manage", "catalog:publish", "opportunity_document:review", "opportunity:cancel", "*", "super_admin"];
  for (const [path, own] of routes) {
    for (const key of keys) {
      const res = await call(path, { method: "GET", headers: admin(key) });
      if (key === own) assert.equal(res.status, 200, `${path} ${key}`);
      else assert.deepEqual([res.status, res.body.code], [403, "PERMISSION_KEY_NOT_APPROVED"], `${path} ${key}`);
    }
    // Configuration cannot move an approved command to another key.
    process.env.MARKET_COMMAND_KEY_CATALOG_READ = "opportunity:cancel";
    process.env.MARKET_COMMAND_KEY_DOCUMENT_REVIEW = "opportunity:cancel";
    const moved = await call(path, { method: "GET", headers: admin("opportunity:cancel") });
    delete process.env.MARKET_COMMAND_KEY_CATALOG_READ;
    delete process.env.MARKET_COMMAND_KEY_DOCUMENT_REVIEW;
    assert.equal(moved.status, 403, `${path} configured override`);
  }
});

test("http upload: D-156 file limit and 12 MiB transport ceiling; session, CSRF and signature still apply", async () => {
  await fresh();
  account("org");
  process.env.DOCUMENT_URL_SIGNING_KEY = "test-signing-key-0123456789abcdef0123456789";
  const storage = memoryStorage();
  setDocumentStorage(storage);
  setDocumentScanner({ scan: async () => ({ clean: true as const }) });
  const created = await call("/api/v1/opportunities", { method: "POST", session: "org", key: randomUUID(), body: draftInput() });
  assert.equal(created.status, 201);
  const path = `/api/v1/opportunities/${created.body.opportunityId}/documents?kind=opportunity`;
  const sized = (bytes: number) => Buffer.concat([PDF, Buffer.alloc(bytes - PDF.length, 0x20)]);
  const upload = async (body: Buffer, o: { session?: string | null; type?: string; csrf?: boolean } = {}) => {
    const headers: Record<string, string> = { "content-type": o.type ?? "application/pdf", "x-filename": encodeURIComponent("گواهی.pdf") };
    const session = o.session === undefined ? "org" : o.session;
    if (session) headers.cookie = `s=${session}`;
    if (session && o.csrf !== false) headers["x-hamsu-csrf"] = `csrf-${session}`;
    const res = await fetch(base + path, { method: "POST", headers, body });
    const text = await res.text();
    let json: Record<string, any> = {};
    try { json = JSON.parse(text); } catch { json = {}; }
    return { status: res.status, code: json.code as string | undefined };
  };
  assert.equal(TRANSPORT_LIMIT_BYTES, 12_582_912);
  const exact = await upload(sized(10_485_760));
  assert.equal(exact.status, 201, `exact 10 MiB: ${exact.code}`);
  assert.deepEqual(await upload(sized(10_485_761)), { status: 422, code: "DOCUMENT_TOO_LARGE" });
  assert.deepEqual(await upload(sized(12_582_912)), { status: 422, code: "DOCUMENT_TOO_LARGE" });
  assert.equal((await upload(sized(12_582_913))).status, 413);
  assert.equal((await upload(sized(1_000), { session: null })).status, 401);
  assert.equal((await upload(sized(1_000), { csrf: false })).status, 403);
  assert.deepEqual(await upload(Buffer.from("MZ not a pdf"), {}), { status: 422, code: "DOCUMENT_TYPE_NOT_ALLOWED" });
  setDocumentStorage(null);
  assert.deepEqual(await upload(sized(1_000)), { status: 503, code: "DOCUMENT_STORAGE_UNAVAILABLE" });
  assert.equal(storage.objects.size, 1);
});

test("http: an account without a trading party looks at the market and can do nothing else (D-172)", async () => {
  await fresh();
  account("org");
  account("visitor", false);
  Object.assign(accounts.get("visitor")!.context, { partyId: null, participant: { allowed: false, reasons: ["IDENTITY_NOT_VERIFIED"] } });
  account("observer", false);
  accounts.get("observer")!.context.participant = { allowed: false, reasons: ["PARTICIPATION_NOT_ACTIVATED"] };
  const created = await call("/api/v1/opportunities", { method: "POST", session: "org", key: randomUUID(), body: draftInput() });
  const id = created.body.opportunityId;
  for (const path of ["/api/v1/opportunities", "/api/v1/opportunities/mine"]) {
    const list = await call(path, { session: "visitor" });
    assert.deepEqual([list.status, list.body.items], [200, []], path);
  }
  assert.equal((await call("/api/v1/opportunities/catalog", { session: "visitor" })).status, 200);
  // A draft of someone else does not exist for them.
  for (const path of [`/api/v1/opportunities/${id}`, `/api/v1/opportunities/${id}/documents`, `/api/v1/opportunities/${id}/compliance`]) {
    assert.equal((await call(path, { session: "visitor" })).status, 404, path);
  }
  const commands: Array<[string, string, unknown]> = [
    ["POST", "/api/v1/opportunities", draftInput()], ["PATCH", `/api/v1/opportunities/${id}`, { title: "x" }],
    ["POST", `/api/v1/opportunities/${id}/submit`, undefined], ["POST", `/api/v1/opportunities/${id}/cancel`, { reason: "x" }],
    ["PUT", `/api/v1/opportunities/${id}/compliance`, { declared: {} }], ["POST", `/api/v1/opportunities/${id}/documents?kind=offer`, undefined],
    ["POST", `/api/v1/opportunities/documents/${randomUUID()}/download`, undefined], ["DELETE", `/api/v1/opportunities/documents/${randomUUID()}`, undefined],
  ];
  const before = await count("opportunity");
  for (const [method, path, body] of commands) {
    const answer = await call(path, { method, session: "visitor", key: randomUUID(), body, headers: { "if-match": "1" } });
    assert.deepEqual([answer.status, answer.body.code], [403, "TRADING_PARTY_NOT_ESTABLISHED"], `${method} ${path}`);
  }
  // A known party that may not take part now does not leave offer evidence either.
  for (const [method, path, body] of commands.slice(4, 6)) {
    const answer = await call(path, { method, session: "observer", body });
    assert.deepEqual([answer.status, answer.body.code], [403, "PARTICIPATION_NOT_ALLOWED"], `${method} ${path}`);
  }
  assert.equal(await count("opportunity"), before);
  assert.equal(await count("participant_compliance"), 0);
});

test("http: while participation is closed an organizer cannot cancel or delete; its own restriction does not stop it (D-195)", async () => {
  await fresh();
  account("org");
  const id = (await call("/api/v1/opportunities", { method: "POST", session: "org", key: randomUUID(), body: draftInput() })).body.opportunityId;
  const cancel = () => call(`/api/v1/opportunities/${id}/cancel`, { method: "POST", session: "org", body: { reason: "x" } });
  const remove = () => call(`/api/v1/opportunities/documents/${randomUUID()}`, { method: "DELETE", session: "org" });
  const refuse = (reason: string) => {
    const { context } = accounts.get("org")!;
    context.organizer = { allowed: false, reasons: [reason] };
    context.participant = { allowed: false, reasons: [reason] };
  };
  refuse("PARTICIPATION_NOT_ACTIVATED");
  const create = await call("/api/v1/opportunities", { method: "POST", session: "org", key: randomUUID(), body: draftInput() });
  assert.deepEqual([create.status, create.body.code], [403, "ORGANIZER_NOT_ALLOWED"]);
  for (const answer of [await cancel(), await remove()]) {
    assert.deepEqual([answer.status, answer.body.code], [403, "PARTICIPATION_NOT_ALLOWED"]);
  }
  // Reading one's own documents stays open: past the gate, this one does not exist.
  assert.equal((await call(`/api/v1/opportunities/documents/${randomUUID()}/download`, { method: "POST", session: "org" })).status, 404);
  refuse("under_review");
  assert.equal((await remove()).status, 404);
  assert.equal((await cancel()).status, 200);
});

test("http document scan state D-343: a service read for the one listed client of its audience; counts and times only, closed until configured", async () => {
  await fresh();
  const PATH = "/internal/document-scan/state";
  const NAMES = ["DOCUMENT_SCAN_READ_OIDC_ISSUER", "DOCUMENT_SCAN_READ_JWKS_URL", "DOCUMENT_SCAN_READ_AUDIENCE", "DOCUMENT_SCAN_READ_CLIENTS"];
  const saved = NAMES.map((name) => [name, process.env[name]] as const);
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const keys = createServer((_req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "scan-state-test" }] }));
  });
  await new Promise<void>((resolve) => keys.listen(0, "127.0.0.1", resolve));
  const issuer = `http://127.0.0.1:${(keys.address() as AddressInfo).port}`;
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const bearer = (claims: object = {}) => {
    const client = "svc-identity-service";
    const data = `${part({ alg: "RS256", kid: "scan-state-test" })}.${part({
      iss: issuer, aud: "hamsu-document-scan-read", azp: client, exp: Math.floor(Date.now() / 1000) + 60, preferred_username: `service-account-${client}`, ...claims,
    })}`;
    return { authorization: `Bearer ${data}.${sign("RSA-SHA256", Buffer.from(data), privateKey).toString("base64url")}` };
  };
  const settings = {
    DOCUMENT_SCAN_READ_OIDC_ISSUER: issuer, DOCUMENT_SCAN_READ_JWKS_URL: `${issuer}/certs`,
    DOCUMENT_SCAN_READ_AUDIENCE: "hamsu-document-scan-read", DOCUMENT_SCAN_READ_CLIENTS: "svc-identity-service",
  };
  const file = (status: string, uploadedAt: string, scannedAt: string | null) =>
    query(
      `INSERT INTO document (document_id, storage_key, original_filename, content_type, size_bytes, sha256, scan_status, scanned_at, uploaded_by_account_id, uploaded_by_party_id, uploaded_at)
       VALUES ($1, $2, 'synthetic.pdf', 'application/pdf', 1, repeat('0', 64), $3, $4, $5, $6, $7)`,
      [randomUUID(), randomUUID(), status, scannedAt, randomUUID(), randomUUID(), uploadedAt]);
  try {
    // Closed: with any one setting missing nobody reads, also with a token that would be valid.
    for (const name of NAMES) delete process.env[name];
    for (const missing of [null, ...NAMES]) {
      Object.assign(process.env, missing === null ? {} : settings);
      if (missing !== null) delete process.env[missing];
      const closed = await call(PATH, { headers: bearer() });
      assert.deepEqual([closed.status, closed.body?.code, closed.body?.waiting_files], [503, "SERVICE_CALLER_UNCONFIGURED", undefined], String(missing));
    }
    Object.assign(process.env, settings);

    // No file yet, and no scanner.
    setDocumentScanner(null);
    const empty = await call(PATH, { headers: bearer() });
    assert.deepEqual([empty.status, empty.headers.get("cache-control")], [200, "no-store"]);
    assert.deepEqual(empty.body, { waiting_files: 0, oldest_waiting_at: null, last_verdict_at: null, scanner_configured: false });

    // Waiting are the files without a verdict, pending or failed; the last verdict is the newest of clean and infected.
    await file("pending", "2031-05-02T08:00:00.000Z", null);
    await file("failed", "2031-05-01T08:00:00.000Z", null);
    await file("clean", "2031-04-01T08:00:00.000Z", "2031-04-01T08:01:00.000Z");
    await file("infected", "2031-04-02T08:00:00.000Z", "2031-04-02T08:03:00.000Z");
    setDocumentScanner({ scan: async () => ({ clean: true as const }) });
    const state = await call(PATH, { headers: bearer() });
    assert.deepEqual(state.body, {
      waiting_files: 2, oldest_waiting_at: "2031-05-01T08:00:00.000Z", last_verdict_at: "2031-04-02T08:03:00.000Z", scanner_configured: true,
    });

    // No token, a Main session, a token for another audience, another service, an operator's claims.
    account("org");
    const other = "svc-competition-service";
    const refusals: Array<[CallOptions, number]> = [
      [{}, 401],
      [{ session: "org" }, 401],
      [{ headers: { authorization: "Bearer not-a-token" } }, 401],
      [{ headers: bearer({ aud: "hamsu-participation-read" }) }, 401],
      [{ headers: bearer({ exp: Math.floor(Date.now() / 1000) - 5 }) }, 401],
      [{ headers: bearer({ azp: other, preferred_username: `service-account-${other}` }) }, 403],
      [{ headers: bearer({ preferred_username: "operator-7", realm_access: { roles: ["super_admin"] } }) }, 403],
    ];
    for (const [attempt, status] of refusals) {
      const res = await call(PATH, attempt);
      assert.equal(res.status, status, JSON.stringify([attempt.headers ? Object.keys(attempt.headers) : attempt, res.body?.code]));
      assert.equal(res.body?.waiting_files, undefined);
    }
    // A read: no file changed.
    assert.equal(await count("document WHERE scan_status IN ('pending', 'failed')"), 2);
  } finally {
    await new Promise((resolve) => keys.close(resolve));
    setDocumentScanner(undefined);
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test("http reports D-361: the read key opens the two reads and nothing else; export stays refused for every caller", async () => {
  await fresh();
  const BASE = "/internal/marketplace/reports/opportunities";
  const Q = "from=2026-03-01&to=2026-03-31";
  const READS = [`${BASE}?${Q}`, `${BASE}/records?${Q}`];
  const EXPORT = `${BASE}/records?${Q}&export=true`;
  for (const path of [...READS, EXPORT]) {
    for (const permission of ["report_market:export", "report_finance:view", "opportunity:review", "*", "super_admin", ...(path === EXPORT ? ["report_market:view"] : [])]) {
      const refused = await call(path, { headers: admin(permission) });
      assert.deepEqual([refused.status, refused.body.code], [403, "PERMISSION_KEY_NOT_APPROVED"], `${path} ${permission}`);
    }
    // Without both tokens there is no answer about keys.
    assert.equal((await call(path, { headers: { "x-admin-permission": "report_market:view" } })).status, 401, path);
    assert.equal((await call(path, { headers: { "x-admin-permission": "report_market:view", "x-admin-operator-token": realm.operator() } })).status, 401, path);
  }
  for (const path of READS) {
    const read = await call(path, { headers: admin("report_market:view") });
    assert.equal(read.status, 200, `${path} ${JSON.stringify(read.body)}`);
    // A read does not use up the operator token, and it is still a read: no write route exists.
    assert.equal((await call(path, { method: "POST", headers: admin("report_market:view"), body: {} })).status, 404);
  }
  // The rules of the read stay: a range is required.
  assert.equal((await call(BASE, { headers: admin("report_market:view") })).status, 400);
});

test("http: shutdown", async () => {
  await app?.close();
});
