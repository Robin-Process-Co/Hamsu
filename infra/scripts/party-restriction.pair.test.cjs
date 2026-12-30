// Run by service-identity.integration.sh. Both real sides of the party restrictions (D-229, D-239): the
// compiled route and sender of identity-service and the compiled reader and copy of competition-service,
// each with its own database, and tokens of a real Keycloak. The settings are the ones in
// docker-compose.dev.yml. The event is handed over without a broker; each side has its own broker test.
// Synthetic parties; no document or person is involved.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const path = require("node:path");
const { after, before, test } = require("node:test");

const root = path.join(__dirname, "../..");
const competition = path.join(root, "services/competition-service");
const identity = path.join(root, "services/identity-service");
const from = createRequire(path.join(identity, "package.json"));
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
for (const name of ["PARTICIPATION_OIDC_ISSUER", "PARTICIPATION_JWKS_URL", "PARTY_RESTRICTION_AUDIENCE", "PARTY_RESTRICTION_CLIENTS"]) {
  process.env[name] = setting("identity-service", name);
}
for (const name of ["CONFIG_READ_TOKEN_URL", "CONFIG_READ_CLIENT_ID"]) process.env[name] = setting("competition-service", name);
process.env.CONFIG_READ_CLIENT_SECRET_FILE = secretFile("competition");

const identityDb = require(path.join(identity, "dist/db.js"));
const { recordRestriction } = require(path.join(identity, "dist/participation/party-restriction.js"));
const { publishRestrictions } = require(path.join(identity, "dist/participation/party-restriction.worker.js"));
const { ParticipationContextController } = require(path.join(identity, "dist/participation/participation-context.controller.js"));
const { ParticipationContextService } = require(path.join(identity, "dist/participation/participation-context.service.js"));
const { PartyRecipientsService } = require(path.join(identity, "dist/participation/party-recipients.js"));
const { PartyStandingService } = require(path.join(identity, "dist/participation/party-standing.js"));
const { PartyDisclosureService } = require(path.join(identity, "dist/participation/party-disclosure.js"));
const competitionDb = require(path.join(competition, "dist/infra/db.js"));
const copy = require(path.join(competition, "dist/competition/party-restriction.js"));
const { fetchPartyRestrictionSnapshot } = require(path.join(competition, "dist/infra/party-restriction-source.js"));

const SNAPSHOT = "/internal/identity/party-restrictions/snapshot";
let app;
before(async () => {
  // Each module opens its pool once, with the address that is set at that moment.
  process.env.DATABASE_URL = process.env.IDENTITY_TEST_URL;
  identityDb.getPool();
  process.env.DATABASE_URL = process.env.COMPETITION_TEST_URL;
  competitionDb.getPool();
  const { Module } = from("@nestjs/common");
  const { NestFactory } = from("@nestjs/core");
  class Routes {}
  Module({
    controllers: [ParticipationContextController],
    providers: [ParticipationContextService, PartyStandingService, { provide: PartyRecipientsService, useValue: {} }, { provide: PartyDisclosureService, useValue: {} }],
  })(Routes);
  app = await NestFactory.create(Routes, { logger: ["error", "warn"] });
  await app.listen(0, "127.0.0.1");
  process.env.IDENTITY_INTERNAL_URL = `http://127.0.0.1:${app.getHttpServer().address().port}`;
});
after(async () => {
  await app?.close();
  await competitionDb.closePool();
  await identityDb.getPool().end();
});

const party = async () =>
  (await identityDb.query("INSERT INTO trading_party (party_type) VALUES ('legal_entity') RETURNING trading_party_id AS id")).rows[0].id;
const record = (id, cause, holds) => identityDb.withTransaction((client) => recordRestriction(client, id, cause, holds));
const compare = () => copy.comparePartyRestrictions(fetchPartyRestrictionSnapshot);
/** Sends what waits, as the worker does, into the reader's own handling of an event. */
const deliver = () => publishRestrictions({
  publish: async (envelope) => {
    assert.equal(envelope.event_type, copy.PARTY_RESTRICTION_CHANGED);
    await copy.recordPartyRestrictions([copy.readPartyRestriction(JSON.parse(JSON.stringify(envelope)).payload)]);
  },
});

