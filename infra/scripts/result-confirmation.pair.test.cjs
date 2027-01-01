// Run by service-identity.integration.sh. Both real sides of the confirmation of a result by code and of the
// question that follows it, whether a party is in order now (D-291):
// the compiled adapters of competition-service, the compiled routes of identity-service with its database,
// and tokens of a real Keycloak. The settings are the ones in docker-compose.dev.yml, except the two
// switches, which are closed there. Only the SMS sender is replaced. Synthetic people; nothing leaves the job.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const http = require("node:http");
const path = require("node:path");
const { after, before, beforeEach, test } = require("node:test");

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
for (const name of ["PARTICIPATION_OIDC_ISSUER", "PARTICIPATION_JWKS_URL", "RESULT_CONFIRMATION_AUDIENCE", "RESULT_CONFIRMATION_CLIENTS",
  "PARTY_STANDING_AUDIENCE", "PARTY_STANDING_CLIENTS"]) {
  process.env[name] = setting("identity-service", name);
}
for (const name of ["CONFIG_READ_TOKEN_URL", "CONFIG_READ_CLIENT_ID"]) process.env[name] = setting("competition-service", name);
process.env.CONFIG_READ_CLIENT_SECRET_FILE = secretFile("competition");
process.env.DATABASE_URL = process.env.IDENTITY_TEST_URL;
// Real parties with a number of their own; on Stage only listed test accounts confirm (D-362).
process.env.HAMSU_APP_ENV = "development";

const { httpResultConfirmationPort: port } = require(path.join(competition, "dist/infra/result-confirmation-port.js"));
const { httpPartyStandingPort } = require(path.join(competition, "dist/infra/party-standing-port.js"));
const { forgetServiceToken, serviceToken } = require(path.join(competition, "dist/infra/service-token.js"));
const { query, withTransaction, getPool } = require(path.join(identity, "dist/db.js"));
const { createParty } = require(path.join(identity, "dist/participation/trading-party.js"));
const { ParticipationContextService } = require(path.join(identity, "dist/participation/participation-context.service.js"));
const { ParticipationContextController } = require(path.join(identity, "dist/participation/participation-context.controller.js"));
const { PartyRecipientsService } = require(path.join(identity, "dist/participation/party-recipients.js"));
const { PartyStandingService } = require(path.join(identity, "dist/participation/party-standing.js"));
const { PartyDisclosureService } = require(path.join(identity, "dist/participation/party-disclosure.js"));
const { decideResolution, proposeResolution } = require(path.join(identity, "dist/participation/identity-resolution.js"));
const { OtpChallengeService } = require(path.join(identity, "dist/otp/otp-challenge.service.js"));
const { UnexpectedErrorFilter } = require(path.join(identity, "dist/unexpected-error.filter.js"));
const { ResultConfirmationController } = require(path.join(identity, "dist/result-confirmation/result-confirmation.controller.js"));
const { ResultConfirmationService, setConfirmationCodeSender } = require(path.join(identity, "dist/result-confirmation/result-confirmation.service.js"));

let app;
let direct;
let between;
let losing = false;
let outcome = "accepted";
const sent = [];

before(async () => {
  const { Module, ValidationPipe } = from("@nestjs/common");
  const { NestFactory } = from("@nestjs/core");
  class Routes {}
  Module({
    controllers: [ResultConfirmationController, ParticipationContextController],
    providers: [ResultConfirmationService, OtpChallengeService, ParticipationContextService, PartyStandingService, { provide: PartyRecipientsService, useValue: {} }, { provide: PartyDisclosureService, useValue: {} }],
  })(Routes);
  app = await NestFactory.create(Routes, { logger: ["error", "warn"] });
  // As in main.ts.
  app.useGlobalFilters(new UnexpectedErrorFilter(app.getHttpAdapter()));
  app.useGlobalPipes(new ValidationPipe({
    whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true },
  }));
  await app.listen(0, "127.0.0.1");
  direct = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  // Passes every request on. When `losing`, identity has done its work and its answer never arrives.
  between = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const answer = await fetch(direct + req.url, {
      method: req.method, body: chunks.length > 0 ? Buffer.concat(chunks) : undefined,
      headers: { "content-type": "application/json", authorization: req.headers.authorization ?? "" },
    });
    const body = await answer.text();
    if (losing) return req.socket.destroy();
    res.writeHead(answer.status, { "content-type": "application/json" }).end(body);
  });
  await new Promise((done) => between.listen(0, "127.0.0.1", done));
  process.env.IDENTITY_INTERNAL_URL = `http://127.0.0.1:${between.address().port}`;
  setConfirmationCodeSender(async (message) => { sent.push(message); return outcome; });
});
after(async () => {
  setConfirmationCodeSender(null);
  between?.close();
  await app?.close();
  await getPool().end();
});
beforeEach(() => {
  process.env.RESULT_CONFIRMATION_ENABLED = "true";
  losing = false;
  outcome = "accepted";
});

