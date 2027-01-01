// Run by service-identity.integration.sh. Real tokens of a real Keycloak; no value is printed.
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");

const root = path.join(__dirname, "../..");
const base = process.env.SID_BASE;
const realm = `${base}/realms/hamsu-services`;
const secretFile = (service) => path.join(process.env.SID_WORK, `${service}.secret`);
Object.assign(process.env, {
  CONFIG_READ_OIDC_ISSUER: realm,
  CONFIG_READ_JWKS_URL: `${realm}/protocol/openid-connect/certs`,
  CONFIG_READ_AUDIENCE: "hamsu-config-read",
  CONFIG_READ_CLIENTS: "svc-opportunity-service=opportunity-service,svc-competition-service=competition-service",
  CONFIG_READ_TOKEN_URL: `${realm}/protocol/openid-connect/token`,
});
Object.assign(process.env, {
  PARTICIPATION_OIDC_ISSUER: realm,
  PARTICIPATION_JWKS_URL: `${realm}/protocol/openid-connect/certs`,
  PARTICIPATION_AUDIENCE: "hamsu-participation-read",
  PARTICIPATION_CLIENTS: "svc-opportunity-service,svc-competition-service,svc-contract-service",
  PARTY_RECIPIENTS_AUDIENCE: "hamsu-party-recipients-read",
  PARTY_RECIPIENTS_CLIENTS: "svc-notification-service",
  ACCOUNT_CONTACT_AUDIENCE: "hamsu-account-contact-read",
  ACCOUNT_CONTACT_CLIENTS: "svc-notification-service",
  RESULT_CONFIRMATION_AUDIENCE: "hamsu-result-confirmation",
  RESULT_CONFIRMATION_CLIENTS: "svc-competition-service",
  PARTY_STANDING_AUDIENCE: "hamsu-party-standing-read",
  PARTY_STANDING_CLIENTS: "svc-competition-service",
  PARTY_RESTRICTION_AUDIENCE: "hamsu-party-restriction-read",
  PARTY_RESTRICTION_CLIENTS: "svc-competition-service,svc-opportunity-service",
});
const { requireAccountContactCaller, requireParticipationCaller, requirePartyRecipientsCaller, requirePartyRestrictionCaller, requirePartyStandingCaller, requireResultConfirmationCaller } = require(path.join(root, "services/identity-service/dist/participation/service-caller.js"));
const { tokenReaderAuth } = require(path.join(root, "services/config-service/dist/infra/auth.js"));

const token = async (url, form) => {
  const res = await fetch(url, { method: "POST", body: new URLSearchParams(form) });
  return { status: res.status, token: (await res.json()).access_token };
};
const own = (service, extra = {}) =>
  token(`${realm}/protocol/openid-connect/token`, {
    grant_type: "client_credentials", client_id: `svc-${service}-service`, client_secret: readFileSync(secretFile(service), "utf8").trim(), ...extra,
  });
const refusal = (value) => tokenReaderAuth(value && `Bearer ${value}`).then(() => "accepted", (err) => err.code);

for (const service of ["opportunity", "competition"]) {
  test(`${service}-service: its own synchronization client is recognized as that consumer`, async () => {
    let seen;
    const server = http.createServer(async (req, res) => {
      seen = await tokenReaderAuth(req.headers.authorization).catch((err) => err.code);
      res.writeHead(503).end();
    });
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    try {
      process.env.CONFIG_SERVICE_URL = `http://127.0.0.1:${server.address().port}`;
      process.env.CONFIG_READ_CLIENT_ID = `svc-${service}-service`;
      process.env.CONFIG_READ_CLIENT_SECRET_FILE = secretFile(service);
      const { httpConfigSource } = require(path.join(root, `services/${service}-service/dist/infra/config-sync.js`));
      await assert.rejects(httpConfigSource.fetchCurrent(), { code: "CONFIG_SERVICE_REFUSED" });
      assert.equal(seen, `${service}-service`);
    } finally {
      server.close();
      server.closeAllConnections();
    }
  });
}

