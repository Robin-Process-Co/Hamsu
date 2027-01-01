// Run by service-identity.integration.sh. Who may act in the connected journey (D-362), the part that the journey
// test of the marketplace cannot reach: the compiled routes of identity-service with its own database, the compiled
// gates of the three market services, and tokens of a real Keycloak.
//
// REAL: the list of test accounts and the test verification through the Super Admin's routes, the sessions, the
// participation context, the test standing of a party, every gate and every service token.
// SIMULATED: the Admin realm that signs the operator's token, the accounts themselves (registration has its own
// tests), and the time of the last comparison of fee debts. Synthetic people; nothing leaves the job.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const path = require("node:path");
const { after, before, test } = require("node:test");

const root = path.join(__dirname, "../..");
const service = (name) => path.join(root, `services/${name}-service`);
const from = createRequire(path.join(service("identity"), "package.json"));
const { adminRealm } = require(path.join(root, "packages/shared/test/admin-tokens.cjs"));

const compose = readFileSync(path.join(root, "docker-compose.dev.yml"), "utf8").replaceAll("\r", "");
/** The literal of one setting of one service, with the address of the test server in place of the container's. */
function setting(name, key) {
  const block = new RegExp(`^  ${name}:\\n((?: {4}.*\\n|\\n)+)`, "m").exec(compose)?.[1];
  assert.ok(block, `${name} is in the Compose file`);
  const values = [...block.matchAll(new RegExp(`^ {6}${key}: (.+)$`, "gm"))].map((m) => m[1].replace(/^"(.*)"$/, "$1"));
  assert.equal(values.length, 1, `${name} has ${key} once`);
  return values[0].replace("http://keycloak:8080", process.env.SID_BASE);
}
for (const key of ["PARTICIPATION_OIDC_ISSUER", "PARTICIPATION_JWKS_URL", "PARTICIPATION_AUDIENCE", "PARTICIPATION_CLIENTS"]) {
  process.env[key] = setting("identity-service", key);
}
const CLIENT = "hamsu-admin-kyc-command";
const AUDIENCE = "hamsu-identity-kyc-command";
const realm = adminRealm({ audience: AUDIENCE, clientId: CLIENT });
Object.assign(process.env, realm.environment, {
  KYC_COMMAND_CLIENT_ID: CLIENT, KYC_COMMAND_AUDIENCE: AUDIENCE, DATABASE_URL: process.env.IDENTITY_TEST_URL,
  HAMSU_APP_ENV: "stage", SYNTHETIC_PARTICIPATION_ENABLED: "true", REGISTRATION_TEST_MAILBOXES: "tester@example.test",
});

const identity = (file) => require(path.join(service("identity"), "dist", file));
const { getPool, query } = identity("db.js");
const { acceptTestTexts, publishTestTexts } = identity("legal/legal-text.test-helper.js");
const { SessionService } = identity("session.service.js");
const { SESSION_COOKIE } = identity("oidc/cookies.js");
const opportunity = require(path.join(service("opportunity"), "dist/infra/identity.js"));
const competition = {
  ...require(path.join(service("competition"), "dist/infra/identity.js")),
  ...require(path.join(service("competition"), "dist/infra/party-test-standing-port.js")),
};
const contract = {
  ...require(path.join(service("contract"), "dist/infra/identity.js")),
  ...require(path.join(service("contract"), "dist/infra/party-test-standing-port.js")),
};

/** Each service asks with its own identity. The settings are read at each call, so the calls follow one another. */
function as(name) {
  const secret = path.join(process.env.SID_WORK, `${name}.secret`);
  if (name === "contract") {
    for (const key of ["SERVICE_TOKEN_URL", "SERVICE_CLIENT_ID"]) process.env[key] = setting("contract-service", key);
    process.env.SERVICE_CLIENT_SECRET_FILE = secret;
  } else {
    for (const key of ["CONFIG_READ_TOKEN_URL", "CONFIG_READ_CLIENT_ID"]) process.env[key] = setting(`${name}-service`, key);
    process.env.CONFIG_READ_CLIENT_SECRET_FILE = secret;
  }
}
const code = (work) => work.then(() => "ok", (err) => err.code ?? String(err));