test("both switches are off in Compose", () => {
  assert.equal(setting("identity-service", "PARTY_RESTRICTION_EVENTS_ENABLED"), "false");
  assert.equal(setting("competition-service", "PARTY_RESTRICTION_SYNC_ENABLED"), "false");
});

test("with the settings of Compose, the copy holds what identity recorded, by snapshot and by event", async () => {
  const [clear, held] = [await party(), await party()];
  assert.deepEqual(await copy.partyRestrictionState(clear), { state: "unknown" }, "nothing was compared yet");
  assert.deepEqual(await compare(), { ok: true, changed: 0 }, "an empty list is a complete one");
  assert.deepEqual(await copy.partyRestrictionState(held), { state: "known", restricted: false, causes: [], revision: null });

  // By snapshot.
  const expired = await record(held, "passport_expired", true);
  assert.deepEqual(await compare(), { ok: true, changed: 1 });
  assert.deepEqual(await copy.partyRestrictionState(held), { state: "known", restricted: true, causes: expired.causes, revision: 1 });

  // By event. The first one repeats what the snapshot said and changes nothing.
  const both = await record(held, "verification_revoked", true);
  assert.equal(await deliver(), 2);
  assert.deepEqual((await copy.partyRestrictionState(held)).causes, both.causes);

  // Cleared; the next snapshot agrees with the event.
  await record(held, "passport_expired", false);
  await record(held, "verification_revoked", false);
  assert.equal(await deliver(), 2);
  assert.deepEqual(await copy.partyRestrictionState(held), { state: "known", restricted: false, causes: [], revision: 4 });
  assert.deepEqual(await compare(), { ok: true, changed: 0 });
  assert.equal((await copy.partyRestrictionState(clear)).revision, null, "never restricted, never listed");
});

test("the route pages to the end for the reader", async () => {
  for (let i = 0; i < 3; i += 1) await record(await party(), "verification_revoked", true);
  const { serviceToken } = require(path.join(competition, "dist/infra/service-token.js"));
  const read = async (query = "", authorization = undefined) => {
    const res = await fetch(`${process.env.IDENTITY_INTERNAL_URL}${SNAPSHOT}${query}`, { headers: authorization ? { authorization } : {} });
    return { status: res.status, body: await res.json() };
  };
  const bearer = `Bearer ${await serviceToken("hamsu-party-restriction-read")}`;
  const { status, body } = await read("", bearer);
  assert.deepEqual([status, Object.keys(body).sort(), body.next_cursor, body.parties.length], [200, ["next_cursor", "parties", "snapshot_at"], null, 4]);
  // From the middle: the parties after that one, for the same moment.
  const cursor = Buffer.from(`${body.snapshot_at}|${body.parties[1].party_id}`, "utf8").toString("base64url");
  const rest = await read(`?cursor=${cursor}`, bearer);
  assert.deepEqual([rest.status, rest.body.snapshot_at, rest.body.parties], [200, body.snapshot_at, body.parties.slice(2)]);
  assert.equal((await read("?cursor=x", bearer)).status, 400);
  for (const authorization of [undefined, "Bearer x", `Bearer ${await serviceToken("hamsu-participation-read")}`]) {
    const refused = await read("", authorization);
    assert.deepEqual([refused.status, refused.body.parties], [401, undefined]);
  }
});

test("when identity cannot check its passports or does not answer, the copy keeps its age", async () => {
  const sync = async () => (await competitionDb.query("SELECT compared_at::text AS at, last_error AS error FROM party_restriction_sync"))[0];
  const earlier = (await sync()).at;
  assert.ok(earlier);
  await identityDb.query("ALTER TABLE trading_party_identifier RENAME TO trading_party_identifier_away");
  try {
    assert.deepEqual(await compare(), { ok: false, code: "PARTY_RESTRICTION_SOURCE_REFUSED" });
  } finally {
    await identityDb.query("ALTER TABLE trading_party_identifier_away RENAME TO trading_party_identifier");
  }
  assert.deepEqual(await sync(), { at: earlier, error: "PARTY_RESTRICTION_SOURCE_REFUSED" });
  assert.equal((await compare()).ok, true);
});
