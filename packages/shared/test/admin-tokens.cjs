/**
 * Test double of the Admin realm for tests of Admin commands: signs both tokens of the D-161
 * contract and writes the key document that Vault Agent delivers. Local keys only.
 */
const { createSign, generateKeyPairSync, randomUUID } = require("crypto");
const { mkdtempSync, writeFileSync } = require("fs");
const { tmpdir } = require("os");
const { join } = require("path");

const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const seconds = () => Math.floor(Date.now() / 1000);

function rsaKey(kid) {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const { n, e } = publicKey.export({ format: "jwk" });
  return { kid, privateKey, jwk: { kty: "RSA", kid, use: "sig", alg: "RS256", n, e } };
}

function sign(claims, key, header = {}) {
  const head = `${encode({ alg: "RS256", typ: "JWT", kid: key.kid, ...header })}.${encode(claims)}`;
  return `${head}.${createSign("RSA-SHA256").update(head).end().sign(key.privateKey).toString("base64url")}`;
}

function adminRealm({ audience, clientId, issuer = "https://admin-idp.test/realms/hamsu-admin", panel = "hamsu-admin-panel" }) {
  const key = rsaKey("k1");
  const file = join(mkdtempSync(join(tmpdir(), "hamsu-signing-keys-")), "signing-keys.json");
  const deliver = (doc) => writeFileSync(file, typeof doc === "string" ? doc : JSON.stringify(doc));
  const document = (keys = [key], serial = 1, publishedAt = Date.now()) => ({ serial, published_at: new Date(publishedAt).toISOString(), keys: keys.map((k) => k.jwk) });
  deliver(document());
  const service = (claims = {}, signer = key, header) => sign({
    iss: issuer, exp: seconds() + 60, iat: seconds(), azp: clientId, client_id: clientId, aud: audience,
    sub: "service-user", preferred_username: `service-account-${clientId}`, ...claims,
  }, signer, header);
  const operator = (claims = {}, signer = key, header) => sign({
    iss: issuer, exp: seconds() + 60, iat: seconds(), azp: panel, aud: audience, sub: "operator-7", sid: "session-7",
    jti: randomUUID(), preferred_username: "op_seven", realm_access: { roles: [] }, ...claims,
  }, signer, header);
  return {
    key, file, deliver, document, service, operator,
    environment: { ADMIN_OIDC_ISSUER: issuer, ADMIN_PANEL_CLIENT_ID: panel, ADMIN_SIGNING_KEYS_FILE: file },
    /** Headers of one valid call; both tokens are new. */
    headers: (permission, operatorClaims) => ({
      authorization: `Bearer ${service()}`, "x-admin-operator-token": operator(operatorClaims), ...(permission ? { "x-admin-permission": permission } : {}),
    }),
  };
}

module.exports = { adminRealm, rsaKey, sign };
