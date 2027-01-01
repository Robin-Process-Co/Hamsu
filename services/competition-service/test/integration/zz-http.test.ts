import "reflect-metadata";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign } from "crypto";
import { mkdtempSync, writeFileSync } from "fs";
import { createServer } from "http";
import type { AddressInfo } from "net";
import { tmpdir } from "os";
import { join } from "path";
import { ValidationPipe, type INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "../../src/app.module";
import { END_JOB, RESERVATION_JOB, runCompetitionEnd } from "../../src/competition/closure";
import { setInvoiceIssuance } from "../../src/competition/invoice-issuance";
import { readInvoiceFacts, type InvoiceFactsRow } from "../../src/competition/invoice-facts";
import { submitOffer } from "../../src/competition/offers";
import { rankingHub } from "../../src/competition/ranking-hub";
import { runReservationExpiry } from "../../src/competition/result-confirmation";
import { query } from "../../src/infra/db";
import { setIdentityPort, type IdentityPort, type ParticipationContext } from "../../src/infra/identity";
import { httpPartyDisclosurePort, setPartyDisclosurePort, type PartyDisclosure, type PartyDisclosureReason } from "../../src/infra/party-disclosure-port";
import { test } from "../harness";
import { actor, at, confirmAsWinner, confirmSetAsOrganizer, count, DEFAULT_CONFIG, END, establishAll, lapseUnconfirmed, lease, offerBody, publish, resetDb, setConfig, START } from "./helpers";

/** Identity test double: cookie `s=<name>` is a session; contexts are set per test. */
const accounts = new Map<string, { accountId: string; context: ParticipationContext }>();
const sessionName = (cookie?: string) => /(?:^|;\s*)s=([a-z0-9]+)/.exec(cookie ?? "")?.[1];
function account(name: string, allowed = true): string {
  const partyId = randomUUID();
  accounts.set(name, {
    accountId: randomUUID(),
    context: {
      partyId, partyType: "legal_entity",
      organizer: { allowed, reasons: [] }, participant: { allowed, reasons: allowed ? [] : ["fee_debt"] },
    },
  });
  return partyId;
}
const httpIdentity: IdentityPort = {
  async resolveSession(headers) {
    const found = accounts.get(sessionName(headers.cookie) ?? "");
    if (!found) throw new (require("../../src/infra/errors").DomainError)("UNAUTHORIZED", "Session required", 401);
    return { userAccountId: found.accountId };
  },
  async participationContext(userAccountId) {
    for (const a of accounts.values()) if (a.accountId === userAccountId) return a.context;
    throw new Error("unknown account");
  },
  async sessionCsrfToken(cookie) {
    return `csrf-${sessionName(cookie)}`;
  },
};

let app: INestApplication | null = null;
let base = "";
async function start(): Promise<void> {
  if (app) return;
  process.env.IDEMPOTENCY_TTL_OFFER_SUBMIT_SECONDS = "600";
  process.env.IDEMPOTENCY_TTL_OFFER_WITHDRAW_SECONDS = "600";
  app = await NestFactory.create(AppModule, { logger: false });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }));
  await rankingHub.start();
  await app.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
}

type CallOptions = { method?: string; session?: string; csrf?: string | null; key?: string | null; body?: unknown; headers?: Record<string, string> };
async function call(path: string, o: CallOptions = {}) {
  const method = o.method ?? "GET";
  const headers: Record<string, string> = { ...(o.headers ?? {}) };
  if (o.session) headers.cookie = `s=${o.session}`;
  if (o.session && method !== "GET" && o.csrf !== null) headers["x-hamsu-csrf"] = o.csrf ?? `csrf-${o.session}`;
  if (o.key !== null && method === "POST") headers["idempotency-key"] = o.key ?? randomUUID();
  if (o.body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(base + path, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: (text ? JSON.parse(text) : null) as Record<string, any> };
}

async function openCompetition(): Promise<string> {
  await resetDb();
  setIdentityPort(httpIdentity);
  await setConfig(DEFAULT_CONFIG);
  accounts.clear();
  const now = Date.now();
  const { opportunityId } = await publish({
    start_time: new Date(now - 60_000).toISOString(), end_time: new Date(now + 3_600_000).toISOString(),
  });
  return opportunityId;
}
const offer = (opportunityId: string, unitPrice = "1100", quantity = "20") => ({ opportunityId, unitPrice, quantity, acceptedRuleVersion: "competition-v1" });

test("http: every public route requires a session", async () => {
  await start();
  const id = await openCompetition();
  for (const path of ["/api/v1/offers", `/api/v1/competitions/${id}`, `/api/v1/competitions/${id}/ranking`, `/api/v1/competitions/${id}/ranking/stream`, `/api/v1/competitions/${id}/my-offer`, `/api/v1/competitions/${id}/allocations`, "/api/v1/invoices"]) {
    assert.equal((await call(path)).status, 401, path);
  }
  assert.equal((await call("/api/v1/offers", { method: "POST", body: offer(id) })).status, 401);
  assert.equal((await call("/api/v1/offers", { method: "POST", session: "ghost", body: offer(id) })).status, 401);
});

test("http: cookie commands need the session's CSRF token", async () => {
  await start();
  const id = await openCompetition();
  account("alice");
  account("bob");
  for (const csrf of [null, "csrf-bob", "x"]) {
    const res = await call("/api/v1/offers", { method: "POST", session: "alice", csrf, body: offer(id) });
    assert.deepEqual([res.status, res.body.code], [403, "CSRF_TOKEN_INVALID"]);
  }
  const put = await call("/api/v1/offers/automatic-bidding", { method: "PUT", session: "alice", csrf: null, body: { opportunityId: id, limitPrice: "2000" } });
  assert.equal(put.status, 403);
  assert.equal(await query("SELECT 1 FROM offer").then((r) => r.length), 0);
  assert.equal((await call(`/api/v1/competitions/${id}`, { session: "alice" })).status, 200); // reads need no token
});

test("http: bodies are validated; decimals must be strings; unknown fields are refused", async () => {
  await start();
  const id = await openCompetition();
  account("alice");
  const bad = [
    { ...offer(id), unitPrice: 1100 },
    { ...offer(id), unitPrice: "1e3" },
    { ...offer(id), quantity: "-5" },
    { ...offer(id), opportunityId: "not-a-uuid" },
    { ...offer(id), participantPartyId: randomUUID() },
    { opportunityId: id, unitPrice: "1100", quantity: "20" },
  ];
  for (const body of bad) assert.equal((await call("/api/v1/offers", { method: "POST", session: "alice", body })).status, 400, JSON.stringify(body));
  const noKey = await call("/api/v1/offers", { method: "POST", session: "alice", key: null, body: offer(id) });
  assert.deepEqual([noKey.status, noKey.body.code], [400, "IDEMPOTENCY_KEY_REQUIRED"]);
  assert.equal((await call("/api/v1/competitions/nope", { session: "alice" })).status, 400);
  assert.equal((await call(`/api/v1/competitions/${randomUUID()}`, { session: "alice" })).status, 404);
});

test("http: an ineligible participant is refused; identity decides, not the browser", async () => {
  await start();
  const id = await openCompetition();
  account("blocked", false);
  const res = await call("/api/v1/offers", { method: "POST", session: "blocked", body: offer(id), headers: { "x-party-id": randomUUID(), "x-roles": "participant" } });
  assert.deepEqual([res.status, res.body.code], [403, "PARTICIPATION_NOT_ALLOWED"]);
  assert.equal(JSON.stringify(res.body).includes("fee_debt"), false);
});

test("http: an account without a trading party looks at a competition and can do nothing else (D-172)", async () => {
  await start();
  const id = await openCompetition();
  account("alice");
  account("visitor", false);
  accounts.get("visitor")!.context.partyId = null;
  await call("/api/v1/offers", { method: "POST", session: "alice", body: offer(id) });
  const state = await call(`/api/v1/competitions/${id}`, { session: "visitor" });
  assert.deepEqual([state.status, state.body.viewerIsOrganizer, state.body.viewerCanParticipate], [200, false, false]);
  const ranking = await call(`/api/v1/competitions/${id}/ranking`, { session: "visitor" });
  assert.deepEqual([ranking.status, ranking.body.entries.map((e: any) => e.mine)], [200, [false]]);
  for (const path of ["/api/v1/offers", "/api/v1/invoices", `/api/v1/competitions/${id}/allocations`]) {
    const list = await call(path, { session: "visitor" });
    assert.deepEqual([list.status, list.body.items], [200, []], path);
  }
  const commands: Array<[string, string, unknown]> = [
    ["POST", "/api/v1/offers", offer(id, "1200")], ["POST", "/api/v1/offers/withdraw", { opportunityId: id }],
    ["PUT", "/api/v1/offers/automatic-bidding", { opportunityId: id, limitPrice: "2000" }], ["DELETE", `/api/v1/offers/automatic-bidding/${id}`, undefined],
    ["POST", `/api/v1/competitions/${id}/allocations/${randomUUID()}/confirmation`, undefined],
    ["POST", `/api/v1/competitions/${id}/allocations/${randomUUID()}/confirmation/code`, undefined],
    ["POST", `/api/v1/competitions/${id}/result-confirmation`, undefined], ["POST", `/api/v1/competitions/${id}/result-confirmation/code`, undefined],
  ];
  for (const [method, path, body] of commands) {
    const answer = await call(path, { method, session: "visitor", body });
    assert.deepEqual([answer.status, answer.body.code], [403, "TRADING_PARTY_NOT_ESTABLISHED"], `${method} ${path}`);
  }
  assert.equal((await query("SELECT 1 FROM offer_version")).length, 1);
  // Decision D-322: a selected participant cannot decline. The route does not exist, for a party or for anybody else.
  for (const session of ["visitor", "alice"]) {
    const gone = await call(`/api/v1/competitions/${id}/allocations/${randomUUID()}/decline`, { method: "POST", session });
    assert.equal(gone.status, 404, session);
  }
});

test("http: while participation is closed a party cannot leave either; its own restriction does not stop it (D-195)", async () => {
  await start();
  const id = await openCompetition();
  account("alice");
  assert.equal((await call("/api/v1/offers", { method: "POST", session: "alice", body: offer(id) })).status, 201);
  const leaving: Array<[string, string, unknown]> = [
    ["POST", "/api/v1/offers/withdraw", { opportunityId: id }], ["DELETE", `/api/v1/offers/automatic-bidding/${id}`, undefined],
  ];
  const others: Array<[string, string, unknown]> = [
    ["POST", "/api/v1/offers", offer(id, "1200")], ["PUT", "/api/v1/offers/automatic-bidding", { opportunityId: id, limitPrice: "2000" }],
  ];
  const refuse = (reason: string) => {
    const { context } = accounts.get("alice")!;
    context.organizer = { allowed: false, reasons: [reason] };
    context.participant = { allowed: false, reasons: [reason] };
  };
  const offers = async () => JSON.stringify(await query("SELECT * FROM offer ORDER BY 1"));
  const before = await offers();
  refuse("PARTICIPATION_NOT_ACTIVATED");
  for (const [method, path, body] of [...leaving, ...others]) {
    const answer = await call(path, { method, session: "alice", body });
    assert.deepEqual([answer.status, answer.body.code], [403, "PARTICIPATION_NOT_ALLOWED"], `${method} ${path}`);
  }
  assert.equal(await offers(), before);
  assert.equal((await query("SELECT 1 FROM offer_version")).length, 1);
  refuse("fee_debt");
  for (const [method, path, body] of leaving) {
    const answer = await call(path, { method, session: "alice", body });
    assert.notEqual(answer.body?.code, "PARTICIPATION_NOT_ALLOWED", `${method} ${path}`);
  }
});

test("http idempotency D-062: replay returns the original answer; a changed body conflicts", async () => {
  await start();
  const id = await openCompetition();
  account("alice");
  const key = randomUUID();
  const first = await call("/api/v1/offers", { method: "POST", session: "alice", key, body: offer(id) });
  assert.equal(first.status, 201);
  const replay = await call("/api/v1/offers", { method: "POST", session: "alice", key, body: offer(id) });
  assert.equal(replay.status, 201);
  assert.equal(replay.headers.get("idempotency-replayed"), "true");
  assert.deepEqual(replay.body, first.body);
  const changed = await call("/api/v1/offers", { method: "POST", session: "alice", key, body: offer(id, "1150") });
  assert.deepEqual([changed.status, changed.body.code], [409, "IDEMPOTENCY_KEY_REUSED"]);
  assert.equal((await query("SELECT 1 FROM offer_version")).length, 1);

  // A rule rejection is a 422 with a stable code and is replayed the same way.
  const rejectKey = randomUUID();
  const rejected = await call("/api/v1/offers", { method: "POST", session: "alice", key: rejectKey, body: offer(id, "1050") });
  assert.deepEqual([rejected.status, rejected.body.reason], [422, "PRICE_WRONG_DIRECTION"]);
  const again = await call("/api/v1/offers", { method: "POST", session: "alice", key: rejectKey, body: offer(id, "1050") });
  assert.deepEqual([again.status, again.body], [422, rejected.body]);
  assert.equal((await query("SELECT 1 FROM offer_submission_rejection")).length, 1);
});

test("http: responses never carry a party or account identifier", async () => {
  await start();
  const id = await openCompetition();
  const alice = account("alice");
  const bob = account("bob");
  await call("/api/v1/offers", { method: "POST", session: "alice", body: offer(id) });
  await call("/api/v1/offers", { method: "POST", session: "bob", body: offer(id, "1200") });
  const secrets = [alice, bob, ...[...accounts.values()].map((a) => a.accountId)];
  for (const path of [`/api/v1/competitions/${id}`, `/api/v1/competitions/${id}/ranking`, `/api/v1/competitions/${id}/my-offer`, `/api/v1/competitions/${id}/allocations`, "/api/v1/offers"]) {
    const text = JSON.stringify((await call(path, { session: "alice" })).body);
    for (const secret of secrets) assert.equal(text.includes(secret), false, path);
  }
  const ranking = await call(`/api/v1/competitions/${id}/ranking`, { session: "alice" });
  assert.deepEqual(ranking.body.entries.map((e: any) => [e.rank, e.alias, e.mine]), [[1, "P-002", false], [2, "P-001", true]]);
});

test("http automatic bidding D-158: the route sets no maximum interval; the minimum and the whole-number rule stay", async () => {
  await start();
  const id = await openCompetition();
  account("alice");
  assert.equal((await call("/api/v1/offers", { method: "POST", session: "alice", body: offer(id) })).status, 201);
  const put = (intervalSeconds: unknown) => call("/api/v1/offers/automatic-bidding", { method: "PUT", session: "alice", body: { opportunityId: id, limitPrice: "2000", intervalSeconds } });
  const day = await put(86_401);
  assert.deepEqual([day.status, day.body.intervalSeconds], [200, 86_401]);
  assert.equal((await put(604_800)).status, 200);
  assert.equal((await put(1)).body.code, "INTERVAL_BELOW_MINIMUM");
  for (const bad of [0, 60.5, "120", 2_147_483_648]) assert.equal((await put(bad)).status, 400, String(bad));
});

test("http SSE D-074: snapshot on connect, a new snapshot after each committed change", async () => {
  await start();
  const id = await openCompetition();
  account("alice");
  account("bob");
  await call("/api/v1/offers", { method: "POST", session: "alice", body: offer(id) });
  const controller = new AbortController();
  const res = await fetch(`${base}/api/v1/competitions/${id}/ranking/stream`, { headers: { cookie: "s=alice" }, signal: controller.signal });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /text\/event-stream/);
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const nextSnapshot = async (): Promise<any> => {
    for (;;) {
      const end = buffer.indexOf("\n\n");
      if (end >= 0) {
        const frame = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (/^event: snapshot$/m.test(frame)) return JSON.parse(/^data: (.*)$/m.exec(frame)![1]);
        continue;
      }
      const chunk = await reader.read();
      if (chunk.done) throw new Error("stream ended");
      buffer += decoder.decode(chunk.value, { stream: true });
    }
  };
  const first = await nextSnapshot();
  assert.equal(first.entries.length, 1);
  await call("/api/v1/offers", { method: "POST", session: "bob", body: offer(id, "1200") });
  const second = await nextSnapshot();
  assert.deepEqual(second.entries.map((e: any) => e.mine), [false, true]);
  assert.ok(BigInt(second.version) > BigInt(first.version));
  controller.abort();
});