const sessions = new SessionService();
let app;
let base;
before(async () => {
  const { Module, ValidationPipe } = from("@nestjs/common");
  const { NestFactory } = from("@nestjs/core");
  const { AuthController } = identity("auth.controller.js");
  const { AuthService } = identity("auth.service.js");
  const { RecoveryService } = identity("recovery.service.js");
  const { VerificationStatusService } = identity("verification-status.service.js");
  const { ParticipationContextController } = identity("participation/participation-context.controller.js");
  const { ParticipationContextService } = identity("participation/participation-context.service.js");
  const { PartyRecipientsService } = identity("participation/party-recipients.js");
  const { PartyStandingService } = identity("participation/party-standing.js");
  const { PartyDisclosureService } = identity("participation/party-disclosure.js");
  const { SyntheticAccountController } = identity("participation/synthetic-account.controller.js");
  const unused = (provide) => ({ provide, useValue: {} });
  class Routes {}
  Module({
    controllers: [AuthController, ParticipationContextController, SyntheticAccountController],
    providers: [{ provide: SessionService, useValue: sessions }, VerificationStatusService, ParticipationContextService,
      ...[AuthService, RecoveryService, PartyRecipientsService, PartyStandingService, PartyDisclosureService].map(unused)],
  })(Routes);
  app = await NestFactory.create(Routes, { logger: ["error", "warn"] });
  // As in main.ts.
  app.useGlobalPipes(new ValidationPipe({
    whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true },
  }));
  await app.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  process.env.IDENTITY_BASE_URL = base;
  process.env.IDENTITY_INTERNAL_URL = base;
  await publishTestTexts();
});
after(async () => {
  await app?.close();
  await getPool().end();
});

/** An account as registration on Stage leaves it, with a live session. */
async function person() {
  const id = randomUUID();
  await query(
    `INSERT INTO user_account (user_account_id, account_category, email, registration_lifecycle, status, is_foreign, created_at, updated_at)
     VALUES ($1,'non_iranian_individual',$2,'active_restricted','active',TRUE,NOW(),NOW())`, [id, `tester+${id}@example.test`]);
  await acceptTestTexts(id);
  const { sessionId } = await sessions.createSession(id, null);
  return { id, sessionId, headers: { cookie: `${SESSION_COOKIE}=${sessionId}` } };
}
/** The Super Admin's commands, each with a new operator token. */
async function admin(route, body) {
  const res = await fetch(`${base}/internal/identity/test-accounts${route}`, {
    method: "POST", body: JSON.stringify(body),
    headers: { ...realm.headers("kyc:decide", { realm_access: { roles: ["super_admin"] } }), "x-admin-super-admin": "true", "content-type": "application/json" },
  });
  const answer = await res.json();
  assert.equal(res.status, 200, JSON.stringify(answer));
  return answer;
}
const list = async (who) => (await admin("", { userAccountId: who.id, days: 3, reason: "Synthetic" })).id;

/** What each service decides about this person now: to organize, to take part, to leave, and who acts in finance. */
async function gates({ id, headers }) {
  as("opportunity");
  const organize = await code(opportunity.requireOrganizer(headers));
  as("competition");
  const participate = await code(competition.requireParticipant(headers));
  const leave = await code(competition.requireLeaving(headers));
  as("contract");
  const account = await contract.identityPort().resolveSession(headers);
  assert.equal(account.userAccountId, id, "the session names the same account everywhere");
  return { organize, participate, leave, acting: await contract.identityPort().acting(id) };
}
/** The commands that name a party and not a session. */
async function partyGates(partyId) {
  as("competition");
  const market = await code(competition.requireTestParty(partyId));
  as("contract");
  return [market, await code(contract.requireTestParty(partyId))];
}
const ALL = (answer) => ({ organize: answer, participate: answer, leave: answer });
const NOT_LISTED = "SYNTHETIC_ACCOUNT_REQUIRED";

