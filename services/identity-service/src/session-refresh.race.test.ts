/**
 * Two overlapping refreshes share one row lock.
 * The second caller reuses the rotated access token and does not call Keycloak again.
 */
import { randomBytes } from "crypto";
import { strict as assert } from "assert";
import { SessionService } from "./session.service";
import { closePool, resetIdentitySchemaForTests, seedUserAccount } from "./otp/otp-test-harness";

async function run() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL required");
  }
  process.env.AUTH_TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.AUTH_TOKEN_ACTIVE_KEY = "v1";
  delete process.env.AUTH_TOKEN_KEYS;

  await resetIdentitySchemaForTests();
  const sessions = new SessionService();
  const { userAccountId } = await seedUserAccount("refresh-race");
  const session = await sessions.createSession(userAccountId, null);
  await sessions.storeTokens(session.sessionId, {
    accessToken: "access-old",
    refreshToken: "refresh-old",
    expiresIn: 1,
  });

  let calls = 0;
  const rotate = async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 150));
    return {
      accessToken: "access-new",
      refreshToken: "refresh-new",
      expiresIn: 900,
    };
  };

  const [first, second] = await Promise.all([
    sessions.refreshTokens(session.sessionId, rotate),
    sessions.refreshTokens(session.sessionId, rotate),
  ]);
  assert.equal(calls, 1);
  assert.equal(first.refreshed !== second.refreshed, true);
  const again = await sessions.refreshTokens(session.sessionId, rotate);
  assert.equal(again.refreshed, false);
  assert.equal(calls, 1);
  await closePool();
}

run().catch(async (err) => {
  console.error(err);
  try {
    await closePool();
  } catch {
    /* pool may already be closed */
  }
  process.exit(1);
});