test("http internal commands: no bearer, a Main session or an unapproved key never gets through", async () => {
  await start();
  const id = await openCompetition();
  account("alice");
  const paths: Array<[string, string]> = [
    ["GET", "/internal/marketplace/competitions"],
    ["GET", `/internal/marketplace/competitions/${id}`],
  ];
  for (const [method, path] of paths) {
    const plain = await call(path, { method });
    assert.ok([401, 503].includes(plain.status), `${path} ${plain.status}`);
    const withSession = await call(path, { method, session: "alice", headers: { "x-admin-permission": "competition:view", "x-admin-operator-id": "op", "x-admin-operator-token": "x.y.z" } });
    assert.ok([401, 503].includes(withSession.status), `${path} ${withSession.status}`);
  }

  // Decisions D-168, D-175: the removed correction route and the reconciliation route. A Main session, a stated authority
  // without the service bearer, or a forged bearer never reaches the ledger.
  const body = {
    paymentConfirmationId: "pc-1", invoiceId: "6f1c0c6e-0000-4000-8000-0000000000aa", reason: "entered in error", evidence: { reference: "FIN-1" },
  };
  const claimed = { "x-admin-authority": "super_admin_singleton", "x-admin-operator-id": "op" };
  const attempts: CallOptions[] = [
    {},
    { session: "alice" },
    { headers: claimed },
    { session: "alice", headers: claimed },
    { headers: { ...claimed, authorization: "Bearer not-a-token" } },
    { headers: { ...claimed, authorization: `Bearer ${Buffer.from('{"alg":"none"}').toString("base64url")}.${Buffer.from('{"sub":"x"}').toString("base64url")}.` } },
  ];
  for (const attempt of attempts) {
    const withdraw = await call("/internal/marketplace/fees/payment-confirmations/withdraw", { ...attempt, method: "POST", body });
    // D-175, D-177: this service has no correction command at all; the only one is in contract-service.
    assert.equal(withdraw.status, 404, `withdraw ${withdraw.status}`);
    const reconciliation = await call("/internal/marketplace/fees/volume-ledger/reconciliation", attempt);
    assert.ok([401, 403, 503].includes(reconciliation.status), `reconciliation ${reconciliation.status}`);
    assert.equal(reconciliation.body?.entryCount, undefined);
  }
  assert.equal(await count("volume_correction"), 0);
});

test("http: viewerCanParticipate follows the identity decision, and offer commands enforce it again", async () => {
  await start();
  await resetDb();
  setIdentityPort(httpIdentity);
  await setConfig(DEFAULT_CONFIG);
  accounts.clear();
  const now = Date.now();
  const { opportunityId, organizerPartyId } = await publish({
    start_time: new Date(now - 60_000).toISOString(), end_time: new Date(now + 3_600_000).toISOString(),
  });
  account("alice");
  account("debtor", false);
  accounts.set("org", {
    accountId: randomUUID(),
    context: {
      partyId: organizerPartyId, partyType: "legal_entity",
      organizer: { allowed: true, reasons: [] }, participant: { allowed: true, reasons: [] },
    },
  });
  const view = async (session: string) => (await call(`/api/v1/competitions/${opportunityId}`, { session })).body;

  const [alice, debtor, organizer] = [await view("alice"), await view("debtor"), await view("org")];
  assert.deepEqual([alice.viewerCanParticipate, alice.viewerIsOrganizer], [true, false]);
  assert.deepEqual([debtor.viewerCanParticipate, debtor.viewerIsOrganizer], [false, false]);
  // Allowed as a participant elsewhere, never on its own opportunity (competition-rules.md §2.5).
  assert.deepEqual([organizer.viewerCanParticipate, organizer.viewerIsOrganizer], [false, true]);
  for (const body of [alice, debtor, organizer]) assert.ok(!JSON.stringify(body).includes(organizerPartyId));

  // Why not, for the viewer's own account only, as fixed codes. A code the account may read goes through in
  // identity's order; a restriction, and a code this service does not know, are one code that says no more.
  assert.deepEqual([alice.viewerParticipationReasons, organizer.viewerParticipationReasons, debtor.viewerParticipationReasons], [[], ["OWN_COMPETITION"], ["RESTRICTED"]]);
  const reasonsFor = async (reasons: string[]) => {
    accounts.get("debtor")!.context.participant = { allowed: false, reasons };
    return (await view("debtor")).viewerParticipationReasons;
  };
  assert.deepEqual(await reasonsFor(["LEGAL_TEXT_NOT_ACCEPTED", "FEE_DEBT_UNKNOWN"]), ["LEGAL_TEXT_NOT_ACCEPTED", "FEE_DEBT_UNKNOWN"]);
  assert.deepEqual(await reasonsFor(["FEE_DEBT_OVERDUE", "IDENTITY_REVOKED", "IDENTITY_EXPIRED", "A_LATER_CODE"]), ["FEE_DEBT_OVERDUE", "RESTRICTED"]);
  assert.deepEqual(await reasonsFor(["IDENTITY_REVOKED"]), ["RESTRICTED"]);
  // The organizer's own reasons as a participant elsewhere are not shown on its own competition.
  accounts.get("org")!.context.participant = { allowed: false, reasons: ["FEE_DEBT_OVERDUE"] };
  assert.deepEqual((await view("org")).viewerParticipationReasons, ["OWN_COMPETITION"]);
  accounts.get("org")!.context.participant = { allowed: true, reasons: [] };
  accounts.get("debtor")!.context.participant = { allowed: false, reasons: ["fee_debt"] };

  // The flag is feedback only: the server decides again on every command.
  const refused = await call("/api/v1/offers", { method: "POST", session: "debtor", body: offer(opportunityId) });
  assert.equal(refused.status, 403);
  const own = await call("/api/v1/offers", { method: "POST", session: "org", body: offer(opportunityId) });
  assert.deepEqual([own.status, own.body.code], [403, "ORGANIZER_CANNOT_PARTICIPATE"]);
  assert.equal((await query("SELECT 1 FROM offer")).length, 0);
  const accepted = await call("/api/v1/offers", { method: "POST", session: "alice", body: offer(opportunityId) });
  assert.equal(accepted.body.status, "accepted");
});