test("the journey is open for listed and verified test accounts only, in all three services", async () => {
  const [member, unverified, real] = [await person(), await person(), await person()];

  // Nobody is listed: no gate opens, and nobody has a party.
  assert.deepEqual((await gates(member)).acting, { partyId: null, syntheticTest: false });

  // A person with an approved case of their own, who is not on the list.
  const realParty = randomUUID();
  await query("INSERT INTO trading_party (trading_party_id, party_type) VALUES ($1,'natural_person')", [realParty]);
  await query("UPDATE user_account SET trading_party_id = $2 WHERE user_account_id = $1", [real.id, realParty]);
  await query(
    `INSERT INTO verification_case (verification_case_id, party_type, party_id, user_account_id, case_kind, status, created_at, updated_at)
     VALUES ($1,'natural_person',$2,$2,'non_iranian_identity','approved',NOW(),NOW())`, [randomUUID(), real.id]);

  const entry = await list(member);
  await list(unverified);
  await admin(`/${entry}/verify`, { reason: "Synthetic" });

  // The fee debts were never compared: the party is known, and nothing new may begin.
  const waiting = await gates(member);
  assert.deepEqual([waiting.organize, waiting.participate, waiting.leave], ["ORGANIZER_NOT_ALLOWED", "PARTICIPATION_NOT_ALLOWED", "ok"]);
  await query("UPDATE fee_debt_sync SET compared_at = NOW()");

  const open = await gates(member);
  const party = open.acting.partyId;
  assert.match(party ?? "", /^[0-9a-f-]{36}$/);
  assert.deepEqual(open, { ...ALL("ok"), acting: { partyId: party, syntheticTest: true } });
  as("opportunity");
  assert.equal((await opportunity.requireOrganizer(member.headers)).partyId, party, "one party for every service");
  as("competition");
  assert.equal((await competition.requireParticipant(member.headers)).partyId, party);
  assert.deepEqual(await partyGates(party), ["ok", "ok"]);

  // Listed, and not verified as a test: refused before an offer, without a party.
  assert.deepEqual(await gates(unverified), { ...ALL("TRADING_PARTY_NOT_ESTABLISHED"), acting: { partyId: null, syntheticTest: true } });
  // Really verified, and not listed: this server is for test accounts only.
  assert.deepEqual(await gates(real), { ...ALL(NOT_LISTED), acting: { partyId: realParty, syntheticTest: false } });
  for (const other of [realParty, randomUUID()]) assert.deepEqual(await partyGates(other), [NOT_LISTED, NOT_LISTED]);

  // The switch off: closed at once for everybody, although the entry stands.
  process.env.SYNTHETIC_PARTICIPATION_ENABLED = "false";
  try {
    assert.deepEqual(await gates(member), { ...ALL(NOT_LISTED), acting: { partyId: party, syntheticTest: false } });
    assert.deepEqual(await partyGates(party), [NOT_LISTED, NOT_LISTED]);
  } finally {
    process.env.SYNTHETIC_PARTICIPATION_ENABLED = "true";
  }
  assert.equal((await gates(member)).participate, "ok");

  // The end of the entry closes the next command.
  await admin(`/${entry}/end`, { reason: "Done" });
  assert.deepEqual(await gates(member), { ...ALL(NOT_LISTED), acting: { partyId: party, syntheticTest: false } });
  assert.deepEqual(await partyGates(party), [NOT_LISTED, NOT_LISTED]);
});

test("without a live session, or without an answer of identity, no gate opens", async () => {
  const member = await person();
  await admin(`/${await list(member)}/verify`, { reason: "Synthetic" });
  await query("UPDATE fee_debt_sync SET compared_at = NOW()");
  assert.equal((await gates(member)).participate, "ok");

  const url = `${base}/internal/identity/participation-context/${member.id}`;
  assert.equal((await fetch(url)).status, 401, "no service token");
  assert.equal((await fetch(url, { headers: { authorization: `Bearer ${realm.service()}` } })).status, 401, "a token of another issuer");

  process.env.IDENTITY_INTERNAL_URL = "http://127.0.0.1:9";
  try {
    as("opportunity");
    assert.equal(await code(opportunity.requireOrganizer(member.headers)), "PARTICIPATION_CONTEXT_UNAVAILABLE");
    as("competition");
    assert.equal(await code(competition.requireParticipant(member.headers)), "PARTICIPATION_CONTEXT_UNAVAILABLE");
    as("contract");
    assert.equal(await code(contract.identityPort().acting(member.id)), "IDENTITY_UNAVAILABLE");
    assert.equal(await code(contract.requireTestParty(randomUUID())), "SYNTHETIC_STANDING_UNAVAILABLE");
  } finally {
    process.env.IDENTITY_INTERNAL_URL = base;
  }

  await sessions.revokeOne(member.sessionId, "synthetic");
  for (const headers of [member.headers, {}]) {
    as("opportunity");
    await assert.rejects(opportunity.requireOrganizer(headers), { code: "UNAUTHORIZED" });
    as("competition");
    await assert.rejects(competition.requireParticipant(headers), { code: "UNAUTHORIZED" });
    as("contract");
    await assert.rejects(contract.identityPort().resolveSession(headers), { code: "UNAUTHORIZED" });
  }
});
