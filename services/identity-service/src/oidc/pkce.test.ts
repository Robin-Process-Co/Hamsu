import { strict as assert } from "assert";
import { createHash } from "crypto";
import { createPkcePair } from "./pkce";
import { decideRefresh } from "./refresh-race";

const pair = createPkcePair();
assert.equal(
  createHash("sha256").update(pair.verifier).digest("base64url"),
  pair.challenge,
);
assert.ok(pair.verifier.length >= 43);

const now = new Date("2026-12-17T12:00:00Z");
assert.equal(
  decideRefresh({
    accessExpiresAt: new Date(now.getTime() + 10 * 60 * 1000),
    now,
    keycloakRejectedCurrentToken: false,
    ciphertextChangedWhileWaiting: false,
  }),
  "reuse",
);
assert.equal(
  decideRefresh({
    accessExpiresAt: new Date(now.getTime() + 30 * 1000),
    now,
    keycloakRejectedCurrentToken: false,
    ciphertextChangedWhileWaiting: false,
  }),
  "rotate",
);
assert.equal(
  decideRefresh({
    accessExpiresAt: new Date(now.getTime() + 30 * 1000),
    now,
    keycloakRejectedCurrentToken: false,
    ciphertextChangedWhileWaiting: true,
  }),
  "reuse",
);
assert.equal(
  decideRefresh({
    accessExpiresAt: null,
    now,
    keycloakRejectedCurrentToken: true,
    ciphertextChangedWhileWaiting: false,
  }),
  "revoke",
);

console.log("pkce-and-refresh.test.ts ok");
