import { strict as assert } from "assert";
import { generateKeyPairSync, sign } from "crypto";
import { requireServiceCaller, type ServiceCallerSettings } from "../../src/infra/service-caller";
import { test } from "../harness";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
const CLIENT = "svc-identity-service";
const AUDIENCE = "hamsu-fee-debt-read";
const SETTINGS: ServiceCallerSettings = { issuer: "https://issuer.test", jwksUrl: "https://issuer.test/certs", audience: AUDIENCE, clients: CLIENT };
const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

function token(claims: object = {}, key = privateKey, head: object = { alg: "RS256", kid: "k1" }): string {
  const data = `${part(head)}.${part({
    iss: "https://issuer.test", aud: AUDIENCE, azp: CLIENT, exp: Math.floor(Date.now() / 1000) + 60,
    preferred_username: `service-account-${CLIENT}`, ...claims,
  })}`;
  return `Bearer ${data}.${sign("RSA-SHA256", Buffer.from(data), key).toString("base64url")}`;
}

const status = (expected: number) => (err: { getStatus?: () => number }) => err.getStatus?.() === expected;

test("service caller: the one listed service client of this audience; closed when a setting is missing", async () => {
  const realFetch = global.fetch;
  try {
    // Closed before any key is asked for.
    global.fetch = (async () => {
      throw new Error("no request is expected");
    }) as typeof fetch;
    for (const missing of ["issuer", "jwksUrl", "audience", "clients"] as const) {
      await assert.rejects(requireServiceCaller({ ...SETTINGS, [missing]: missing === "clients" ? " , " : undefined }, token()), status(503), missing);
    }
    await assert.rejects(requireServiceCaller(SETTINGS, undefined), status(401));
    await assert.rejects(requireServiceCaller(SETTINGS, "Bearer not-a-token"), status(401));

    global.fetch = (async () => new Response(JSON.stringify({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k1" }] }))) as typeof fetch;
    assert.equal(await requireServiceCaller(SETTINGS, token()), CLIENT);
    assert.equal(await requireServiceCaller({ ...SETTINGS, clients: `svc-other, ${CLIENT}` }, token({ aud: ["another", AUDIENCE] })), CLIENT);
    // Another audience, issuer, time or key; an unsigned token.
    for (const claims of [{ aud: "hamsu-identity-context" }, { iss: "https://other.test" }, { exp: 1 }, { exp: undefined }, { nbf: Math.floor(Date.now() / 1000) + 600 }]) {
      await assert.rejects(requireServiceCaller(SETTINGS, token(claims)), status(401), JSON.stringify(claims));
    }
    await assert.rejects(requireServiceCaller(SETTINGS, token({}, other.privateKey)), status(401));
    await assert.rejects(requireServiceCaller(SETTINGS, token({}, privateKey, { alg: "none", kid: "k1" })), status(401));
    // A valid token of the realm that is not this caller: another service, a person, a mismatching client id.
    for (const azp of ["svc-opportunity-service", "svc-competition-service"]) {
      await assert.rejects(requireServiceCaller(SETTINGS, token({ azp, preferred_username: `service-account-${azp}` })), status(403), azp);
    }
    await assert.rejects(requireServiceCaller(SETTINGS, token({ preferred_username: "someone" })), status(403));
    await assert.rejects(requireServiceCaller(SETTINGS, token({ client_id: "svc-other" })), status(403));
  } finally {
    global.fetch = realFetch;
  }
});
