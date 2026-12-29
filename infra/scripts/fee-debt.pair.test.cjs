// Run by service-identity.integration.sh. Both real sides of the fee-debt read (D-289): the compiled
// competition-service and the compiled comparison of identity-service, each with its own database, and
// tokens of a real Keycloak. The settings of the reader are the ones in docker-compose.dev.yml, so that
// a wrong name or value there fails here. Synthetic debts; no amount or person is involved.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const path = require("node:path");
const { after, before, test } = require("node:test");

const root = path.join(__dirname, "../..");
const competition = path.join(root, "services/competition-service");
const identity = path.join(root, "services/identity-service");
const from = createRequire(path.join(competition, "package.json"));
const secretFile = (name) => path.join(process.env.SID_WORK, `${name}.secret`);

const compose = readFileSync(path.join(root, "docker-compose.dev.yml"), "utf8").replaceAll("\r", "");
/** The literal of one setting of one service, with the address of the test server in place of the container's. */
function setting(service, name) {
  const block = new RegExp(`^  ${service}:\\n((?: {4}.*\\n|\\n)+)`, "m").exec(compose)?.[1];
  assert.ok(block, `${service} is in the Compose file`);
  const values = [...block.matchAll(new RegExp(`^ {6}${name}: (.+)$`, "gm"))].map((m) => m[1].replace(/^"(.*)"$/, "$1"));
  assert.equal(values.length, 1, `${service} has ${name} once`);
  return values[0].replace("http://keycloak:8080", process.env.SID_BASE);
}

const READER = ["FEE_DEBT_READ_OIDC_ISSUER", "FEE_DEBT_READ_JWKS_URL", "FEE_DEBT_READ_AUDIENCE", "FEE_DEBT_READ_CLIENTS"];
for (const name of READER) process.env[name] = setting("competition-service", name);
for (const name of ["SERVICE_TOKEN_URL", "SERVICE_CLIENT_ID"]) process.env[name] = setting("identity-service", name);
process.env.SERVICE_CLIENT_SECRET_FILE = secretFile("identity");

const { compareFeeDebts, feeDebtReason } = require(path.join(identity, "dist/participation/fee-debt.js"));
const { fetchFeeDebtSnapshot } = require(path.join(identity, "dist/participation/fee-debt.worker.js"));
const identityDb = require(path.join(identity, "dist/db.js"));
const competitionDb = require(path.join(competition, "dist/infra/db.js"));

let app;
before(async () => {
  // Each module opens its pool once, with the address that is set at that moment.
  process.env.DATABASE_URL = process.env.IDENTITY_TEST_URL;
  identityDb.getPool();
  process.env.DATABASE_URL = process.env.COMPETITION_TEST_URL;
  competitionDb.getPool();
  const { NestFactory } = from("@nestjs/core");
  app = await NestFactory.create(require(path.join(competition, "dist/app.module.js")).AppModule, { logger: ["error", "warn"] });
  await app.listen(0, "127.0.0.1");
  process.env.COMPETITION_INTERNAL_URL = `http://127.0.0.1:${app.getHttpServer().address().port}`;
});
after(async () => {
  await app?.close();
  await competitionDb.closePool();
  await identityDb.getPool().end();
});

const party = async () =>
  (await identityDb.query("INSERT INTO trading_party (party_type) VALUES ('legal_entity') RETURNING trading_party_id AS id")).rows[0].id;
const sync = async () => (await identityDb.query("SELECT compared_at, last_error FROM fee_debt_sync")).rows[0];

/** A debt of an allocation that this database does not hold; its history row and its own guards are real. */
async function publish(debtId, partyId, dueInHours) {
  await competitionDb.withTransaction(async (db) => {
    const allocation = randomUUID();
    const due = `clock_timestamp() + make_interval(hours => ${Number(dueInHours)})`;
    await db.query(
      `INSERT INTO fee_debt (debt_id, allocation_id, liable_party_id, liable_side, established_at, revision, due_at, restriction_paused, occurred_at)
       VALUES ($1, $2, $3, 'winning_participant', now() - interval '1 minute', 1, ${due}, false, now() - interval '1 minute')`,
      [debtId, allocation, partyId],
    );
    await db.query(
      `INSERT INTO fee_debt_revision (debt_id, revision, cause, due_at, restriction_paused, occurred_at)
       SELECT debt_id, revision, 'transaction_established', due_at, restriction_paused, occurred_at FROM fee_debt WHERE debt_id = $1`,
      [debtId],
    );
  });
}

test("the switch of the comparison is off in Compose", () => {
  assert.equal(setting("identity-service", "FEE_DEBT_SYNC_ENABLED"), "false");
});

test("the read of the debts has one audience and one caller", () => {
  // Exact: the refusals below end at the audience and would not notice a second caller.
  assert.equal(setting("competition-service", "FEE_DEBT_READ_AUDIENCE"), "hamsu-fee-debt-read");
  assert.equal(setting("competition-service", "FEE_DEBT_READ_CLIENTS"), "svc-identity-service");
});

test("with the settings of Compose, identity-service reads every debt and decides from it", async () => {
  const [free, late, open] = [await party(), await party(), await party()];
  assert.equal(await feeDebtReason(free), "FEE_DEBT_UNKNOWN", "nothing was compared yet");
  assert.deepEqual(await compareFeeDebts(fetchFeeDebtSnapshot), { ok: true, changed: 0 });
  assert.equal(await feeDebtReason(late), null, "compared, and no debt exists");

  await publish(randomUUID(), late, -1);
  await publish(randomUUID(), open, 72);
  assert.deepEqual(await compareFeeDebts(fetchFeeDebtSnapshot), { ok: true, changed: 2 });
  assert.equal(await feeDebtReason(late), "FEE_DEBT_OVERDUE");
  assert.equal(await feeDebtReason(open), null, "a debt that is not due closes nothing");
  assert.equal(await feeDebtReason(free), null);
  assert.equal((await sync()).last_error, null);
});

test("without the settings of the reader nothing is compared, and the age is not renewed", async () => {
  const earlier = (await sync()).compared_at;
  assert.ok(earlier);
  for (const name of READER) {
    const value = process.env[name];
    process.env[name] = "";
    try {
      assert.deepEqual(await compareFeeDebts(fetchFeeDebtSnapshot), { ok: false, code: "FEE_DEBT_SOURCE_REFUSED" }, name);
    } finally {
      process.env[name] = value;
    }
  }
  assert.deepEqual(await sync(), { compared_at: earlier, last_error: "FEE_DEBT_SOURCE_REFUSED" });
});

test("no token, another service and a token for another read are refused", async () => {
  const token = async (name, scope) => {
    const res = await fetch(process.env.SERVICE_TOKEN_URL, {
      method: "POST",
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: `svc-${name}-service`, client_secret: readFileSync(secretFile(name), "utf8").trim(), scope }),
    });
    const value = (await res.json()).access_token;
    assert.ok(value, `${name} has a token for ${scope}`);
    return value;
  };
  const read = async (authorization) => {
    const res = await fetch(`${process.env.COMPETITION_INTERNAL_URL}/internal/fee-debts/snapshot`, { headers: authorization ? { authorization } : {} });
    const body = await res.json();
    return { status: res.status, debts: body.debts };
  };
  assert.equal((await read(`Bearer ${await token("identity", "hamsu-fee-debt-read")}`)).status, 200);
  for (const authorization of [
    undefined,
    `Bearer ${await token("identity", "openid")}`,
    `Bearer ${await token("opportunity", "hamsu-participation-read")}`,
  ]) {
    assert.deepEqual(await read(authorization), { status: 401, debts: undefined });
  }
});
