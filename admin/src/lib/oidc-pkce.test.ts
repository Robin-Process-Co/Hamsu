import assert from "assert";
import { createHash } from "crypto";
import { createPkcePair, oidcAuthorizationCodeEnabled } from "./oidc-pkce.ts";
import { rejectMainTokenOnAdmin } from "./token-guard.ts";

const pair = createPkcePair();
assert.equal(pair.method, "S256");
assert.ok(pair.verifier.length >= 43);
assert.equal(
  pair.challenge,
  createHash("sha256").update(pair.verifier).digest("base64url"),
);

assert.equal(oidcAuthorizationCodeEnabled({}), false);
assert.equal(
  oidcAuthorizationCodeEnabled({ ADMIN_OIDC_FLOW: "authorization_code_pkce" }),
  true,
);
assert.equal(
  oidcAuthorizationCodeEnabled({ ADMIN_OIDC_FLOW: "password" }),
  false,
);

const env = {
  MAIN_OIDC_ISSUER: "http://127.0.0.1:9100/application/o/hamsu-main/",
  MAIN_OIDC_CLIENT_ID: "hamsu-main",
} as NodeJS.ProcessEnv;

assert.equal(
  rejectMainTokenOnAdmin(
    {
      iss: "http://keycloak:8080/realms/hamsu-main",
      azp: "hamsu-pwa",
    },
    env,
  ),
  true,
);
assert.equal(
  rejectMainTokenOnAdmin(
    {
      iss: "http://127.0.0.1:9100/application/o/hamsu-main",
      aud: "hamsu-main",
    },
    env,
  ),
  true,
);
assert.equal(
  rejectMainTokenOnAdmin(
    {
      iss: "http://127.0.0.1:9101/application/o/hamsu-admin-panel/",
      azp: "hamsu-admin-panel",
      aud: "hamsu-admin-panel",
    },
    env,
  ),
  false,
);

console.log("oidc-pkce.test.ts ok");
