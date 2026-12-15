const assert = require("assert");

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

const id = "11111111-2222-4333-a444-555555555555";
assert.equal(parseLoginChallengeId(id), id);
assert.equal(parseLoginChallengeId("not-a-uuid"), undefined);
assert.equal(resolveLoginChallengeId({ cookieValue: id }).source, "cookie");
assert.equal(
  resolveLoginChallengeId({ cookieValue: "", bodyValue: id }).source,
  "body",
);
assert.equal(
  resolveLoginChallengeId({ cookieValue: undefined, bodyValue: "x" }).source,
  "none",
);
// Cookie wins over body when both present.
assert.equal(
  resolveLoginChallengeId({
    cookieValue: id,
    bodyValue: "99999999-2222-4333-a444-555555555555",
  }).challengeId,
  id,
);

console.log("login-challenge-id.test.cjs: ok");
