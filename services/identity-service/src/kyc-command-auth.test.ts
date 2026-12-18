import assert from "assert";
import { ForbiddenException, ServiceUnavailableException } from "@nestjs/common";
import { assertKycCommandClaims, authenticateKycCommandCaller } from "./kyc-command-auth";

const client = "hamsu-admin-kyc-command";
const audience = "hamsu-identity-kyc-command";

assert.doesNotThrow(() =>
  assertKycCommandClaims(
    { azp: client, aud: [audience, "account"] },
    client,
    audience,
  ),
);
assert.doesNotThrow(() =>
  assertKycCommandClaims({ azp: client, aud: audience }, client, audience),
);

assert.throws(
  () => assertKycCommandClaims({ azp: "hamsu-admin-panel", aud: audience }, client, audience),
  (err: unknown) => err instanceof ForbiddenException,
);
assert.throws(
  () => assertKycCommandClaims({ azp: client, aud: "account" }, client, audience),
  (err: unknown) => err instanceof ForbiddenException,
);
assert.throws(
  () => assertKycCommandClaims({ aud: [audience] }, client, audience),
  (err: unknown) => err instanceof ForbiddenException,
);
assert.throws(
  () =>
    assertKycCommandClaims(
      { azp: client, aud: audience, client_id: "admin-bootstrap" },
      client,
      audience,
    ),
  (err: unknown) => err instanceof ForbiddenException,
);

async function main() {
  const prevClient = process.env.KYC_COMMAND_CLIENT_ID;
  const prevAudience = process.env.KYC_COMMAND_AUDIENCE;
  delete process.env.KYC_COMMAND_CLIENT_ID;
  delete process.env.KYC_COMMAND_AUDIENCE;
  try {
    await authenticateKycCommandCaller("not-a-token");
    assert.fail("unconfigured caller must fail closed");
  } catch (err) {
    assert.ok(err instanceof ServiceUnavailableException);
  } finally {
    if (prevClient !== undefined) process.env.KYC_COMMAND_CLIENT_ID = prevClient;
    else delete process.env.KYC_COMMAND_CLIENT_ID;
    if (prevAudience !== undefined) process.env.KYC_COMMAND_AUDIENCE = prevAudience;
    else delete process.env.KYC_COMMAND_AUDIENCE;
  }
  console.log("kyc-command-auth.test.ts: ok");
}

main();
