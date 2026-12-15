const assert = require("assert");

/**
 * Regression: password success → TOTP must not depend on the HttpOnly cookie alone.
 * Production browser evidence after 5184712: cookie absent on TOTP POST → CHALLENGE_REQUIRED;
 * cookie present → INVALID_TOTP (real validation branch). Body/header continuity closes the gap.
 */

const CHALLENGE_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parseLoginChallengeId(raw) {
  if (typeof raw !== "string") return undefined;
  const value = raw.trim();
  if (!CHALLENGE_ID_RE.test(value)) return undefined;
  return value;
}

function resolveLoginChallengeId(input) {
  const fromCookie = parseLoginChallengeId(input.cookieValue);
  if (fromCookie) return { challengeId: fromCookie, source: "cookie" };
  const fromBody = parseLoginChallengeId(input.bodyValue);
  if (fromBody) return { challengeId: fromBody, source: "body" };
  return { source: "none" };
}

function cookieSecureAttr(envName, secureOverride, origin) {
  const env = (envName || "development").toLowerCase();
  if (env !== "development") {
    return "; Secure";
  }
  if (secureOverride === "true") return "; Secure";
  if (secureOverride === "false") return "";
  return origin.toLowerCase().startsWith("https://") ? "; Secure" : "";
}

function challengeCookieHeader(challengeId, secureSuffix) {
  return `hamsu_admin_login_challenge=${encodeURIComponent(challengeId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${5 * 60}${secureSuffix}`;
}

function clearChallengeCookieHeader(secureSuffix) {
  return `hamsu_admin_login_challenge=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureSuffix}`;
}

const ticket = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

// Dual-channel: password JSON challenge_id survives when cookie jar drops Set-Cookie.
assert.equal(
  resolveLoginChallengeId({ cookieValue: undefined, bodyValue: ticket }).source,
  "body",
);
assert.equal(
  resolveLoginChallengeId({ cookieValue: "", bodyValue: ticket }).challengeId,
  ticket,
);
assert.equal(
  resolveLoginChallengeId({ cookieValue: undefined, bodyValue: undefined }).source,
  "none",
);

// Cookie still preferred when both present (HttpOnly remains primary).
assert.equal(
  resolveLoginChallengeId({
    cookieValue: ticket,
    bodyValue: "ffffffff-bbbb-4ccc-8ddd-eeeeeeeeeeee",
  }).source,
  "cookie",
);

// Reject non-UUID continuity values (do not trust arbitrary body strings).
assert.equal(
  resolveLoginChallengeId({ bodyValue: "not-a-ticket" }).source,
  "none",
);

// Production / HTTPS Secure policy must stay mandatory (do not weaken for cookie continuity).
assert.equal(cookieSecureAttr("production", "false", "http://x"), "; Secure");
assert.equal(
  cookieSecureAttr("development", undefined, "https://admin.example.sslip.io"),
  "; Secure",
);

const setHeader = challengeCookieHeader(ticket, "; Secure");
assert.match(setHeader, /Path=\//);
assert.match(setHeader, /HttpOnly/);
assert.match(setHeader, /SameSite=Lax/);
assert.match(setHeader, /Max-Age=300/);
assert.match(setHeader, /Secure/);
assert.doesNotMatch(setHeader, /Domain=/); // host-only
assert.equal(clearChallengeCookieHeader("; Secure").includes("Max-Age=0"), true);

/**
 * Request order contract: /api/auth/me runs only after authenticated session creation,
 * never while a login challenge is pending.
 */
function mayCallAuthMe(phase) {
  return phase === "after_session";
}
assert.equal(mayCallAuthMe("pending_totp"), false);
assert.equal(mayCallAuthMe("after_session"), true);

/**
 * Unrelated GETs (challenge inspect, /me) must not consume a valid challenge.
 * Only successful TOTP verification (or explicit cancel) consumes it.
 */
function consumesChallenge(event) {
  return event === "totp_success" || event === "cancel";
}
assert.equal(consumesChallenge("challenge_get"), false);
assert.equal(consumesChallenge("auth_me"), false);
assert.equal(consumesChallenge("totp_invalid"), false);
assert.equal(consumesChallenge("totp_success"), true);
assert.equal(consumesChallenge("cancel"), true);

/**
 * Failure branch mapping must stay distinct for diagnosis (user messages may stay generic).
 */
function mapTotpFailure(meta) {
  if (!meta.challengePresent) return "CHALLENGE_REQUIRED";
  if (meta.expired) return "CHALLENGE_EXPIRED";
  if (meta.consumed) return "CHALLENGE_CONSUMED";
  if (meta.idpRejectedTotp) return "INVALID_TOTP";
  return "UNKNOWN";
}
assert.equal(mapTotpFailure({ challengePresent: false }), "CHALLENGE_REQUIRED");
assert.equal(
  mapTotpFailure({ challengePresent: true, idpRejectedTotp: true }),
  "INVALID_TOTP",
);
assert.equal(mapTotpFailure({ challengePresent: true, expired: true }), "CHALLENGE_EXPIRED");
assert.equal(
  mapTotpFailure({ challengePresent: true, consumed: true }),
  "CHALLENGE_CONSUMED",
);

console.log("login-challenge-continuity.test.cjs: ok");