let seq = 0;
/** An account with an own mobile. */
async function account(category) {
  const accountId = randomUUID();
  seq += 1;
  await query(
    `INSERT INTO user_account (user_account_id, account_category, email, email_verified_at, password_set_at, password_hash,
       registration_lifecycle, status, is_foreign, created_at, updated_at)
     VALUES ($1,$2,$3,NOW(),NOW(),'x','active_restricted','active',FALSE,NOW(),NOW())`, [accountId, category, `pair${seq}@example.test`]);
  await query(
    `INSERT INTO mobile_contact (mobile_contact_id, user_account_id, e164_number, country_code, is_primary, recorded_at, access_verified_at)
     VALUES ($1,$2,$3,'IR',TRUE,NOW(),NOW())`, [randomUUID(), accountId, `+9891200005${String(seq).padStart(2, "0")}`]);
  return accountId;
}
/** A verified person with an own mobile, acting for the own party. */
async function person() {
  const accountId = await account("iranian_individual");
  const caseId = randomUUID();
  await query(
    `INSERT INTO verification_case (verification_case_id, party_type, party_id, user_account_id, case_kind, status, created_at, updated_at)
     VALUES ($1,'natural_person',$2,$2,'iranian_individual_kyc','approved',NOW(),NOW())`, [caseId, accountId]);
  const partyId = await withTransaction((c) => createParty(c, "natural_person", caseId, [
    { scheme: "ir_person_national_id", issuingCountry: "IR", value: `90000000${String(seq).padStart(2, "0")}` }]));
  await query(`UPDATE user_account SET trading_party_id = $2 WHERE user_account_id = $1`, [accountId, partyId]);
  return { accountId, partyId, caseId };
}
/** From now on this account, and no other, acts for the company. */
async function represent(accountId, organizationId) {
  await query(`UPDATE representative_authority SET is_active_v1 = FALSE, status = 'superseded' WHERE organization_id = $1 AND is_active_v1`, [organizationId]);
  await query(
    `INSERT INTO organization_membership (membership_id, organization_id, user_account_id, status, created_at, updated_at)
     VALUES ($1,$2,$3,'active',NOW(),NOW())`, [randomUUID(), organizationId, accountId]);
  await query(
    `INSERT INTO representative_authority (representative_authority_id, organization_id, user_account_id, status, is_active_v1,
       signing_authority_status, created_at, updated_at) VALUES ($1,$2,$3,'active',TRUE,'established',NOW(),NOW())`, [randomUUID(), organizationId, accountId]);
}
/** A verified company with its representative. */
async function company() {
  const accountId = await account("legal_entity_operator");
  const organizationId = randomUUID();
  await query(
    `INSERT INTO organization (organization_id, legal_name, country_of_incorporation, company_registration_info, created_at, updated_at)
     VALUES ($1,'Synthetic Co','IR','synthetic',NOW(),NOW())`, [organizationId]);
  const cases = [randomUUID(), randomUUID()];
  for (const [i, kind] of ["company_kyb", "ceo_kyc"].entries()) {
    await query(
      `INSERT INTO verification_case (verification_case_id, party_type, party_id, user_account_id, case_kind, status, created_at, updated_at)
       VALUES ($1,'legal_entity',$2,$3,$4,'approved',NOW(),NOW())`, [cases[i], organizationId, accountId, kind]);
  }
  const partyId = await withTransaction((c) => createParty(c, "legal_entity", cases[0], [
    { scheme: "ir_company_national_id", issuingCountry: "IR", value: `101010101${String(seq).padStart(2, "0")}` }]));
  await query(`UPDATE organization SET trading_party_id = $2 WHERE organization_id = $1`, [organizationId, partyId]);
  await represent(accountId, organizationId);
  return { accountId, partyId, organizationId };
}
const standing = (partyId) => httpPartyStandingPort.standing(partyId);
const confirmation = async (role = "winner") => ({ confirmationId: randomUUID(), role, ...(await person()) });
const ref = ({ confirmationId, role, partyId }) => ({ confirmationId, role, partyId });
/** Moves the codes of a confirmation back, so that the next one is not too early. */
const pass = (c) => query(`UPDATE auth_challenge SET created_at = created_at - INTERVAL '2 minutes' WHERE subject_id = $1`, [c.confirmationId]);
async function refusal(work) {
  try {
    await work;
  } catch (err) {
    if (!err.code || !err.getStatus) throw err;
    return { code: err.code, status: err.getStatus(), details: err.details };
  }
  return { code: "ok" };
}
const code = async (work) => (await refusal(work)).code;
const other = (right) => (right === "123456" ? "654321" : "123456");
async function ask(c) {
  const answer = await port.issue(c);
  assert.equal(answer.kind, "code");
  return { requestId: answer.requestId, code: sent.at(-1).code, answer };
}