test("http D-362: where only test accounts may act, every command of another account is refused and writes nothing; reads stay", async () => {
  await start();
  await resetDb();
  setIdentityPort(httpIdentity);
  await setConfig(DEFAULT_CONFIG);
  accounts.clear();
  const now = Date.now();
  const { opportunityId } = await publish({ start_time: new Date(now - 60_000).toISOString(), end_time: new Date(now + 3_600_000).toISOString() });
  account("real");
  account("listed");
  accounts.get("listed")!.context.syntheticTest = true;
  const send = (session: string) => call("/api/v1/offers", { method: "POST", session, body: offer(opportunityId) });
  const before = process.env.HAMSU_APP_ENV;
  try {
    // Stage, an environment without a name and one with an unknown name: the same rule.
    for (const name of ["stage", undefined, "Production", ""]) {
      if (name === undefined) delete process.env.HAMSU_APP_ENV; else process.env.HAMSU_APP_ENV = name;
      // Allowed by identity in every other respect, and still refused; so is anything but the exact boolean.
      for (const stated of [undefined, false, "true", 1] as unknown[]) {
        accounts.get("real")!.context.syntheticTest = stated as boolean | undefined;
        const refused = await send("real");
        assert.deepEqual([refused.status, refused.body.code], [403, "SYNTHETIC_ACCOUNT_REQUIRED"], `${name} ${String(stated)}`);
      }
      const leaving = await call("/api/v1/offers/withdraw", { method: "POST", session: "real", body: { opportunityId } });
      assert.deepEqual([leaving.status, leaving.body.code], [403, "SYNTHETIC_ACCOUNT_REQUIRED"], String(name));
      assert.equal((await query("SELECT 1 FROM offer")).length, 0);
      // It may still look.
      assert.equal((await call(`/api/v1/competitions/${opportunityId}`, { session: "real" })).status, 200);
      // A listed account passes in each of these environments.
      assert.notEqual((await call("/api/v1/offers/withdraw", { method: "POST", session: "listed", body: { opportunityId } })).body.code, "SYNTHETIC_ACCOUNT_REQUIRED", String(name));
    }
    process.env.HAMSU_APP_ENV = "stage";
    assert.equal((await send("listed")).body.status, "accepted");
    // The listing ended: the next command is refused, whatever was accepted before.
    accounts.get("listed")!.context.syntheticTest = false;
    assert.equal((await send("listed")).body.code, "SYNTHETIC_ACCOUNT_REQUIRED");
    assert.equal((await query("SELECT 1 FROM offer")).length, 1);
    // Where the environment's own gates decide, this rule adds nothing.
    for (const name of ["development", "production"]) {
      process.env.HAMSU_APP_ENV = name;
      assert.notEqual((await send("real")).body.code, "SYNTHETIC_ACCOUNT_REQUIRED", name);
    }
  } finally {
    if (before === undefined) delete process.env.HAMSU_APP_ENV; else process.env.HAMSU_APP_ENV = before;
  }
});

/**
 * One realm for every finance command test of this file. The service keeps the signing keys it
 * loaded and replaces them only by a set with a higher serial, so a second realm with new keys
 * and the same serial would not be accepted in the same process.
 */
let financeRealmOnce: any = null;
function financeRealm() {
  const { adminRealm } = require("../../../../packages/shared/test/admin-tokens.cjs");
  financeRealmOnce ??= adminRealm({ audience: "hamsu-competition-finance-command", clientId: "hamsu-admin-competition-finance-command" });
  return financeRealmOnce;
}

