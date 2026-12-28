import { strict as assert } from "assert";
import { generateKeyPairSync, sign } from "crypto";
import { test } from "../harness";
import { requireAccessCodeCaller } from "../../src/http/service-caller";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const CLIENT = "hamsu-identity-access-code-command";
const AUDIENCE = "hamsu-notification-sms";
const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

function token(claims: object = {}): string {
  const data = `${part({ alg: "RS256", kid: "k1" })}.${part({
    iss: "https://issuer.test", aud: AUDIENCE, azp: CLIENT, exp: Math.floor(Date.now() / 1000) + 60,
    preferred_username: `service-account-${CLIENT}`, ...claims,
  })}`;
  return `Bearer ${data}.${sign("RSA-SHA256", Buffer.from(data), privateKey).toString("base64url")}`;
}

const status = (expected: number) => (err: { getStatus?: () => number }) => err.getStatus?.() === expected;

test("access code caller: the one listed service client of this audience, closed when unset", async () => {
  const names = ["OIDC_ISSUER", "JWKS_URL", "AUDIENCE", "CLIENTS"].map((n) => `NOTIFICATION_ACCESS_CODE_${n}`);
  const realFetch = global.fetch;
  try {
    await assert.rejects(requireAccessCodeCaller(token()), status(503));
    [process.env[names[0]], process.env[names[1]], process.env[names[2]], process.env[names[3]]] =
      ["https://issuer.test", "https://issuer.test/certs", AUDIENCE, CLIENT];
    global.fetch = (async () => new Response(JSON.stringify({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k1" }] }))) as typeof fetch;
    assert.equal(await requireAccessCodeCaller(token()), CLIENT);
    await assert.rejects(requireAccessCodeCaller(undefined), status(401));
    await assert.rejects(requireAccessCodeCaller(token({ aud: "another" })), status(401));
    await assert.rejects(requireAccessCodeCaller(token({ iss: "https://other.test" })), status(401));
    await assert.rejects(requireAccessCodeCaller(token({ exp: 1 })), status(401));
    for (const azp of ["svc-opportunity-service", "svc-competition-service"]) {
      await assert.rejects(requireAccessCodeCaller(token({ azp, preferred_username: `service-account-${azp}` })), status(403));
    }
    await assert.rejects(requireAccessCodeCaller(token({ preferred_username: "someone" })), status(403));
  } finally {
    global.fetch = realFetch;
    for (const name of names) delete process.env[name];
  }
});