test("both switches are closed in Compose", () => {
  assert.equal(setting("competition-service", "RESULT_CONFIRMATION_ENABLED"), "false");
  assert.equal(setting("identity-service", "RESULT_CONFIRMATION_SMS_ENABLED"), "false");
});

test("a code is sent, checked once, and the same result comes back for every repetition", async () => {
  for (const role of ["organizer", "winner"]) {
    const c = await confirmation(role);
    const asked = await ask(c);
    assert.equal(asked.answer.sendOutcome, "accepted");
    assert.equal(asked.answer.attemptsLeft, 5);
    assert.ok(asked.answer.expiresAt && asked.answer.resendAvailableAt);
    assert.equal(await port.close(ref({ ...c, confirmationId: randomUUID() })), null, "nothing is known of another confirmation");
    const first = await port.check({ ...c, ...asked });
    assert.ok(first.evidenceId);
    assert.equal(first.accountId, c.accountId);
    assert.ok(Math.abs(Date.parse(first.verifiedAt) - Date.now()) < 60_000);
    assert.deepEqual(await port.check({ ...c, ...asked }), first);
    assert.deepEqual(await port.close(ref(c)), first, "close names the account that confirmed");
    const sentBefore = sent.length;
    assert.deepEqual(await port.issue(c), { kind: "verified", verified: first });
    assert.equal(sent.length, sentBefore, "no message for a finished confirmation");
  }
});

test("an uncertain message is not reported as refused, and a refused one is", async () => {
  const c = await confirmation();
  outcome = "unknown";
  assert.equal((await port.issue(c)).sendOutcome, "unknown");
  await pass(c);
  outcome = "refused";
  assert.deepEqual([(await refusal(port.issue(c))).code, (await refusal(port.issue(await confirmation()))).status], ["CONFIRMATION_SMS_NOT_SENT", 503]);
});