for (const service of ["opportunity", "competition"]) {
  test(`${service}-service: identity recognizes it, and an account without a party stays without one`, async () => {
    let seen;
    const nobody = { allowed: false, reasons: ["PARTICIPATION_NOT_ACTIVATED"] };
    const server = http.createServer(async (req, res) => {
      seen = await requireParticipationCaller(req.headers.authorization).catch((err) => err.getStatus());
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ contractVersion: 1, partyId: null, partyType: "natural_person", organizer: nobody, participant: nobody }));
    });
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    try {
      process.env.IDENTITY_INTERNAL_URL = `http://127.0.0.1:${server.address().port}`;
      process.env.CONFIG_READ_CLIENT_ID = `svc-${service}-service`;
      process.env.CONFIG_READ_CLIENT_SECRET_FILE = secretFile(service);
      const { httpIdentityPort } = require(path.join(root, `services/${service}-service/dist/infra/identity.js`));
      const context = await httpIdentityPort.participationContext("6f1c0c6e-0000-4000-8000-000000000001");
      assert.equal(seen, `svc-${service}-service`);
      assert.deepEqual([context.partyId, context.organizer.allowed, context.participant.allowed], [null, false, false]);
    } finally {
      server.close();
      server.closeAllConnections();
    }
  });
}

test("a token for one API is refused by the other", async () => {
  const config = (await own("opportunity", { scope: "hamsu-config-read" })).token;
  const participation = (await own("opportunity", { scope: "hamsu-participation-read" })).token;
  await assert.rejects(requireParticipationCaller(`Bearer ${config}`), (err) => err.getStatus() === 401);
  assert.equal(await refusal(participation), "AUDIENCE_REJECTED");
});

test("notification-service: identity accepts it for the recipients of a party and for nothing else", async () => {
  const bearer = `Bearer ${(await own("notification", { scope: "hamsu-party-recipients-read" })).token}`;
  assert.equal(await requirePartyRecipientsCaller(bearer), "svc-notification-service");
  await assert.rejects(requireParticipationCaller(bearer), (err) => err.getStatus() === 401);
  const other = `Bearer ${(await own("opportunity", { scope: "hamsu-participation-read" })).token}`;
  await assert.rejects(requirePartyRecipientsCaller(other), (err) => err.getStatus() === 401);
  for (const [service, scope] of [
    ["opportunity", "hamsu-party-recipients-read"], ["competition", "hamsu-party-recipients-read"], ["identity", "hamsu-party-recipients-read"],
    ["notification", "hamsu-participation-read"], ["notification", "hamsu-config-read"], ["notification", "hamsu-notification-sms"],
  ]) {
    assert.equal((await own(service, { scope })).status, 400, `${service} asked for ${scope}`);
  }
});

test("notification-service: identity accepts it for the contact of an account, with that token only", async () => {
  const bearer = `Bearer ${(await own("notification", { scope: "hamsu-account-contact-read" })).token}`;
  assert.equal(await requireAccountContactCaller(bearer), "svc-notification-service");
  await assert.rejects(requirePartyRecipientsCaller(bearer), (err) => err.getStatus() === 401);
  const recipients = `Bearer ${(await own("notification", { scope: "hamsu-party-recipients-read" })).token}`;
  await assert.rejects(requireAccountContactCaller(recipients), (err) => err.getStatus() === 401);
  for (const service of ["opportunity", "competition", "identity", "contract"]) {
    assert.equal((await own(service, { scope: "hamsu-account-contact-read" })).status, 400, service);
  }
});

test("the token carries one audience and lives at most 300 s", async () => {
  const claims = JSON.parse(Buffer.from((await own("opportunity", { scope: "hamsu-config-read" })).token.split(".")[1], "base64url"));
  assert.deepEqual([claims.aud].flat(), ["hamsu-config-read"]);
  assert.ok(claims.exp - claims.iat <= 300);
  assert.equal(claims.realm_access, undefined);
  assert.equal(claims.resource_access, undefined);
});

