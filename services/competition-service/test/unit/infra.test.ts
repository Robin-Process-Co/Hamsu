import assert from "node:assert/strict";
import { createSign, generateKeyPairSync } from "crypto";
import { readFileSync } from "fs";
import { createServer } from "http";
import { join } from "path";
import {
  requireCommandPermission, requireMarketCommandCaller, requireReason, resetJwksCache,
} from "../../src/infra/admin-command";
import { DomainError } from "../../src/infra/errors";
import { fingerprint, runIdempotent, type IdempotencyStore, type StoredResponse } from "../../src/infra/idempotency";
import { test } from "../harness";

function memoryStore(fail: Partial<Record<keyof IdempotencyStore, () => boolean>> = {}) {
  const data = new Map<string, string>();
  const guard = (op: keyof IdempotencyStore) => {
    if (fail[op]?.()) throw new Error("redis unavailable");
  };
  const store: IdempotencyStore = {
    async setIfAbsent(key, value) {
      guard("setIfAbsent");
      if (data.has(key)) return false;
      data.set(key, value);
      return true;
    },
    async get(key) {
      guard("get");
      return data.get(key) ?? null;
    },
    async set(key, value) {
      guard("set");
      data.set(key, value);
    },
    async del(key) {
      guard("del");
      data.delete(key);
    },
  };
  return { store, data };
}
const opts = (fp = "f1") => ({ operation: "offer_submit", scope: "party", key: "k".repeat(16), fingerprint: fp, ttlSeconds: 60 });
const errorCode = async (p: Promise<unknown>) => p.then(() => "resolved", (e) => (e instanceof DomainError ? e.code : `other:${e.message}`));

test("idempotency D-062: same key and fingerprint replays the original response", async () => {
  const { store } = memoryStore();
  let runs = 0;
  const exec = async (): Promise<StoredResponse> => ({ status: 201, body: { n: ++runs } });
  const first = await runIdempotent(store, opts(), exec);
  const second = await runIdempotent(store, opts(), exec);
  assert.deepEqual([first.replayed, second.replayed, runs], [false, true, 1]);
  assert.deepEqual(second.response, first.response);
});

test("idempotency: a business rejection is replayed too", async () => {
  const { store } = memoryStore();
  let runs = 0;
  const exec = async (): Promise<StoredResponse> => ({ status: 422, body: { code: "OFFER_REJECTED", n: ++runs } });
  await runIdempotent(store, opts(), exec);
  const again = await runIdempotent(store, opts(), exec);
  assert.equal(again.response.status, 422);
  assert.equal(runs, 1);
});

test("idempotency: same key with a different payload is a conflict", async () => {
  const { store } = memoryStore();
  await runIdempotent(store, opts("f1"), async () => ({ status: 200, body: {} }));
  assert.equal(await errorCode(runIdempotent(store, opts("f2"), async () => ({ status: 200, body: {} }))), "IDEMPOTENCY_KEY_REUSED");
  assert.notEqual(fingerprint({ a: 1, b: 2 }), fingerprint({ a: 1, b: 3 }));
  assert.equal(fingerprint({ a: 1, b: 2 }), fingerprint({ b: 2, a: 1 }));
});