test("every refusal arrives under its own code", async () => {
  const c = await confirmation();
  const asked = await ask(c);
  const early = await refusal(port.issue(c));
  assert.deepEqual([early.code, early.status], ["CONFIRMATION_RESEND_TOO_EARLY", 429]);
  assert.ok(early.details.resend_available_at);
  assert.equal(await code(port.check({ ...c, requestId: randomUUID(), code: asked.code })), "CONFIRMATION_CODE_INVALID");
  assert.equal(await code(port.issue({ ...c, role: "organizer" })), "CONFIRMATION_MISMATCH");
  // No person waits for `close`. Every refusal is unreadable there, so the window is never ended by one.
  assert.equal(await code(port.close(ref({ ...c, role: "organizer" }))), "CONFIRMATION_NOT_AVAILABLE");
  const stranger = await person();
  assert.deepEqual(await refusal(port.issue({ ...c, accountId: stranger.accountId })),
    { code: "CONFIRMER_NOT_VERIFIED", status: 403, details: { reason: "NOT_ACTING_FOR_PARTY" } });

  await query(`UPDATE mobile_contact SET e164_number = '+989120000999' WHERE user_account_id = $1`, [c.accountId]);
  assert.equal(await code(port.check({ ...c, ...asked })), "CONFIRMER_CHANGED");

  const wrong = await confirmation();
  const open = await ask(wrong);
  const answers = [];
  for (let i = 0; i < 5; i += 1) answers.push(await refusal(port.check({ ...wrong, requestId: open.requestId, code: other(open.code) })));
  assert.deepEqual(answers.map((a) => a.code), [...Array(4).fill("CONFIRMATION_CODE_INVALID"), "CONFIRMATION_ATTEMPTS_EXCEEDED"]);
  assert.ok(answers[4].details.retry_at);
  // That code is closed, so the right one is no longer valid either; the pause is told when a new one is asked for.
  assert.equal(await code(port.check({ ...wrong, ...open })), "CONFIRMATION_CODE_INVALID");
  await pass(wrong);
  assert.equal(await code(port.issue(wrong)), "CONFIRMATION_ATTEMPTS_EXCEEDED");
});

test("a lost answer is never a failure: the result is found by asking again", async () => {
  const c = await confirmation();
  const sentBefore = sent.length;
  losing = true;
  assert.equal(await code(port.issue(c)), "CONFIRMATION_SMS_OUTCOME_UNKNOWN");
  assert.equal(sent.length, sentBefore + 1, "the message had left");
  losing = false;
  await pass(c);
  const asked = await ask(c);
  losing = true;
  assert.equal(await code(port.check({ ...c, ...asked })), "CONFIRMATION_NOT_AVAILABLE");
  assert.equal(await code(port.close(ref(c))), "CONFIRMATION_NOT_AVAILABLE");
  losing = false;
  const closed = await port.close(ref(c));
  assert.equal(closed.accountId, c.accountId);
  assert.deepEqual(await port.check({ ...c, ...asked }), closed);
});

test("at the end of the window a code that was sent confirms nothing any more", async () => {
  const c = await confirmation();
  const asked = await ask(c);
  assert.equal(await port.close(ref(c)), null);
  assert.equal(await code(port.check({ ...c, ...asked })), "CONFIRMATION_CODE_INVALID");
  assert.equal(await port.close(ref(c)), null, "closing again changes nothing");
});

test("a wrong setting is told as a fault of the service, never of the person", async () => {
  const c = await confirmation();
  const sentBefore = sent.length;
  const closed = async (name, value) => {
    const kept = process.env[name];
    process.env[name] = value;
    forgetServiceToken("hamsu-result-confirmation");
    try {
      for (const work of [() => port.issue(c), () => port.close(ref(c))]) assert.equal(await code(work()), "CONFIRMATION_NOT_AVAILABLE", name);
    } finally {
      process.env[name] = kept;
      forgetServiceToken("hamsu-result-confirmation");
    }
  };
  await closed("RESULT_CONFIRMATION_ENABLED", "TRUE");
  await closed("RESULT_CONFIRMATION_CLIENTS", "svc-contract-service");
  await closed("RESULT_CONFIRMATION_AUDIENCE", "hamsu-participation-read");
  await closed("RESULT_CONFIRMATION_CLIENTS", "");
  assert.equal(sent.length, sentBefore);
  assert.equal((await ask(c)).answer.kind, "code", "and with the right settings it works");
});

test("a confirmation stands when the representative of the company is replaced after it", async () => {
  const c = await company();
  const confirming = { confirmationId: randomUUID(), role: "organizer", accountId: c.accountId, partyId: c.partyId };
  const first = await port.check({ ...confirming, ...(await ask(confirming)) });
  await represent(await account("legal_entity_operator"), c.organizationId);
  assert.equal((await refusal(port.issue({ ...confirming, confirmationId: randomUUID() }))).details.reason, "REPRESENTATIVE_NOT_AUTHORIZED", "that account confirms nothing new");
  assert.deepEqual(await port.close(ref(confirming)), first);
  assert.deepEqual(await standing(c.partyId), { standing: "clear" }, "and the party is asked, not the account");
});