test("identity-service: its access-code client presents a token for that API only", async () => {
  let seen;
  const server = http.createServer((req, res) => {
    seen = { url: req.url, claims: JSON.parse(Buffer.from(req.headers.authorization.split(" ")[1].split(".")[1], "base64url")), token: req.headers.authorization.slice(7) };
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ outcome: "accepted" }));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  try {
    Object.assign(process.env, {
      ACCESS_CODE_SMS_ENABLED: "true", NOTIFICATION_INTERNAL_URL: `http://127.0.0.1:${server.address().port}`,
      SERVICE_TOKEN_URL: `${realm}/protocol/openid-connect/token`, SERVICE_CLIENT_ID: "svc-identity-service", SERVICE_CLIENT_SECRET_FILE: secretFile("identity"),
    });
    const { sendAccessCode } = require(path.join(root, "services/identity-service/dist/sms/access-code-sms.js"));
    assert.equal(await sendAccessCode({ messageKey: "6f1c0c6e-0000-4000-8000-000000000002", mobileE164: "+989120000000", code: "000000" }), "accepted");
  } finally {
    server.close();
    server.closeAllConnections();
  }
  assert.equal(seen.url, "/internal/v1/sms/access-code");
  assert.deepEqual([seen.claims.aud].flat(), ["hamsu-notification-sms"]);
  assert.equal(seen.claims.azp, "svc-identity-service");
  assert.equal(await refusal(seen.token), "AUDIENCE_REJECTED");
  await assert.rejects(requireParticipationCaller(`Bearer ${seen.token}`), (err) => err.getStatus() === 401);
});

test("identity-service: its tokens for fee debts and for the scan state carry that audience only", async () => {
  for (const scope of ["hamsu-fee-debt-read", "hamsu-document-scan-read"]) {
    const claims = JSON.parse(Buffer.from((await own("identity", { scope })).token.split(".")[1], "base64url"));
    assert.deepEqual([[claims.aud].flat(), claims.azp], [[scope], "svc-identity-service"]);
  }
});

test("competition-service: identity accepts it for the confirmation of a result, with that token only", async () => {
  const bearer = `Bearer ${(await own("competition", { scope: "hamsu-result-confirmation" })).token}`;
  assert.equal(await requireResultConfirmationCaller(bearer), "svc-competition-service");
  await assert.rejects(requireParticipationCaller(bearer), (err) => err.getStatus() === 401);
  const reading = `Bearer ${(await own("competition", { scope: "hamsu-participation-read" })).token}`;
  await assert.rejects(requireResultConfirmationCaller(reading), (err) => err.getStatus() === 401);
});

test("competition-service: identity accepts it for the standing of a party, with that token only", async () => {
  const bearer = `Bearer ${(await own("competition", { scope: "hamsu-party-standing-read" })).token}`;
  assert.equal(await requirePartyStandingCaller(bearer), "svc-competition-service");
  await assert.rejects(requireResultConfirmationCaller(bearer), (err) => err.getStatus() === 401);
  const reading = `Bearer ${(await own("competition", { scope: "hamsu-participation-read" })).token}`;
  await assert.rejects(requirePartyStandingCaller(reading), (err) => err.getStatus() === 401);
});

test("competition-service and opportunity-service: identity accepts them for the restrictions of parties, with that token only", async () => {
  for (const service of ["competition", "opportunity"]) {
    const bearer = `Bearer ${(await own(service, { scope: "hamsu-party-restriction-read" })).token}`;
    assert.equal(await requirePartyRestrictionCaller(bearer), `svc-${service}-service`);
    await assert.rejects(requireParticipationCaller(bearer), (err) => err.getStatus() === 401);
    const reading = `Bearer ${(await own(service, { scope: "hamsu-participation-read" })).token}`;
    await assert.rejects(requirePartyRestrictionCaller(reading), (err) => err.getStatus() === 401);
  }
});