test("http invoice issuance D-205: Super Admin only, own client and audience, operator token used once; unset or shared settings refuse", async () => {
  await start();
  await openCompetition();
  const PATH = "/internal/finance/invoice-issuance";
  const realm = financeRealm();
  const NAMES = ["ADMIN_OIDC_ISSUER", "ADMIN_PANEL_CLIENT_ID", "ADMIN_SIGNING_KEYS_FILE", "MARKET_COMMAND_AUDIENCE", "MARKET_COMMAND_CLIENT_ID",
    "COMPETITION_FINANCE_COMMAND_AUDIENCE", "COMPETITION_FINANCE_COMMAND_CLIENT_ID"];
  const saved = NAMES.map((name) => [name, process.env[name]] as const);
  const SUPER = { realm_access: { roles: ["super_admin"] } };
  const put = (headers: Record<string, string>, body: unknown = { enabled: false }) => call(PATH, { method: "PUT", headers, body });
  const changes = () => count("invoice_issuance_change");
  try {
    Object.assign(process.env, realm.environment, { MARKET_COMMAND_AUDIENCE: "hamsu-marketplace-command", MARKET_COMMAND_CLIENT_ID: "hamsu-admin-market-command" });
    const before = await changes();

    // Not configured, or configured to share the marketplace client or audience: closed for the Super Admin too.
    const settings: Array<[string | undefined, string | undefined]> = [
      [undefined, undefined], ["hamsu-competition-finance-command", undefined], [undefined, "hamsu-admin-competition-finance-command"],
      ["hamsu-marketplace-command", "hamsu-admin-competition-finance-command"], ["hamsu-competition-finance-command", "hamsu-admin-market-command"],
    ];
    for (const [audience, client] of settings) {
      for (const [name, value] of [["COMPETITION_FINANCE_COMMAND_AUDIENCE", audience], ["COMPETITION_FINANCE_COMMAND_CLIENT_ID", client]] as const) {
        if (value === undefined) delete process.env[name]; else process.env[name] = value;
      }
      for (const res of [await call(PATH, { headers: realm.headers(undefined, SUPER) }), await put(realm.headers(undefined, SUPER))]) {
        assert.deepEqual([res.status, res.body?.code], [503, "FINANCIAL_COMMAND_DISABLED"], `${audience} ${client}`);
      }
    }
    process.env.COMPETITION_FINANCE_COMMAND_AUDIENCE = "hamsu-competition-finance-command";
    process.env.COMPETITION_FINANCE_COMMAND_CLIENT_ID = "hamsu-admin-competition-finance-command";

    // No tokens, a Main session, a marketplace token, an operator who is not the Super Admin whatever is stated.
    account("alice");
    const market = { aud: "hamsu-marketplace-command" };
    const refusals: Array<[CallOptions, number]> = [
      [{}, 401],
      [{ session: "alice" }, 401],
      [{ headers: { authorization: "Bearer not-a-token", "x-admin-operator-token": "x.y.z" } }, 401],
      [{ headers: { ...realm.headers(undefined, SUPER), authorization: `Bearer ${realm.service(market)}` } }, 401],
      [{ headers: { ...realm.headers(), "x-admin-operator-token": realm.operator({ ...SUPER, ...market }) } }, 401],
      [{ headers: { ...realm.headers(), authorization: `Bearer ${realm.service({ azp: "hamsu-admin-market-command", client_id: "hamsu-admin-market-command" })}` } }, 403],
      [{ headers: realm.headers() }, 403],
      [{ headers: { ...realm.headers("super_admin"), "x-admin-role": "super_admin", "x-admin-authority": "super_admin" } }, 403],
      [{ headers: realm.headers("financial:invoice_issuance", { realm_access: { roles: ["operator", "finance"] } }) }, 403],
    ];
    for (const [attempt, status] of refusals) {
      const read = await call(PATH, attempt);
      const write = await call(PATH, { ...attempt, method: "PUT", body: { enabled: false } });
      assert.deepEqual([read.status, write.status], [status, status], JSON.stringify([attempt.headers ? Object.keys(attempt.headers) : attempt, read.body?.code, write.body?.code]));
      assert.equal(read.body?.state, undefined);
    }
    assert.equal((await put(realm.headers())).body.code, "SUPER_ADMIN_ONLY");
    assert.equal(await changes(), before);

    // The test database starts enabled. The Super Admin reads, then disables: the recorded operator is the token's subject.
    const first = await call(PATH, { headers: realm.headers(undefined, SUPER) });
    assert.deepEqual([first.status, first.body.state.enabled], [200, true]);
    for (const body of [{}, { enabled: "false" }, { enabled: false, actorId: "someone-else" }]) {
      assert.equal((await put(realm.headers(undefined, SUPER), body)).status, 400, JSON.stringify(body));
    }
    assert.equal(await changes(), before);
    const once = realm.headers(undefined, SUPER);
    const disabled = await put({ ...once, "x-admin-operator-id": "operator-7" });
    assert.deepEqual([disabled.status, disabled.body.changed, disabled.body.state.enabled, disabled.body.state.changedBy], [200, true, false, "operator-7"]);
    const replay = await put(once, { enabled: true });
    assert.deepEqual([replay.status, replay.body.code], [409, "OPERATOR_TOKEN_REPLAYED"]);
    const mismatch = await put({ ...realm.headers(undefined, SUPER), "x-admin-operator-id": "someone-else" }, { enabled: true });
    assert.deepEqual([mismatch.status, mismatch.body.code], [403, "OPERATOR_MISMATCH"]);
    const same = await put(realm.headers(undefined, SUPER));
    assert.deepEqual([same.status, same.body.changed], [200, false]);
    assert.equal(await changes(), before + 1);

    const after = await call(PATH, { headers: realm.headers(undefined, SUPER) });
    assert.deepEqual([after.body.state.enabled, after.body.state.changedBy, after.body.history.length], [false, "operator-7", before + 1]);
    assert.deepEqual([after.body.history[0].enabled, after.body.history[0].previousEnabled, after.body.history[0].actorId], [false, true, "operator-7"]);
    // Enabling is refused for the Super Admin too while its prerequisites are open; nothing is recorded.
    assert.equal(after.body.enableAvailable, false);
    const on = await put(realm.headers(undefined, SUPER), { enabled: true });
    assert.deepEqual([on.status, on.body.code], [409, "INVOICE_ISSUANCE_PREREQUISITES_OPEN"]);
    assert.equal(await changes(), before + 1);
    assert.equal((await call(PATH, { headers: realm.headers(undefined, SUPER) })).body.state.enabled, false);
    const source = require("fs").readFileSync(require("path").join(__dirname, "../../src/competition/invoice-issuance.ts"), "utf8");
    assert.match(source, /export const INVOICE_ISSUANCE_ENABLE_PREREQUISITES_MET: boolean = false;/);
    assert.equal(/process\.env/.test(source), false);

    // D-362 item 4: the environment named exactly "stage" may enable, and no other name can.
    const named = process.env.HAMSU_APP_ENV;
    try {
      for (const name of ["production", "development", undefined, "", "other", "Stage", "stage ", "staging", "production,stage"]) {
        if (name === undefined) delete process.env.HAMSU_APP_ENV; else process.env.HAMSU_APP_ENV = name;
        const refused = await put(realm.headers(undefined, SUPER), { enabled: true });
        assert.deepEqual([refused.status, refused.body.code], [409, "INVOICE_ISSUANCE_PREREQUISITES_OPEN"], String(name));
        assert.equal((await call(PATH, { headers: realm.headers(undefined, SUPER) })).body.enableAvailable, false, String(name));
      }
      assert.equal(await changes(), before + 1);
      process.env.HAMSU_APP_ENV = "stage";
      const shown = await call(PATH, { headers: realm.headers(undefined, SUPER) });
      assert.deepEqual([shown.body.enableAvailable, shown.body.testInvoicesOnly, shown.body.state.enabled], [true, true, false]);
      // Still the Super Admin's command only.
      assert.equal((await put(realm.headers(), { enabled: true })).body.code, "SUPER_ADMIN_ONLY");
      const enabled = await put(realm.headers(undefined, SUPER), { enabled: true });
      assert.deepEqual([enabled.status, enabled.body.changed, enabled.body.state.enabled], [200, true, true]);
      assert.equal(await changes(), before + 2);
      // Enabled on Stage, the state is the same row everywhere, and elsewhere it still cannot be enabled again once disabled.
      process.env.HAMSU_APP_ENV = "production";
      assert.equal((await put(realm.headers(undefined, SUPER))).body.state.enabled, false);
      assert.equal((await put(realm.headers(undefined, SUPER), { enabled: true })).body.code, "INVOICE_ISSUANCE_PREREQUISITES_OPEN");
      const { invoiceIssuanceEnableAllowed } = require("../../src/competition/invoice-issuance");
      assert.deepEqual(["stage", "production", "development", undefined, "", "Stage"].map((name) => invoiceIssuanceEnableAllowed(name)), [true, false, false, false, false, false]);
    } finally {
      if (named === undefined) delete process.env.HAMSU_APP_ENV; else process.env.HAMSU_APP_ENV = named;
    }
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test("http release cause D-281: Super Admin only through the finance command client; inputs are checked before anything is recorded", async () => {
  await start();
  await openCompetition();
  const BASE = "/internal/finance/released-allocations";
  const realm = financeRealm();
  const NAMES = ["ADMIN_OIDC_ISSUER", "ADMIN_PANEL_CLIENT_ID", "ADMIN_SIGNING_KEYS_FILE", "COMPETITION_FINANCE_COMMAND_AUDIENCE", "COMPETITION_FINANCE_COMMAND_CLIENT_ID"];
  const saved = NAMES.map((name) => [name, process.env[name]] as const);
  const SUPER = { realm_access: { roles: ["super_admin"] } };
  const unknown = `${BASE}/6f1c0c6e-0000-4000-8000-0000000000aa/cause`;
  const body = { cause: "platform", reason: "confirmation page was unavailable", evidenceReference: "INC-1", expectedCauseId: null as string | null };
  const post = (path: string, headers: Record<string, string>, sent: unknown = body) => call(path, { method: "POST", headers, body: sent, key: null });
  try {
    for (const name of NAMES.slice(3)) delete process.env[name];
    Object.assign(process.env, realm.environment);
    assert.equal((await call(BASE, { headers: realm.headers(undefined, SUPER) })).status, 503);
    assert.equal((await post(unknown, realm.headers(undefined, SUPER))).status, 503);
    process.env.COMPETITION_FINANCE_COMMAND_AUDIENCE = "hamsu-competition-finance-command";
    process.env.COMPETITION_FINANCE_COMMAND_CLIENT_ID = "hamsu-admin-competition-finance-command";

    assert.equal((await call(BASE)).status, 401);
    assert.equal((await call(BASE, { headers: realm.headers("super_admin") })).status, 403);
    assert.equal((await post(unknown, realm.headers("super_admin"))).body.code, "SUPER_ADMIN_ONLY");
    const list = await call(BASE, { headers: realm.headers(undefined, SUPER) });
    assert.deepEqual([list.status, list.body.items, list.body.nextAfter], [200, [], null]);
    assert.equal((await call(`${BASE}?after=not-a-uuid`, { headers: realm.headers(undefined, SUPER) })).status, 400);
    assert.equal((await call(`${BASE}?includeSettled=true&after=6f1c0c6e-0000-4000-8000-0000000000aa`, { headers: realm.headers(undefined, SUPER) })).status, 200);

    // An unknown field is refused by the pipe; every other fault is answered by the service with its own code.
    assert.equal((await post(unknown, realm.headers(undefined, SUPER), { ...body, actorId: "someone-else" })).status, 400);
    assert.equal((await post(`${BASE}/not-a-uuid/cause`, realm.headers(undefined, SUPER))).status, 400);
    assert.equal((await post(unknown, realm.headers(undefined, SUPER))).status, 404);
    const once = realm.headers(undefined, SUPER);
    await post(unknown, once);
    assert.equal((await post(unknown, once)).body.code, "OPERATOR_TOKEN_REPLAYED");
    assert.equal(await count("allocation_release_cause"), 0);

    // A released allocation with pending obligations, made with the direct helpers; the HTTP identity comes back with the next test's reset.
    await resetDb();
    await setConfig(DEFAULT_CONFIG);
    await setInvoiceIssuance("super-admin-1", false);
    const competition = await publish();
    const bidder = actor();
    await submitOffer(bidder, offerBody(competition.opportunityId, "1300", "100"), at(START + 60_000));
    await runCompetitionEnd(await lease(END_JOB, competition.opportunityId), "w1", at(END));
    const allocationId = (await query<{ allocation_id: string }>("SELECT allocation_id FROM allocation WHERE opportunity_id = $1", [competition.opportunityId]))[0].allocation_id;
    await lapseUnconfirmed(competition.opportunityId, allocationId, END + 3_600_000);
    const cause = `${BASE}/${allocationId}/cause`;
    const faults: Array<[Record<string, unknown>, string]> = [
      [{}, "EXPECTED_CAUSE_REQUIRED"], [{ ...body, cause: "fault" }, "RELEASE_CAUSE_INVALID"], [{ ...body, reason: "x" }, "REASON_REQUIRED"],
      [{ ...body, evidenceReference: "e".repeat(501) }, "EVIDENCE_REFERENCE_INVALID"], [{ ...body, evidenceReference: undefined }, "EVIDENCE_REFERENCE_REQUIRED"],
      [{ ...body, expectedCauseId: "6f1c0c6e-0000-4000-8000-0000000000aa" }, "RELEASE_CAUSE_CHANGED"],
    ];
    for (const [sent, expected] of faults) {
      assert.equal((await post(cause, realm.headers(undefined, SUPER), sent)).body.code, expected, expected);
    }
    assert.equal(await count("allocation_release_cause"), 0);

    // Recorded through the route: the operator, session and client are those of the tokens, whatever the request states.
    const recorded = await post(cause, { ...realm.headers(undefined, SUPER), "x-admin-operator-id": "operator-7" }, body);
    assert.deepEqual([recorded.status, recorded.body.cause, recorded.body.actorId, recorded.body.participantObligation], [200, "platform", "operator-7", "closed_without_invoice"]);
    assert.deepEqual(
      await query("SELECT actor_id, session_id, client_id, source FROM allocation_release_cause"),
      [{ actor_id: "operator-7", session_id: "session-7", client_id: "hamsu-admin-competition-finance-command", source: "administrator" }],
    );
    const shown = await call(`${BASE}?includeSettled=true`, { headers: realm.headers(undefined, SUPER) });
    assert.deepEqual(
      [shown.body.items.length, shown.body.items[0].causeInForce.causeId, shown.body.items[0].history.length, shown.body.items[0].obligations.length, shown.body.nextAfter],
      [1, recorded.body.causeId, 1, 2, null],
    );
    // Decision D-337: neither side owes a fee; the items held under the earlier rule are a filter of the same list.
    assert.deepEqual(
      [shown.body.items[0].underEarlierRule, shown.body.items[0].obligations.map((o: { disposition: string }) => o.disposition).sort()],
      [null, ["closed_without_invoice", "no_fee_before_disclosure"]],
    );
    const earlier = await call(`${BASE}?includeSettled=true&earlierRuleOnly=true`, { headers: realm.headers(undefined, SUPER) });
    assert.deepEqual([earlier.status, earlier.body.items, earlier.body.nextAfter], [200, [], null]);
    await query("UPDATE fee_rule_start SET in_force_from = $1", [new Date(END + 48 * 3_600_000).toISOString()]);
    const marked = await call(`${BASE}?earlierRuleOnly=true`, { headers: realm.headers(undefined, SUPER) });
    assert.deepEqual(marked.body.items.map((i: { allocationId: string; underEarlierRule: string }) => [i.allocationId, i.underEarlierRule]), [[allocationId, "held"]]);
    assert.equal((await post(cause, realm.headers(undefined, SUPER), { ...body, expectedCauseId: recorded.body.causeId })).body.code, "RELEASE_CAUSE_FINAL");
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test("http fee account text: Super Admin only through the finance command client, the operator token is used once, and the refusals write nothing", async () => {
  await start();
  await resetDb();
  const PATH = "/internal/finance/fee-account-text";
  const realm = financeRealm();
  const NAMES = ["ADMIN_OIDC_ISSUER", "ADMIN_PANEL_CLIENT_ID", "ADMIN_SIGNING_KEYS_FILE", "COMPETITION_FINANCE_COMMAND_AUDIENCE", "COMPETITION_FINANCE_COMMAND_CLIENT_ID", "HAMSU_APP_ENV"];
  const saved = NAMES.map((name) => [name, process.env[name]] as const);
  const SUPER = { realm_access: { roles: ["super_admin"] } };
  // Invented test text only.
  const body = { text: "TEST ONLY: no real account. Invented text.", testContent: true, expectedVersionNo: null as number | null };
  const put = (headers: Record<string, string> | undefined, sent: unknown = body) => call(PATH, { method: "PUT", headers, body: sent, key: null });
  try {
    for (const name of NAMES.slice(3, 5)) delete process.env[name];
    Object.assign(process.env, realm.environment);
    process.env.HAMSU_APP_ENV = "stage";
    assert.deepEqual([(await call(PATH, { headers: realm.headers(undefined, SUPER) })).status, (await put(realm.headers(undefined, SUPER))).status], [503, 503]);
    process.env.COMPETITION_FINANCE_COMMAND_AUDIENCE = "hamsu-competition-finance-command";
    process.env.COMPETITION_FINANCE_COMMAND_CLIENT_ID = "hamsu-admin-competition-finance-command";

    assert.deepEqual([(await call(PATH)).status, (await put(undefined)).status], [401, 401]);
    // A role stated in a header proves nothing.
    assert.deepEqual([(await call(PATH, { headers: realm.headers("super_admin") })).body.code, (await put(realm.headers("super_admin"))).body.code], ["SUPER_ADMIN_ONLY", "SUPER_ADMIN_ONLY"]);
    const empty = await call(PATH, { headers: realm.headers(undefined, SUPER) });
    assert.deepEqual([empty.status, empty.body], [200, { inForce: null, versions: [], testContentOnly: true }]);

    // An unknown field is refused by the pipe; the other faults by the service, each with its code, and nothing is written.
    assert.equal((await put(realm.headers(undefined, SUPER), { ...body, enteredBy: "someone-else" })).status, 400);
    const refusals: Array<[unknown, number, string]> = [
      [{ ...body, text: "" }, 400, "FEE_ACCOUNT_TEXT_INVALID"], [{ ...body, text: "12\u202e34" }, 400, "FEE_ACCOUNT_TEXT_INVALID"],
      [{ text: body.text, testContent: true }, 400, "VALIDATION_FAILED"], [{ ...body, testContent: false }, 409, "FEE_ACCOUNT_TEST_CONTENT_REQUIRED"],
      [{ ...body, expectedVersionNo: 3 }, 409, "FEE_ACCOUNT_TEXT_CHANGED"],
    ];
    for (const [sent, status, code] of refusals) {
      const refused = await put(realm.headers(undefined, SUPER), sent);
      assert.deepEqual([refused.status, refused.body.code], [status, code], JSON.stringify(sent));
    }
    assert.equal(await count("fee_account_text_version"), 0);

    const once = realm.headers(undefined, SUPER);
    const entered = await put(once);
    assert.deepEqual([entered.status, entered.body.versionNo, entered.body.text, entered.body.testContent, entered.body.enteredBy], [200, 1, body.text, true, "operator-7"]);
    assert.equal((await put(once, { ...body, expectedVersionNo: 1 })).body.code, "OPERATOR_TOKEN_REPLAYED");
    const read = await call(PATH, { headers: realm.headers(undefined, SUPER) });
    assert.deepEqual([read.body.inForce.versionNo, read.body.versions.length, read.body.testContentOnly], [1, 1, true]);

    // Under the name production test content is refused.
    process.env.HAMSU_APP_ENV = "production";
    const refused = await put(realm.headers(undefined, SUPER), { ...body, expectedVersionNo: 1 });
    assert.deepEqual([refused.status, refused.body.code], [409, "FEE_ACCOUNT_TEST_CONTENT_REFUSED"]);
    assert.equal((await call(PATH, { headers: realm.headers(undefined, SUPER) })).body.testContentOnly, false);
    assert.equal(await count("fee_account_text_version"), 1);
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test("http monitoring D-192: only competition:monitor reads, no participant data leaves, and the invalidation stays closed", async () => {
  await start();
  const id = await openCompetition();
  account("alice");
  assert.equal((await call("/api/v1/offers", { method: "POST", session: "alice", body: offer(id) })).body.status, "accepted");
  const [stored] = await query<{ offer_id: string; participant_party_id: string }>("SELECT offer_id, participant_party_id FROM offer");
  const realm = financeRealm();
  const NAMES = ["ADMIN_OIDC_ISSUER", "ADMIN_PANEL_CLIENT_ID", "ADMIN_SIGNING_KEYS_FILE", "MARKET_COMMAND_AUDIENCE", "MARKET_COMMAND_CLIENT_ID"];
  const saved = NAMES.map((name) => [name, process.env[name]] as const);
  const aud = "hamsu-marketplace-command";
  const client = { aud, azp: "hamsu-admin-market-command", client_id: "hamsu-admin-market-command" };
  const headers = (permission?: string, service: object = client, operator: object = { aud }): Record<string, string> => ({
    authorization: `Bearer ${realm.service(service)}`, "x-admin-operator-token": realm.operator(operator), ...(permission ? { "x-admin-permission": permission } : {}),
  });
  try {
    Object.assign(process.env, realm.environment, { MARKET_COMMAND_AUDIENCE: aud, MARKET_COMMAND_CLIENT_ID: client.client_id });
    const paths = ["/internal/marketplace/competitions", `/internal/marketplace/competitions/${id}`];
    const SUPER = { aud, realm_access: { roles: ["super_admin"] } };
    for (const path of paths) {
      const read = await call(path, { headers: headers("competition:monitor") });
      assert.equal(read.status, 200, path);
      const text = JSON.stringify(read.body);
      assert.ok(text.includes(id));
      for (const secret of [stored.offer_id, stored.participant_party_id, "1100"]) assert.equal(text.includes(`"${secret}"`), false, `${path} ${secret}`);
      assert.equal(/party|alias|offerId|ranking|allocation|invoice/i.test(text), false, path);

      for (const permission of [undefined, "competition:view", "opportunity:review", "opportunity:cancel", "offer:invalidate", "*", "super_admin"]) {
        const refused = await call(path, { headers: headers(permission, client, SUPER) });
        assert.deepEqual([refused.status, refused.body.code], [403, "PERMISSION_KEY_NOT_APPROVED"], `${path} ${permission}`);
      }
      const { authorization, ...noBearer } = headers("competition:monitor");
      const { "x-admin-operator-token": operatorToken, ...noOperator } = headers("competition:monitor");
      assert.ok(authorization && operatorToken);
      for (const [what, attempt, status] of [
        ["no bearer", noBearer, 401], ["no operator token", noOperator, 401],
        ["another audience", headers("competition:monitor", { ...client, aud: "hamsu-competition-finance-command" }), 401],
        ["an operator token for another audience", headers("competition:monitor", client, {}), 401],
        ["another client", headers("competition:monitor", { aud }), 403],
      ] as Array<[string, Record<string, string>, number]>) {
        assert.equal((await call(path, { headers: attempt })).status, status, `${path} ${what}`);
      }
    }
    // D-192 item 2: closed for the Super Admin too, whatever is stated.
    for (const permission of ["competition:monitor", "offer:invalidate", "super_admin"]) {
      const res = await call(`${paths[1]}/offers/${stored.offer_id}/invalidate`, {
        method: "POST", headers: headers(permission, client, SUPER), body: { reason: "not acceptable", calculationImpact: "ranking changes" },
      });
      assert.deepEqual([res.status, res.body.code], [403, "PERMISSION_KEY_NOT_APPROVED"], permission);
    }
    assert.equal(await count("offer WHERE status = 'active'"), 1);
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test("http fee debt snapshot D-289: a service read for the one listed client of its audience; closed until configured, and no session or operator opens it", async () => {
  await start();
  await openCompetition();
  const PATH = "/internal/fee-debts/snapshot";
  const NAMES = ["FEE_DEBT_READ_OIDC_ISSUER", "FEE_DEBT_READ_JWKS_URL", "FEE_DEBT_READ_AUDIENCE", "FEE_DEBT_READ_CLIENTS"];
  const saved = NAMES.map((name) => [name, process.env[name]] as const);
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const keys = createServer((_req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "fee-debt-test" }] }));
  });
  await new Promise<void>((resolve) => keys.listen(0, "127.0.0.1", resolve));
  const issuer = `http://127.0.0.1:${(keys.address() as AddressInfo).port}`;
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const bearer = (claims: object = {}) => {
    const client = "svc-identity-service";
    const data = `${part({ alg: "RS256", kid: "fee-debt-test" })}.${part({
      iss: issuer, aud: "hamsu-fee-debt-read", azp: client, exp: Math.floor(Date.now() / 1000) + 60, preferred_username: `service-account-${client}`, ...claims,
    })}`;
    return { authorization: `Bearer ${data}.${sign("RSA-SHA256", Buffer.from(data), privateKey).toString("base64url")}` };
  };
  try {
    for (const name of NAMES) delete process.env[name];
    // Not configured: closed, also for a token that would be valid.
    const closed = await call(PATH, { headers: bearer() });
    assert.deepEqual([closed.status, closed.body?.code], [503, "SERVICE_CALLER_UNCONFIGURED"]);
    Object.assign(process.env, {
      FEE_DEBT_READ_OIDC_ISSUER: issuer, FEE_DEBT_READ_JWKS_URL: `${issuer}/certs`, FEE_DEBT_READ_AUDIENCE: "hamsu-fee-debt-read", FEE_DEBT_READ_CLIENTS: "svc-identity-service",
    });

    const open = await call(PATH, { headers: bearer() });
    assert.deepEqual([open.status, open.headers.get("cache-control")], [200, "no-store"]);
    assert.deepEqual([open.body.debts, open.body.next_cursor, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(open.body.snapshot_at)], [[], null, true]);

    // No token, a Main session, a token for another audience, another service, an operator's claims.
    account("alice");
    const other = "svc-opportunity-service";
    const refusals: Array<[CallOptions, number]> = [
      [{}, 401],
      [{ session: "alice" }, 401],
      [{ headers: { authorization: "Bearer not-a-token" } }, 401],
      [{ headers: bearer({ aud: "hamsu-identity-context" }) }, 401],
      [{ headers: bearer({ azp: other, preferred_username: `service-account-${other}` }) }, 403],
      [{ headers: bearer({ preferred_username: "operator-7", realm_access: { roles: ["super_admin"] } }) }, 403],
    ];
    for (const [attempt, status] of refusals) {
      const res = await call(PATH, attempt);
      assert.equal(res.status, status, JSON.stringify([attempt.headers ? Object.keys(attempt.headers) : attempt, res.body?.code]));
      assert.equal(res.body?.debts, undefined);
    }
    const bad = await call(`${PATH}?cursor=x`, { headers: bearer() });
    assert.deepEqual([bad.status, bad.body?.code], [400, "CURSOR_INVALID"]);
    // A read only: nothing was recorded or announced.
    assert.deepEqual([await count("fee_debt"), await count("outbox_message WHERE event_type LIKE 'fee.debt%'")], [0, 0]);
  } finally {
    await new Promise((resolve) => keys.close(resolve));
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test("http allocation disclosure D-291: a service read for the one listed client of its audience; only an established allocation is answered, and no session or operator opens it", async () => {
  await start();
  // Two winners and a reserve; only the first allocation becomes established (both of its sides confirm).
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const published = await publish();
  const bidders = [actor(), actor(), actor()];
  await submitOffer(bidders[0], offerBody(published.opportunityId, "1400", "60"), at(START + 60_000));
  await submitOffer(bidders[1], offerBody(published.opportunityId, "1300", "40"), at(START + 60_001));
  await submitOffer(bidders[2], offerBody(published.opportunityId, "1200", "40"), at(START + 60_002));
  await runCompetitionEnd(await lease(END_JOB, published.opportunityId), "w1", at(END));
  const rows = await query<{ allocation_id: string; participant_party_id: string; organizer_party_id: string }>(
    `SELECT a.allocation_id, a.participant_party_id, c.organizer_party_id FROM allocation a JOIN competition_opportunity c ON c.opportunity_id = a.opportunity_id
      WHERE a.opportunity_id = $1 ORDER BY a.rank_at_selection`, [published.opportunityId]);
  assert.equal(rows.length, 2);
  const [established, waiting] = rows;
  await confirmSetAsOrganizer(published.opportunityId, END + 3_600_000);
  accounts.clear();

  const PATH = (id: string) => `/internal/allocations/${id}/disclosure`;
  const NAMES = ["ALLOCATION_DISCLOSURE_READ_OIDC_ISSUER", "ALLOCATION_DISCLOSURE_READ_JWKS_URL", "ALLOCATION_DISCLOSURE_READ_AUDIENCE", "ALLOCATION_DISCLOSURE_READ_CLIENTS"];
  const saved = NAMES.map((name) => [name, process.env[name]] as const);
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const keys = createServer((_req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "disclosure-test" }] }));
  });
  await new Promise<void>((resolve) => keys.listen(0, "127.0.0.1", resolve));
  const issuer = `http://127.0.0.1:${(keys.address() as AddressInfo).port}`;
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const bearer = (claims: object = {}) => {
    const client = "svc-contract-service";
    const data = `${part({ alg: "RS256", kid: "disclosure-test" })}.${part({
      iss: issuer, aud: "hamsu-allocation-disclosure-read", azp: client, exp: Math.floor(Date.now() / 1000) + 60, preferred_username: `service-account-${client}`, ...claims,
    })}`;
    return { authorization: `Bearer ${data}.${sign("RSA-SHA256", Buffer.from(data), privateKey).toString("base64url")}` };
  };
  try {
    for (const name of NAMES) delete process.env[name];
    // Not configured: closed, also for a token that would be valid.
    const closed = await call(PATH(established.allocation_id), { headers: bearer() });
    assert.deepEqual([closed.status, closed.body?.code], [503, "SERVICE_CALLER_UNCONFIGURED"]);
    Object.assign(process.env, {
      ALLOCATION_DISCLOSURE_READ_OIDC_ISSUER: issuer, ALLOCATION_DISCLOSURE_READ_JWKS_URL: `${issuer}/certs`,
      ALLOCATION_DISCLOSURE_READ_AUDIENCE: "hamsu-allocation-disclosure-read", ALLOCATION_DISCLOSURE_READ_CLIENTS: "svc-contract-service",
    });

    // One confirmation creates nothing: the organizer confirmed the set, no participant has.
    for (const row of rows) {
      const early = await call(PATH(row.allocation_id), { headers: bearer() });
      assert.deepEqual([early.status, early.body?.code, early.body?.participant_party_id], [404, "NOT_FOUND", undefined]);
    }
    await confirmAsWinner(bidders[0], published.opportunityId, established.allocation_id, END + 2 * 3_600_000);

    const open = await call(PATH(established.allocation_id), { headers: bearer() });
    assert.deepEqual([open.status, open.headers.get("cache-control")], [200, "no-store"]);
    assert.deepEqual(open.body, {
      allocation_id: established.allocation_id, organizer_party_id: established.organizer_party_id,
      participant_party_id: established.participant_party_id, established_at: new Date(END + 2 * 3_600_000).toISOString(),
    });
    // The other allocation of the same result, an unknown id and a value that is no id: the same refusal.
    for (const id of [waiting.allocation_id, randomUUID(), "x", "1%20OR%201=1"]) {
      const res = await call(PATH(id), { headers: bearer() });
      assert.deepEqual([res.status, res.body?.code, res.body?.participant_party_id], [404, "NOT_FOUND", undefined], id);
    }

    // The fields of D-324: the same caller reads, for one party of the allocation, what identity shows of the other.
    const COUNTERPARTY = (id: string, asking?: string) => `/internal/allocations/${id}/counterparty${asking === undefined ? "" : `?asking_party_id=${asking}`}`;
    const person: PartyDisclosure = { partyKind: "person", name: "Synthetic Person", companyName: null, representativeName: null, contactMobile: "+4915100000000", syntheticTest: true };
    const company: PartyDisclosure = { partyKind: "company", name: null, companyName: "Synthetic Co", representativeName: null, contactMobile: null, syntheticTest: false };
    const reads: Array<[string, PartyDisclosureReason]> = [];
    let identity: "shows" | "nothing" | "down" = "shows";
    setPartyDisclosurePort({
      async disclosure(partyId, reason) {
        reads.push([partyId, reason]);
        if (identity === "down") throw new Error("down");
        return identity === "nothing" ? null : partyId === established.organizer_party_id ? company : person;
      },
    });
    try {
      const establishedAt = new Date(END + 2 * 3_600_000).toISOString();
      const asOrganizer = await call(COUNTERPARTY(established.allocation_id, established.organizer_party_id.toUpperCase()), { headers: bearer() });
      assert.deepEqual([asOrganizer.status, asOrganizer.headers.get("cache-control")], [200, "no-store"]);
      assert.deepEqual(asOrganizer.body, {
        allocation_id: established.allocation_id, established_at: establishedAt, side: "organizer",
        counterparty: { party_kind: "person", name: "Synthetic Person", company_name: null, representative_name: null, contact_mobile: "+4915100000000", synthetic_test: true },
      });
      const asWinner = await call(COUNTERPARTY(established.allocation_id, established.participant_party_id), { headers: bearer() });
      assert.deepEqual(asWinner.body, {
        allocation_id: established.allocation_id, established_at: establishedAt, side: "participant",
        counterparty: { party_kind: "company", name: null, company_name: "Synthetic Co", representative_name: null, contact_mobile: null, synthetic_test: false },
      });
      // Identity was asked about the other party, for this allocation and for the party that reads.
      const reason = (asking: string) => ({ opportunityId: published.opportunityId, allocationId: established.allocation_id, askingPartyId: asking });
      assert.deepEqual(reads, [
        [established.participant_party_id, reason(established.organizer_party_id)],
        [established.organizer_party_id, reason(established.participant_party_id)],
      ]);
      // The id of the counterparty is in no answer.
      assert.equal(JSON.stringify(asOrganizer.body).includes(established.participant_party_id), false);
      assert.equal(JSON.stringify(asWinner.body).includes(established.organizer_party_id), false);

      // Not a party of the allocation, an allocation that is not established, unknown or malformed ids, no asking party:
      // one refusal, and identity is not asked.
      reads.length = 0;
      const outsiders: Array<[string, string | undefined]> = [
        [established.allocation_id, bidders[1].partyId], [established.allocation_id, randomUUID()], [established.allocation_id, undefined],
        [established.allocation_id, "x"], [waiting.allocation_id, waiting.participant_party_id], [waiting.allocation_id, waiting.organizer_party_id],
        [randomUUID(), established.organizer_party_id], ["x", established.organizer_party_id],
      ];
      for (const [id, asking] of outsiders) {
        const res = await call(COUNTERPARTY(id, asking), { headers: bearer() });
        assert.deepEqual([res.status, res.body?.code, res.body?.counterparty], [404, "NOT_FOUND", undefined], `${id} ${asking}`);
      }
      assert.deepEqual(reads, []);

      // Identity shows nothing about the party now: an answer without fields. No answer of identity: neither.
      identity = "nothing";
      const nothing = await call(COUNTERPARTY(established.allocation_id, established.organizer_party_id), { headers: bearer() });
      assert.deepEqual([nothing.status, nothing.body?.side, nothing.body?.counterparty], [200, "organizer", null]);
      identity = "down";
      const down = await call(COUNTERPARTY(established.allocation_id, established.organizer_party_id), { headers: bearer() });
      assert.deepEqual([down.status, down.body?.code, down.body?.counterparty], [503, "PARTY_DISCLOSURE_UNAVAILABLE", undefined]);

      // The same door as the authorization read: no token, another audience, another client.
      identity = "shows";
      reads.length = 0;
      const stranger = "svc-identity-service";
      for (const [headers, status] of [[undefined, 401], [bearer({ aud: "hamsu-fee-debt-read" }), 401], [bearer({ azp: stranger, preferred_username: `service-account-${stranger}` }), 403]] as const) {
        const res = await call(COUNTERPARTY(established.allocation_id, established.organizer_party_id), headers ? { headers } : {});
        assert.deepEqual([res.status, res.body?.counterparty], [status, undefined]);
      }
      assert.deepEqual(reads, []);
    } finally {
      setPartyDisclosurePort(httpPartyDisclosurePort);
    }

    // No token, a Main session, a token for another audience, another service, an operator's claims.
    account("alice");
    const other = "svc-identity-service";
    const refusals: Array<[CallOptions, number]> = [
      [{}, 401],
      [{ session: "alice" }, 401],
      [{ headers: { authorization: "Bearer not-a-token" } }, 401],
      [{ headers: bearer({ aud: "hamsu-fee-debt-read" }) }, 401],
      [{ headers: bearer({ azp: other, preferred_username: `service-account-${other}` }) }, 403],
      [{ headers: bearer({ preferred_username: "operator-7", realm_access: { roles: ["super_admin"] } }) }, 403],
    ];
    for (const [attempt, status] of refusals) {
      const res = await call(PATH(established.allocation_id), attempt);
      assert.equal(res.status, status, JSON.stringify([attempt.headers ? Object.keys(attempt.headers) : attempt, res.body?.code]));
      assert.equal(res.body?.participant_party_id, undefined);
    }
    // A read only: nothing was announced by it.
    assert.equal(await count("outbox_message WHERE event_type = 'allocation.established'"), 1);

    // Released and suspended (D-291): the second winner stays silent and loses the allocation at the
    // window end; the invited reserve confirms and the organizer does not, so that one is suspended.
    // Neither is established, and the read answers both as it answers an unknown allocation.
    const DEADLINE = END + 24 * 3_600_000;
    const expire = async (allocationId: string, ms: number) =>
      runReservationExpiry(await lease(RESERVATION_JOB, published.opportunityId, "w1", { allocation_id: allocationId }), "w1", at(ms));
    const states = () =>
      query<{ allocation_id: string; status: string; reason: string | null; established: boolean }>(
        `SELECT allocation_id, status, COALESCE(release_reason, confirmation_suspension_reason) AS reason, established_at IS NOT NULL AS established
           FROM allocation WHERE opportunity_id = $1 ORDER BY created_at, rank_at_selection`, [published.opportunityId]);
    await expire(waiting.allocation_id, DEADLINE);
    const reserve = (await states())[2]?.allocation_id;
    assert.ok(reserve, "the reserve was invited");
    await confirmAsWinner(bidders[2], published.opportunityId, reserve, DEADLINE + 3_600_000);
    await expire(reserve, DEADLINE + 24 * 3_600_000);
    assert.deepEqual((await states()).map((r) => [r.allocation_id, r.status, r.reason, r.established]), [
      [established.allocation_id, "finalized", null, true],
      [waiting.allocation_id, "released", "response_deadline_expired", false],
      [reserve, "provisional", "organizer_not_confirmed", false],
    ]);
    for (const id of [waiting.allocation_id, reserve]) {
      const res = await call(PATH(id), { headers: bearer() });
      assert.deepEqual([res.status, res.body?.code, res.body?.participant_party_id, res.body?.organizer_party_id], [404, "NOT_FOUND", undefined, undefined], id);
    }
    const still = await call(PATH(established.allocation_id), { headers: bearer() });
    assert.deepEqual([still.status, still.body?.allocation_id], [200, established.allocation_id]);
    assert.equal(await count("outbox_message WHERE event_type = 'allocation.established'"), 1);
  } finally {
    await new Promise((resolve) => keys.close(resolve));
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test("party disclosure adapter D-324: only an answer of identity's contract is carried; 404 and 409 show nothing, everything else is no answer", async () => {
  const partyId = randomUUID();
  const reason = { opportunityId: randomUUID(), allocationId: randomUUID(), askingPartyId: randomUUID() };
  const person = { party_id: partyId, party_kind: "person", name: "Synthetic Person", company_name: null, representative_name: null, contact_mobile: "+989120000000", synthetic_test: false };
  const company = { party_id: partyId.toUpperCase(), party_kind: "company", name: null, company_name: "Synthetic Co", representative_name: "Synthetic Person", contact_mobile: null, synthetic_test: true };
  let answer: { status: number; body: unknown } = { status: 200, body: person };
  const seen: Array<[string | undefined, string | undefined]> = [];
  const server = createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/token") return void res.end(JSON.stringify({ access_token: "test-token", expires_in: 300 }));
    seen.push([req.url, req.headers.authorization]);
    res.statusCode = answer.status;
    res.end(typeof answer.body === "string" ? answer.body : JSON.stringify(answer.body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const secretFile = join(mkdtempSync(join(tmpdir(), "competition-test-")), "client-secret");
  writeFileSync(secretFile, "not-a-real-secret\n");
  const NAMES = ["IDENTITY_INTERNAL_URL", "CONFIG_READ_TOKEN_URL", "CONFIG_READ_CLIENT_ID", "CONFIG_READ_CLIENT_SECRET_FILE"];
  const saved = NAMES.map((name) => [name, process.env[name]] as const);
  try {
    delete process.env.IDENTITY_INTERNAL_URL;
    // Not configured: no answer and no call.
    await assert.rejects(httpPartyDisclosurePort.disclosure(partyId, reason), /cannot be read/);
    assert.deepEqual(seen, []);
    Object.assign(process.env, { IDENTITY_INTERNAL_URL: origin, CONFIG_READ_TOKEN_URL: `${origin}/token`, CONFIG_READ_CLIENT_ID: "svc-competition-service", CONFIG_READ_CLIENT_SECRET_FILE: secretFile });
    assert.deepEqual(await httpPartyDisclosurePort.disclosure(partyId, reason),
      { partyKind: "person", name: "Synthetic Person", companyName: null, representativeName: null, contactMobile: "+989120000000", syntheticTest: false });
    // The three ids of the reason travel with the question; identity records them.
    assert.equal(seen.length, 1);
    const asked = new URL(origin + seen[0][0]);
    assert.equal(asked.pathname, `/internal/identity/party-disclosure/${partyId}`);
    assert.deepEqual(Object.fromEntries(asked.searchParams), { opportunity_id: reason.opportunityId, allocation_id: reason.allocationId, asking_party_id: reason.askingPartyId });
    assert.match(String(seen[0][1]), /^Bearer .+/);
    answer = { status: 200, body: company };
    assert.deepEqual(await httpPartyDisclosurePort.disclosure(partyId, reason),
      { partyKind: "company", name: null, companyName: "Synthetic Co", representativeName: "Synthetic Person", contactMobile: null, syntheticTest: true });
    // A field outside the contract is not carried.
    answer = { status: 200, body: { ...person, national_id: "0000000000" } };
    assert.deepEqual(Object.keys((await httpPartyDisclosurePort.disclosure(partyId, reason)) ?? {}).sort(), ["companyName", "contactMobile", "name", "partyKind", "representativeName", "syntheticTest"]);
    for (const status of [404, 409]) {
      answer = { status, body: { code: "PARTY_HOLDER_UNCLEAR" } };
      assert.equal(await httpPartyDisclosurePort.disclosure(partyId, reason), null);
    }
    const noAnswers: Array<{ status: number; body: unknown }> = [
      { status: 500, body: person }, { status: 503, body: {} }, { status: 400, body: { code: "SAME_PARTY" } }, { status: 401, body: {} }, { status: 403, body: {} },
      { status: 200, body: { ...person, party_id: randomUUID() } }, { status: 200, body: { ...person, name: null } }, { status: 200, body: { ...person, name: " " } },
      { status: 200, body: { ...person, company_name: "Synthetic Co" } }, { status: 200, body: { ...person, party_kind: "other" } },
      { status: 200, body: { ...person, contact_mobile: "09120000000" } }, { status: 200, body: { ...person, contact_mobile: 989120000000 } },
      { status: 200, body: { ...company, company_name: null } }, { status: 200, body: { ...company, name: "Synthetic Person" } },
      { status: 200, body: { ...company, representative_name: 7 } }, { status: 200, body: {} }, { status: 200, body: "not json" },
      // D-362: the test mark is never guessed. An answer without it, or with anything but a boolean, is unreadable.
      { status: 200, body: { ...person, synthetic_test: undefined } }, { status: 200, body: { ...person, synthetic_test: "true" } },
      { status: 200, body: { ...person, synthetic_test: null } }, { status: 200, body: { ...company, synthetic_test: 1 } },
    ];
    for (const next of noAnswers) {
      answer = next;
      await assert.rejects(httpPartyDisclosurePort.disclosure(partyId, reason), /cannot be read/, JSON.stringify(next));
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test("http confirmation review D-323: four separate keys of the marketplace command client; the operator comes from the token; the cancellation stays closed", async () => {
  await start();
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const published = await publish();
  await submitOffer(actor(), offerBody(published.opportunityId, "1400", "60"), at(START + 60_000));
  await runCompetitionEnd(await lease(END_JOB, published.opportunityId), "w1", at(END));
  const [{ allocation_id: allocationId }] = await query<{ allocation_id: string }>("SELECT allocation_id FROM allocation WHERE opportunity_id = $1", [published.opportunityId]);
  await lapseUnconfirmed(published.opportunityId, allocationId);
  const realm = financeRealm();
  const NAMES = ["ADMIN_OIDC_ISSUER", "ADMIN_PANEL_CLIENT_ID", "ADMIN_SIGNING_KEYS_FILE", "MARKET_COMMAND_AUDIENCE", "MARKET_COMMAND_CLIENT_ID"];
  const saved = NAMES.map((name) => [name, process.env[name]] as const);
  const aud = "hamsu-marketplace-command";
  const client = { aud, azp: "hamsu-admin-market-command", client_id: "hamsu-admin-market-command" };
  const headers = (permission?: string, service: object = client, operator: object = { aud }): Record<string, string> => ({
    authorization: `Bearer ${realm.service(service)}`, "x-admin-operator-token": realm.operator(operator), ...(permission ? { "x-admin-permission": permission } : {}),
  });
  const BASE = "/internal/marketplace/result-confirmations";
  const KEYS = ["result_confirmation:view", "result_confirmation:review", "result_confirmation:extend", "result_confirmation:cancel"];
  const routes: Array<[string, string, string, unknown]> = [
    ["GET", BASE, KEYS[0], undefined], ["GET", `${BASE}/${allocationId}`, KEYS[0], undefined],
    ["POST", `${BASE}/${allocationId}/notes`, KEYS[1], { note: "the organizer was called" }],
    ["POST", `${BASE}/${allocationId}/extension`, KEYS[2], { hours: 2, reason: "the organizer asked for time" }],
    ["POST", `${BASE}/${allocationId}/cancellation`, KEYS[3], { reason: "the organizer cannot be reached" }],
  ];
  try {
    Object.assign(process.env, realm.environment, { MARKET_COMMAND_AUDIENCE: aud, MARKET_COMMAND_CLIENT_ID: client.client_id });
    const SUPER = { aud, realm_access: { roles: ["super_admin"] } };
    // Every route takes its own key and no other: not another key of the four, not a wildcard, not the Super Admin role by itself.
    for (const [method, path, key, body] of routes) {
      for (const permission of [undefined, ...KEYS.filter((k) => k !== key), "competition:monitor", "opportunity:approve", "*", "super_admin"]) {
        const refused = await call(path, { method, headers: headers(permission, client, SUPER), body });
        assert.deepEqual([refused.status, refused.body.code], [403, "PERMISSION_KEY_NOT_APPROVED"], `${method} ${path} ${permission}`);
      }
      const { authorization, ...noBearer } = headers(key);
      const { "x-admin-operator-token": operatorToken, ...noOperator } = headers(key);
      assert.ok(authorization && operatorToken);
      for (const [what, attempt, status] of [
        ["no bearer", noBearer, 401], ["no operator token", noOperator, 401],
        ["another audience", headers(key, { ...client, aud: "hamsu-competition-finance-command" }), 401],
        ["another client", headers(key, { aud }), 403],
      ] as Array<[string, Record<string, string>, number]>) {
        assert.equal((await call(path, { method, headers: attempt, body })).status, status, `${method} ${path} ${what}`);
      }
    }
    assert.deepEqual([await count("confirmation_review_step"), await count("allocation WHERE confirmation_suspended_at IS NOT NULL")], [1, 1]);

    const list = await call(BASE, { headers: headers(KEYS[0]) });
    assert.deepEqual([list.status, list.body.cases.map((c: { allocationId: string; state: string }) => [c.allocationId, c.state])], [200, [[allocationId, "in_review"]]]);
    // The operator of a record is the subject of the verified token; a name written into the body is refused as an unknown field.
    const forged = await call(`${BASE}/${allocationId}/notes`, { method: "POST", headers: headers(KEYS[1]), body: { note: "the organizer was called", operatorId: "someone-else" } });
    assert.equal(forged.status, 400);
    const noted = await call(`${BASE}/${allocationId}/notes`, { method: "POST", headers: headers(KEYS[1]), body: { note: "the organizer was called" } });
    assert.deepEqual([noted.status, noted.body.steps.length], [200, 2]);
    const recorded = noted.body.steps[1].actorId;
    assert.ok(typeof recorded === "string" && recorded.length > 0 && recorded !== "system" && recorded !== "someone-else");
    // A sensitive command takes each operator token once.
    const once = headers(KEYS[1]);
    assert.equal((await call(`${BASE}/${allocationId}/notes`, { method: "POST", headers: once, body: { note: "a second note" } })).status, 200);
    assert.notEqual((await call(`${BASE}/${allocationId}/notes`, { method: "POST", headers: once, body: { note: "the same token again" } })).status, 200);
    assert.equal(await count("confirmation_review_step WHERE step = 'noted'"), 2);

    // Closed until what follows the release is decided: nothing is released and nothing recorded.
    const cancel = await call(`${BASE}/${allocationId}/cancellation`, { method: "POST", headers: headers(KEYS[3]), body: { reason: "the organizer cannot be reached" } });
    assert.deepEqual([cancel.status, cancel.body.code], [503, "REVIEW_CLOSE_NOT_AVAILABLE"]);
    assert.deepEqual([await count("allocation WHERE status = 'released'"), await count("confirmation_review_step")], [0, 3]);
    const unknown = await call(`${BASE}/${randomUUID()}`, { headers: headers(KEYS[0]) });
    assert.deepEqual([unknown.status, unknown.body.code], [404, "NOT_FOUND"]);
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test("http invoice facts: a service read for contract-service under its own audience; closed until configured, and no session or operator opens it", async () => {
  await start();
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const published = await publish();
  await submitOffer(actor(), offerBody(published.opportunityId, "1300", "100"), at(START + 60_000));
  await runCompetitionEnd(await lease(END_JOB, published.opportunityId), "w1", at(END));
  await establishAll(published.opportunityId, END + 3_600_000);
  // Read with the function of the service itself, so the expectation cannot drift from its SQL.
  const ids = await query<{ invoice_id: string }>("SELECT invoice_id FROM invoice ORDER BY liable_side");
  const invoices: InvoiceFactsRow[] = [];
  for (const { invoice_id } of ids) invoices.push((await readInvoiceFacts(invoice_id))!);
  // The established transaction has its two debts, so both invoices carry the deadline of their own debt.
  assert.deepEqual(invoices.map((i) => [i.restriction_paused === null, i.due_at instanceof Date || i.restriction_paused === true]), [[false, true], [false, true]]);
  assert.equal(invoices.length, 2);
  // Once against the table itself: the function above and the route share their SQL, so a wrong column there would agree with itself.
  const stored = await query<{ invoice_id: string; allocation_id: string; liable_party_id: string; amount: string; currency: string }>(
    "SELECT invoice_id, allocation_id, liable_party_id, fee_amount_irr::text AS amount, currency FROM invoice ORDER BY liable_side");
  const [theAllocation] = await query<{ allocation_id: string; participant_party_id: string }>("SELECT allocation_id, participant_party_id FROM allocation WHERE opportunity_id = $1", [published.opportunityId]);
  assert.deepEqual(invoices.map((i) => [i.invoice_id, i.allocation_id, i.liable_party_id, i.amount, i.currency]), stored.map((r) => [r.invoice_id, r.allocation_id, r.liable_party_id, r.amount, r.currency]));
  assert.deepEqual([stored.map((r) => r.allocation_id), stored.map((r) => r.amount), stored.map((r) => r.liable_party_id).sort()],
    [[theAllocation.allocation_id, theAllocation.allocation_id], ["1300", "1300"], [theAllocation.participant_party_id, published.organizerPartyId].sort()]);

  const PATH = (id: string) => `/internal/finance/invoices/${id}/facts`;
  const NAMES = ["COMPETITION_INVOICE_READ_OIDC_ISSUER", "COMPETITION_INVOICE_READ_JWKS_URL", "COMPETITION_INVOICE_READ_AUDIENCE", "COMPETITION_INVOICE_READ_CLIENTS"];
  const saved = NAMES.map((name) => [name, process.env[name]] as const);
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const keys = createServer((_req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "invoice-facts-test" }] }));
  });
  await new Promise<void>((resolve) => keys.listen(0, "127.0.0.1", resolve));
  const issuer = `http://127.0.0.1:${(keys.address() as AddressInfo).port}`;
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const bearer = (claims: object = {}) => {
    const client = "svc-contract-service";
    const data = `${part({ alg: "RS256", kid: "invoice-facts-test" })}.${part({
      iss: issuer, aud: "hamsu-competition-invoice-read", azp: client, exp: Math.floor(Date.now() / 1000) + 60, preferred_username: `service-account-${client}`, ...claims,
    })}`;
    return { authorization: `Bearer ${data}.${sign("RSA-SHA256", Buffer.from(data), privateKey).toString("base64url")}` };
  };
  try {
    for (const name of NAMES) delete process.env[name];
    // Not configured: closed, also for a token that would be valid.
    const closed = await call(PATH(invoices[0].invoice_id), { headers: bearer() });
    assert.deepEqual([closed.status, closed.body?.code, closed.body?.liable_party_id], [503, "SERVICE_CALLER_UNCONFIGURED", undefined]);
    Object.assign(process.env, {
      COMPETITION_INVOICE_READ_OIDC_ISSUER: issuer, COMPETITION_INVOICE_READ_JWKS_URL: `${issuer}/certs`,
      COMPETITION_INVOICE_READ_AUDIENCE: "hamsu-competition-invoice-read", COMPETITION_INVOICE_READ_CLIENTS: "svc-contract-service",
    });

    for (const invoice of invoices) {
      const open = await call(PATH(invoice.invoice_id), { headers: bearer() });
      assert.deepEqual([open.status, open.headers.get("cache-control")], [200, "no-store"]);
      // Exactly the six facts, the internal number, the test mark and the deadline of the debt: no rate, tariff or name.
      assert.match(open.body.invoice_number, /^INV-\d{4}-\d{6,}$/);
      assert.deepEqual(open.body, { ...invoice, due_at: invoice.due_at ? invoice.due_at.toISOString() : null, fee_account_text: null });
      assert.equal(open.body.synthetic_test, false);
      assert.ok(/^(0|[1-9]\d*)(\.\d+)?$/.test(open.body.amount), open.body.amount);
    }
    const unknown = await call(PATH(randomUUID()), { headers: bearer() });
    assert.deepEqual([unknown.status, unknown.body?.code], [404, "NOT_FOUND"]);
    const bad = await call(PATH("x"), { headers: bearer() });
    assert.equal(bad.status, 400);

    // No token, a Main session, a token for another audience, another service, an operator's claims.
    account("alice");
    const other = "svc-identity-service";
    const refusals: Array<[CallOptions, number]> = [
      [{}, 401],
      [{ session: "alice" }, 401],
      [{ headers: { authorization: "Bearer not-a-token" } }, 401],
      [{ headers: bearer({ aud: "hamsu-allocation-disclosure-read" }) }, 401],
      [{ headers: bearer({ azp: other, preferred_username: `service-account-${other}` }) }, 403],
      [{ headers: bearer({ preferred_username: "operator-7", realm_access: { roles: ["super_admin"] } }) }, 403],
    ];
    for (const [attempt, status] of refusals) {
      const res = await call(PATH(invoices[0].invoice_id), attempt);
      assert.equal(res.status, status, JSON.stringify([attempt.headers ? Object.keys(attempt.headers) : attempt, res.body?.code]));
      assert.equal(res.body?.liable_party_id, undefined);
    }
    // A read only: no invoice changed.
    assert.deepEqual(await query("SELECT invoice_id, status FROM invoice ORDER BY liable_side"), invoices.map((i) => ({ invoice_id: i.invoice_id, status: i.status })));
  } finally {
    accounts.clear();
    await new Promise((resolve) => keys.close(resolve));
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test("http reports D-361: each read key opens its own reads and nothing else; export stays refused for every caller", async () => {
  await start();
  await resetDb();
  const realm = financeRealm();
  const NAMES = ["ADMIN_OIDC_ISSUER", "ADMIN_PANEL_CLIENT_ID", "ADMIN_SIGNING_KEYS_FILE", "MARKET_COMMAND_AUDIENCE", "MARKET_COMMAND_CLIENT_ID"];
  const saved = NAMES.map((name) => [name, process.env[name]] as const);
  const aud = "hamsu-marketplace-command";
  const client = { aud, azp: "hamsu-admin-market-command", client_id: "hamsu-admin-market-command" };
  const SUPER = { aud, realm_access: { roles: ["super_admin"] } };
  const headers = (permission?: string): Record<string, string> => ({
    authorization: `Bearer ${realm.service(client)}`, "x-admin-operator-token": realm.operator(SUPER), ...(permission ? { "x-admin-permission": permission } : {}),
  });
  const BASE = "/internal/marketplace/reports";
  const Q = "from=2026-03-01&to=2026-03-31";
  const KEYS = ["report_market:view", "report_market:export", "report_finance:view", "report_finance:export"];
  const routes: Array<[string, string]> = [
    [`${BASE}/allocations?${Q}`, KEYS[0]], [`${BASE}/allocations/records?${Q}`, KEYS[0]], [`${BASE}/allocations/records?${Q}&export=true`, KEYS[1]],
    [`${BASE}/finance?${Q}`, KEYS[2]], [`${BASE}/finance/invoices?${Q}`, KEYS[2]], [`${BASE}/finance/invoices?${Q}&export=true`, KEYS[3]],
    [`${BASE}/finance/debts?${Q}`, KEYS[2]], [`${BASE}/finance/debts?${Q}&export=true`, KEYS[3]],
  ];
  try {
    Object.assign(process.env, realm.environment, { MARKET_COMMAND_AUDIENCE: aud, MARKET_COMMAND_CLIENT_ID: client.client_id });
    // D-361: the two read keys are active. Every other permission is refused on a read, the other
    // group's key and the export key included; an export is refused whatever is stated, the Super
    // Admin's token included, because the export keys are not released.
    for (const [path, key] of routes) {
      const isExport = key.endsWith(":export");
      for (const permission of [undefined, ...KEYS.filter((k) => k !== key), ...(isExport ? [key] : []), "competition:monitor", "invoice:view", "*", "super_admin"]) {
        const refused = await call(path, { headers: headers(permission) });
        assert.deepEqual([refused.status, refused.body.code], [403, "PERMISSION_KEY_NOT_APPROVED"], `${path} ${permission}`);
      }
      // Without both tokens there is no answer about keys.
      assert.equal((await call(path, { headers: { "x-admin-permission": key } })).status, 401, path);
      assert.equal((await call(path, { headers: { authorization: headers(key).authorization, "x-admin-permission": key } })).status, 401, path);
      if (isExport) continue;
      const read = await call(path, { headers: headers(key) });
      assert.equal(read.status, 200, `${path} ${JSON.stringify(read.body)}`);
      // The rules of the read stay: a range is required.
      assert.equal((await call(path.split("?")[0], { headers: headers(key) })).status, 400, path);
    }
    // Only reads: no route of the group takes a write.
    assert.equal((await call(`${BASE}/allocations?${Q}`, { method: "POST", headers: headers(KEYS[0]), body: {} })).status, 404);
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test("http stop: an open ranking stream ends with the stop, a later one ends at once, and the server closes", async () => {
  await start();
  const id = await openCompetition();
  account("alice");
  const url = `${base}/api/v1/competitions/${id}/ranking/stream`;
  const open = await fetch(url, { headers: { cookie: "s=alice" } });
  assert.equal(open.status, 200);
  const reader = open.body!.getReader();
  assert.equal((await reader.read()).done, false);
  const drained = (async () => {
    for (;;) if ((await reader.read()).done) return "ended";
  })();
  const within = <T>(work: Promise<T>, what: string) =>
    Promise.race([work, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${what} did not finish in 5 s`)), 5000).unref())]);

  const before = rankingHub.listenerCount("changed");
  assert.ok(before >= 1);
  await rankingHub.stop();
  assert.equal(await within(drained, "the open stream"), "ended");
  // Opened after the stop began: it ends at once and leaves no listener behind.
  const late = await fetch(url, { headers: { cookie: "s=alice" } });
  assert.equal(/event:/.test(await within(late.text(), "the late stream")), false);
  assert.deepEqual([rankingHub.listenerCount("changed"), rankingHub.listenerCount("resync"), rankingHub.listenerCount("stopping")], [0, 0, 0]);
  // The HTTP server closes although streams and keep-alive connections were open.
  await within(app!.close(), "app.close()");
  app = null;
});