test("a party that is not in order is held, with the reason of identity", async () => {
  const [one, joined] = [await person(), await person()];
  assert.deepEqual(await standing(one.partyId), { standing: "clear" });
  await query(`UPDATE verification_case SET status = 'under_review' WHERE verification_case_id = $1`, [one.caseId]);
  assert.deepEqual(await standing(one.partyId), { standing: "held", reasons: ["IDENTITY_NOT_VERIFIED"] });
  await query(`UPDATE verification_case SET status = 'approved' WHERE verification_case_id = $1`, [one.caseId]);
  assert.deepEqual(await standing(one.partyId), { standing: "clear" }, "nothing is kept from the answer before");

  const proposalId = await withTransaction((c) => proposeResolution(c, {
    idempotencyKey: randomUUID(), signal: "unrelated_documents", subjects: [joined.partyId], evidenceCaseId: one.caseId, reason: "Reviewed", proposedBy: "maker",
    outcome: { kind: "party_join", recordedId: joined.partyId, canonicalPartyId: one.partyId },
  }));
  await withTransaction((c) => decideResolution(c, { proposalId, approved: true, reason: "Reviewed", decidedBy: "checker" }));
  assert.deepEqual(await standing(joined.partyId), { standing: "held", reasons: ["TRADING_PARTY_SUPERSEDED"] });
  assert.deepEqual(await standing(one.partyId), { standing: "clear" });

  // A party that no account holds yet.
  const [accountId, caseId] = [await account("iranian_individual"), randomUUID()];
  await query(
    `INSERT INTO verification_case (verification_case_id, party_type, party_id, user_account_id, case_kind, status, created_at, updated_at)
     VALUES ($1,'natural_person',$2,$2,'iranian_individual_kyc','approved',NOW(),NOW())`, [caseId, accountId]);
  const unheld = await withTransaction((c) => createParty(c, "natural_person", caseId, [
    { scheme: "ir_person_national_id", issuingCountry: "IR", value: `90000000${String(seq).padStart(2, "0")}` }]));
  assert.deepEqual(await standing(unheld), { standing: "held", reasons: ["PARTY_HOLDER_UNCLEAR"] });
});

test("no clear answer without the right party, caller and settings", async () => {
  const unreadable = { message: "The standing of the party cannot be read" };
  const { partyId } = await person();
  await assert.rejects(standing(randomUUID()), unreadable, "an unknown party");
  losing = true;
  await assert.rejects(standing(partyId), unreadable, "a lost answer");
  losing = false;
  for (const [name, value] of [["PARTY_STANDING_CLIENTS", "svc-contract-service"], ["PARTY_STANDING_CLIENTS", ""], ["PARTY_STANDING_AUDIENCE", "hamsu-participation-read"]]) {
    const kept = process.env[name];
    process.env[name] = value;
    try {
      await assert.rejects(standing(partyId), unreadable, `${name}=${value}`);
    } finally {
      process.env[name] = kept;
    }
  }
  assert.deepEqual(await standing(partyId), { standing: "clear" });

  const read = async (id, scope) => {
    const res = await fetch(`${direct}/internal/identity/party-standing/${id}`, { headers: scope ? { authorization: `Bearer ${await serviceToken(scope)}` } : {} });
    return [res.status, res.headers.get("cache-control"), (await res.json()).code];
  };
  const own = "hamsu-party-standing-read";
  assert.deepEqual((await read(partyId, own)).slice(0, 2), [200, "no-store"]);
  assert.deepEqual(await Promise.all([read(partyId), read(partyId, "hamsu-participation-read"), read("1", own), read(randomUUID(), own)]).then((all) => all.map(([status]) => status)), [401, 401, 400, 404]);
  assert.equal((await read(randomUUID(), own))[2], "PARTY_NOT_FOUND");
});