test("contract-service: identity accepts it for the participation context, and the disclosure read has a token of its own", async () => {
  const reading = (await own("contract", { scope: "hamsu-participation-read" })).token;
  assert.equal(await requireParticipationCaller(`Bearer ${reading}`), "svc-contract-service");
  const { token: disclosure } = await own("contract", { scope: "hamsu-allocation-disclosure-read" });
  const claims = JSON.parse(Buffer.from(disclosure.split(".")[1], "base64url"));
  assert.deepEqual([[claims.aud].flat(), claims.azp], [["hamsu-allocation-disclosure-read"], "svc-contract-service"]);
  await assert.rejects(requireParticipationCaller(`Bearer ${disclosure}`), (err) => err.getStatus() === 401);
  await assert.rejects(requirePartyStandingCaller(`Bearer ${reading}`), (err) => err.getStatus() === 401);
});

test("contract-service: the invoice read has a token of its own, and no other read takes it", async () => {
  const { token: invoices } = await own("contract", { scope: "hamsu-competition-invoice-read" });
  const claims = JSON.parse(Buffer.from(invoices.split(".")[1], "base64url"));
  assert.deepEqual([[claims.aud].flat(), claims.azp], [["hamsu-competition-invoice-read"], "svc-contract-service"]);
  await assert.rejects(requireParticipationCaller(`Bearer ${invoices}`), (err) => err.getStatus() === 401);
});

test("no service gets the scope of an API that it does not call", async () => {
  for (const [service, scope] of [
    ["opportunity", "hamsu-notification-sms"], ["competition", "hamsu-notification-sms"],
    ["opportunity", "hamsu-fee-debt-read"], ["competition", "hamsu-fee-debt-read"],
    ...["opportunity", "competition", "notification", "contract"].map((service) => [service, "hamsu-document-scan-read"]),
    ["identity", "hamsu-config-read"], ["identity", "hamsu-participation-read"],
    ["opportunity", "hamsu-result-confirmation"], ["notification", "hamsu-result-confirmation"], ["identity", "hamsu-result-confirmation"],
    ["opportunity", "hamsu-party-standing-read"], ["notification", "hamsu-party-standing-read"], ["identity", "hamsu-party-standing-read"],
    ["opportunity", "hamsu-allocation-disclosure-read"], ["competition", "hamsu-allocation-disclosure-read"],
    ["notification", "hamsu-allocation-disclosure-read"], ["identity", "hamsu-allocation-disclosure-read"],
    ...["opportunity", "competition", "notification", "identity"].map((service) => [service, "hamsu-competition-invoice-read"]),
    ["contract", "hamsu-party-standing-read"], ["contract", "hamsu-party-recipients-read"], ["contract", "hamsu-result-confirmation"],
    ["contract", "hamsu-party-restriction-read"], ["notification", "hamsu-party-restriction-read"], ["identity", "hamsu-party-restriction-read"],
    ["contract", "hamsu-fee-debt-read"], ["contract", "hamsu-notification-sms"], ["contract", "hamsu-config-read"],
  ]) {
    const answer = await own(service, { scope });
    assert.deepEqual([answer.status, answer.token], [400, undefined], `${service} asked for ${scope}`);
  }
});

test("without the scope there is no access", async () => {
  assert.equal(await refusal((await own("opportunity")).token), "AUDIENCE_REJECTED");
});

test("a token of another realm, and no token, are refused", async () => {
  const other = await token(`${base}/realms/master/protocol/openid-connect/token`, {
    grant_type: "password", client_id: "admin-cli", username: "admin", password: process.env.SID_ADMIN_PASSWORD,
  });
  assert.equal(other.status, 200);
  const foreign = await refusal(other.token);
  assert.notEqual(foreign, "accepted");
  assert.equal(await refusal(undefined), foreign);
});

test("the clients allow no person to sign in", async () => {
  const secret = readFileSync(secretFile("opportunity"), "utf8").trim();
  const password = await token(`${realm}/protocol/openid-connect/token`, {
    grant_type: "password", client_id: "svc-opportunity-service", client_secret: secret, username: "x", password: "x",
  });
  assert.equal(password.token, undefined);
  const page = await fetch(`${realm}/protocol/openid-connect/auth?client_id=svc-opportunity-service&response_type=code&redirect_uri=http://127.0.0.1/`, { redirect: "manual" });
  assert.equal(page.status, 400);
});