test("idempotency: concurrent execution of one key runs once; the other caller gets a conflict", async () => {
  const { store } = memoryStore();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let runs = 0;
  const first = runIdempotent(store, opts(), async () => {
    runs++;
    await gate;
    return { status: 201, body: {} };
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(await errorCode(runIdempotent(store, opts(), async () => ({ status: 201, body: { dup: ++runs } }))), "IDEMPOTENCY_IN_PROGRESS");
  release();
  await first;
  assert.equal(runs, 1);
});

test("idempotency: Redis down before execution refuses the command and writes nothing", async () => {
  const { store } = memoryStore({ setIfAbsent: () => true });
  let runs = 0;
  const code = await errorCode(runIdempotent(store, opts(), async () => ({ status: 201, body: { n: ++runs } })));
  assert.deepEqual([code, runs], ["IDEMPOTENCY_STORE_UNAVAILABLE", 0]);
});

test("idempotency: Redis lost after the database commit still returns the acknowledgement", async () => {
  const { store } = memoryStore({ set: () => true });
  const outcome = await runIdempotent(store, opts(), async () => ({ status: 201, body: { committed: true } }));
  assert.deepEqual(outcome.response, { status: 201, body: { committed: true } });
  // The reservation is still in progress, so a retry cannot run the command a second time.
  assert.equal(await errorCode(runIdempotent(store, opts(), async () => ({ status: 201, body: {} }))), "IDEMPOTENCY_IN_PROGRESS");
});

test("idempotency: database failure after the reservation releases it so the caller can retry", async () => {
  const { store, data } = memoryStore();
  await assert.rejects(runIdempotent(store, opts(), async () => { throw new Error("pg down"); }));
  assert.equal(data.size, 0);
  const retry = await runIdempotent(store, opts(), async () => ({ status: 201, body: { ok: true } }));
  assert.equal(retry.replayed, false);
});

test("admin commands: OPEN permission keys are refused for everyone", () => {
  for (const command of ["competition.view", "offer.invalidate", "opportunity.approve", "opportunity.reject", "opportunity.review"]) {
    for (const stated of [undefined, "", "super_admin", "*", "opportunity:cancel", command]) {
      assert.throws(() => requireCommandPermission(command, stated), (e: DomainError) => e.code === "PERMISSION_KEY_NOT_APPROVED");
    }
  }
});

const UNRESOLVED = ["opportunity.review", "opportunity.approve", "opportunity.reject", "competition.view", "offer.invalidate"];
/** Sets every `MARKET_COMMAND_KEY_*` name a deployment could try, runs `fn`, then removes them. */
function withCommandKeyEnvironment(fn: () => void): void {
  const commands = ["opportunity.review", "opportunity.approve", "opportunity.reject", "opportunity.cancel", "competition.view",
    "offer.invalidate", "catalog.read", "catalog.manage", "catalog.publish_template", "document.review"];
  const names = commands.map((c) => `MARKET_COMMAND_KEY_${c.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`);
  for (const [i, name] of names.entries()) process.env[name] = commands[i].replace(".", ":");
  try {
    fn();
  } finally {
    for (const name of names) delete process.env[name];
  }
}

test("admin commands: no environment value activates an unresolved command or moves an approved one (TASK 14N)", () => {
  withCommandKeyEnvironment(() => {
    for (const command of UNRESOLVED) {
      for (const stated of [command.replace(".", ":"), "opportunity:cancel", "*", "super_admin"]) {
        assert.throws(() => requireCommandPermission(command, stated), (e: DomainError) => e.code === "PERMISSION_KEY_NOT_APPROVED", `${command} ${stated}`);
      }
    }
    assert.equal(requireCommandPermission("opportunity.cancel", "opportunity:cancel"), "opportunity:cancel");
    assert.throws(() => requireCommandPermission("opportunity.cancel", "opportunity:cancel".replace(":", ".")), (e: DomainError) => e.code === "COMMAND_PERMISSION_REJECTED");
  });
  for (const name of ["constructor", "toString", "__proto__", ""]) {
    assert.throws(() => requireCommandPermission(name, "x:y"), (e: DomainError) => e.code === "PERMISSION_KEY_NOT_APPROVED", name);
  }
  const source = readFileSync(join(__dirname, "../../src/infra/admin-command.ts"), "utf8");
  assert.equal(source.includes("MARKET_COMMAND_KEY"), false);
});

test("admin commands: the approved key must match exactly; there is no wildcard", () => {
  assert.equal(requireCommandPermission("opportunity.cancel", "opportunity:cancel"), "opportunity:cancel");
  for (const stated of [undefined, "*", "super_admin", "kyc:decide", "opportunity:cancel "]) {
    assert.throws(() => requireCommandPermission("opportunity.cancel", stated), (e: DomainError) => e.code === "COMMAND_PERMISSION_REJECTED");
  }
  assert.throws(() => requireReason("  "), (e: DomainError) => e.code === "REASON_REQUIRED" && e.getStatus() === 400);
});

test("admin commands: caller token must be the marketplace client and audience of the Admin IdP", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1" };
  const server = createServer((_, res) => res.end(JSON.stringify({ keys: [jwk] })));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  process.env.ADMIN_OIDC_ISSUER = "https://admin-idp.test/realms/admin";
  process.env.ADMIN_OIDC_JWKS_URL = `http://127.0.0.1:${port}/jwks`;
  process.env.MARKET_COMMAND_CLIENT_ID = "market-command";
  process.env.MARKET_COMMAND_AUDIENCE = "market-command-api";
  resetJwksCache();
  const sign = (claims: Record<string, unknown>, key = privateKey, alg = "RS256") => {
    const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
    const head = `${enc({ alg, kid: "k1" })}.${enc(claims)}`;
    return `Bearer ${head}.${createSign("RSA-SHA256").update(head).end().sign(key).toString("base64url")}`;
  };
  const good = {
    iss: "https://admin-idp.test/realms/admin", exp: Math.floor(Date.now() / 1000) + 60,
    azp: "market-command", aud: "market-command-api",
  };
  try {
    await requireMarketCommandCaller(sign(good));
    const refused = async (token: string | undefined) =>
      requireMarketCommandCaller(token).then(() => "accepted", (e: DomainError) => e.getStatus());
    assert.equal(await refused(undefined), 401);
    assert.equal(await refused("Bearer not.a.token"), 401);
    assert.equal(await refused(sign({ ...good, iss: "https://main-idp.test/realms/main" })), 401);
    assert.equal(await refused(sign({ ...good, exp: Math.floor(Date.now() / 1000) - 1 })), 401);
    assert.equal(await refused(sign(good, other.privateKey)), 401);
    assert.equal(await refused(sign(good, privateKey, "none")), 401);
    // A KYC command token (other client and audience) is not accepted here.
    assert.equal(await refused(sign({ ...good, azp: "kyc-command", aud: "kyc-command-api" })), 403);
    assert.equal(await refused(sign({ ...good, aud: "kyc-command-api" })), 403);
    assert.equal(await refused(sign({ ...good, azp: "kyc-command" })), 403);
    delete process.env.MARKET_COMMAND_AUDIENCE;
    assert.equal(await refused(sign(good)), 503);
  } finally {
    server.close();
  }
});

test("public edge: Kong routes none of the internal command prefixes", () => {
  const kong = readFileSync(join(__dirname, "../../../../infra/kong/kong.yml"), "utf8");
  assert.equal(/\/internal\b/.test(kong), false, "kong.yml must not route /internal");
});

test("no competition-time extension exists in the schema or the API (D-025)", () => {
  const sql = readFileSync(join(__dirname, "../../flyway/sql/V2__competition_domain.sql"), "utf8").toLowerCase();
  const mentions = sql.match(/[a-z_]*exten[a-z_]*/g) ?? [];
  assert.deepEqual([...new Set(mentions)], ["automatic_extension_enabled"]);
  const routes = readFileSync(join(__dirname, "../../src/http/public.controller.ts"), "utf8")
    + readFileSync(join(__dirname, "../../src/http/internal.controller.ts"), "utf8");
  assert.equal(/extend|extension/i.test(routes), false);
});
