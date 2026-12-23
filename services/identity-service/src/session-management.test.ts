/**
 * §14.1 session visibility and revocation against PostgreSQL: the list shows only the
 * account's live sessions with one-way handles, the current session survives "revoke others",
 * the current session cannot be revoked by handle, another account's handle is not found,
 * a missing CSRF proof changes nothing, and no token or session id is returned.
 */
import { randomBytes } from "crypto";
import { strict as assert } from "assert";
import { SessionService } from "./session.service";
import { OidcBffService } from "./oidc/oidc-bff.service";
import { signSessionCsrf } from "./oidc/csrf";
import { sessionHandle } from "./oidc/session-handle";
import { query } from "./db";
import { closePool, resetIdentitySchemaForTests, seedUserAccount } from "./otp/otp-test-harness";

const ORIGIN = "https://app.example.test";

async function expectCode(p: Promise<unknown>, status: number, code?: string) {
  try {
    await p;
  } catch (err) {
    const e = err as { getStatus?: () => number; getResponse?: () => { code?: string } };
    assert.equal(e.getStatus?.(), status);
    if (code) assert.equal(e.getResponse?.().code, code);
    return;
  }
  assert.fail(`expected HTTP ${status}`);
}

async function run() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL required");
  process.env.AUTH_TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.AUTH_TOKEN_ACTIVE_KEY = "v1";
  delete process.env.AUTH_TOKEN_KEYS;
  process.env.PUBLIC_APP_URL = ORIGIN;

  await resetIdentitySchemaForTests();
  const sessions = new SessionService();
  const revokedUpstream: string[] = [];
  const keycloak = {
    revokeRefreshToken: async (token: string) => {
      revokedUpstream.push(token);
      if (token === "refresh-b") throw new Error("provider down");
    },
  };
  const bff = new OidcBffService(keycloak as never, sessions, {} as never);

  const { userAccountId } = await seedUserAccount("sessions-owner");
  const other = await seedUserAccount("sessions-other");
  const a = await sessions.createSession(userAccountId, null);
  const b = await sessions.createSession(userAccountId, null);
  const c = await sessions.createSession(userAccountId, null);
  const idle = await sessions.createSession(userAccountId, null);
  const foreign = await sessions.createSession(other.userAccountId, null);
  await sessions.storeTokens(b.sessionId, { accessToken: "access-b", refreshToken: "refresh-b", expiresIn: 900 });
  await sessions.storeTokens(c.sessionId, { accessToken: "access-c", refreshToken: "refresh-c", expiresIn: 900 });
  await query(`UPDATE auth_session SET last_activity_at = NOW() - INTERVAL '31 minutes' WHERE session_id = $1`, [idle.sessionId]);

  const csrf = signSessionCsrf(a.sessionId, Math.floor(a.absoluteExpiresAt.getTime() / 1000));
  const cookieHeader = `__Host-hamsu_session=${a.sessionId}; __Host-hamsu_csrf=${csrf}`;
  const mutation = { cookieHeader, csrfHeader: csrf, origin: ORIGIN };

  // List: live sessions of this account only, current marked, no ids or tokens.
  const listed = await bff.listSessions(cookieHeader);
  assert.equal(listed.sessions.length, 3);
  assert.deepEqual(listed.sessions.filter((s) => s.current).map((s) => s.handle), [sessionHandle(a.sessionId)]);
  const body = JSON.stringify(listed);
  for (const secret of [a.sessionId, b.sessionId, c.sessionId, idle.sessionId, foreign.sessionId, "access-", "refresh-"]) {
    assert.equal(body.includes(secret), false, "list must not expose session ids or tokens");
  }
  for (const s of listed.sessions) {
    assert.ok(Date.parse(s.idleExpiresAt) <= Date.parse(s.absoluteExpiresAt));
  }
  await expectCode(bff.listSessions(undefined), 401, "UNAUTHORIZED");

  // Mutation proofs are required.
  await expectCode(bff.revokeOtherSessions({ cookieHeader }), 401);
  await expectCode(bff.revokeOtherSessions({ ...mutation, origin: "https://evil.example.test" }), 401);
  await expectCode(bff.revokeSession({ ...mutation, handle: "not a handle" }), 400, "VALIDATION");
  await expectCode(bff.revokeSession({ ...mutation, handle: sessionHandle(a.sessionId) }), 409, "CURRENT_SESSION");
  await expectCode(bff.revokeSession({ ...mutation, handle: sessionHandle(foreign.sessionId) }), 404, "NOT_FOUND");
  assert.equal((await bff.listSessions(cookieHeader)).sessions.length, 3, "rejected calls change nothing");

  // Revoke one: B is gone; provider failure does not undo the PostgreSQL revocation.
  assert.deepEqual(await bff.revokeSession({ ...mutation, handle: sessionHandle(b.sessionId) }), { revoked: true });
  assert.equal(await sessions.readSession(b.sessionId), null);
  assert.deepEqual(revokedUpstream, ["refresh-b"]);
  const bRow = await query<{ revoke_reason: string; refresh_token_ciphertext: string | null }>(
    `SELECT revoke_reason, refresh_token_ciphertext FROM auth_session WHERE session_id = $1`,
    [b.sessionId],
  );
  assert.equal(bRow.rows[0].revoke_reason, "user_revoked");
  assert.equal(bRow.rows[0].refresh_token_ciphertext, null);
  await expectCode(bff.revokeSession({ ...mutation, handle: sessionHandle(b.sessionId) }), 404, "NOT_FOUND");

  // Revoke others: C and the idle row go, A and the other account stay.
  const others = await bff.revokeOtherSessions(mutation);
  assert.equal(others.revoked, 2);
  assert.ok(await sessions.readSession(a.sessionId), "current session stays signed in");
  assert.ok(await sessions.readSession(foreign.sessionId), "other accounts are untouched");
  assert.equal(await sessions.readSession(c.sessionId), null);
  assert.deepEqual(revokedUpstream, ["refresh-b", "refresh-c"]);
  const after = await bff.listSessions(cookieHeader);
  assert.deepEqual(after.sessions.map((s) => s.current), [true]);
  assert.deepEqual(await bff.revokeOtherSessions(mutation), { revoked: 0 });

  // A revoked caller cannot list or revoke.
  await sessions.revokeOne(a.sessionId, "logout");
  await expectCode(bff.listSessions(cookieHeader), 401);
  await expectCode(bff.revokeOtherSessions(mutation), 401);
  console.log("session-management: ok");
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
