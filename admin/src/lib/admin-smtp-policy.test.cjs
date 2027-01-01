const assert = require("assert");

/** Mirrors admin-audit detail redaction for SMTP updates. */
function redactAuditDetail(detail) {
  if (!detail) return null;
  return Object.fromEntries(
    Object.entries(detail).filter(
      ([k]) => !/password|secret|totp|token|credential/i.test(k),
    ),
  );
}

/** Write-only GET/PUT response shape — password must never appear. */
function smtpPublicResponse(settings, passwordConfigured) {
  return {
    host: settings.host,
    port: settings.port,
    user: settings.user,
    from: settings.from,
    passwordConfigured: Boolean(passwordConfigured),
  };
}

function assertNoSecretLeak(payload) {
  assert.equal(Object.prototype.hasOwnProperty.call(payload, "password"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(payload, "smtp_password"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(payload, "pass"), false);
  const json = JSON.stringify(payload);
  assert.equal(json.includes("SHOULD_NOT"), false);
  assert.equal(json.includes("change-me"), false);
}

const dayOne = new Set([
  "kyc:decide",
  "audit:view",
  "audit:export",
  "opportunity:cancel",
  "fx:resolve_hold",
  "organizer:clear_under_review",
  "organizer:reset_self_cancel_count",
  "smtp:manage",
  "registration_email_delivery:view",
  "identity:users:view",
  "identity:organizations:view",
  "kyc:queue:view",
  "kyc:preliminary:review",
]);

function resolvePermissions({ isSuperAdmin, grants }) {
  const out = new Set();
  if (isSuperAdmin) {
    for (const p of dayOne) out.add(p);
  }
  for (const g of grants || []) out.add(g);
  return out;
}

assert.equal(resolvePermissions({ isSuperAdmin: true, grants: [] }).has("smtp:manage"), true);
assert.equal(
  resolvePermissions({ isSuperAdmin: true, grants: [] }).has("registration_email_delivery:view"),
  true,
);
assert.equal(
  resolvePermissions({ isSuperAdmin: false, grants: [] }).has("smtp:manage"),
  false,
);
assert.equal(
  resolvePermissions({ isSuperAdmin: false, grants: [] }).has("registration_email_delivery:view"),
  false,
);
assert.equal(
  resolvePermissions({ isSuperAdmin: false, grants: ["smtp:manage"] }).has(
    "registration_email_delivery:view",
  ),
  false,
);
assert.equal(
  resolvePermissions({
    isSuperAdmin: false,
    grants: ["registration_email_delivery:view"],
  }).has("smtp:manage"),
  false,
);
assert.equal(
  resolvePermissions({
    isSuperAdmin: false,
    grants: ["registration_email_delivery:view"],
  }).has("registration_email_delivery:view"),
  true,
);

const audit = redactAuditDetail({
  host: "smtp.example",
  port: 587,
  user: "mailer",
  from: "noreply@example",
  password: "SHOULD_NOT_PERSIST",
  authMaterialUpdated: true,
  smtp_password: "ALSO_BAD",
  secret: "nope",
});
assert.deepEqual(audit, {
  host: "smtp.example",
  port: 587,
  user: "mailer",
  from: "noreply@example",
  authMaterialUpdated: true,
});
assert.equal(Object.prototype.hasOwnProperty.call(audit, "password"), false);

const publicBody = smtpPublicResponse(
  { host: "smtp.example", port: 587, user: "u", from: "f@x" },
  true,
);
assertNoSecretLeak(publicBody);
assert.equal(publicBody.passwordConfigured, true);

function publicSmtpError(code) {
  if (code === "SMTP_HOST_REQUIRED") {
    return { code, message: "SMTP host is required", status: 400 };
  }
  if (code === "SMTP_PASSWORD_SECRET_PATH_UNCONFIGURED") {
    return {
      code,
      message: "Approved SMTP secret path is not configured; cannot replace credentials",
      status: 503,
    };
  }
  return { code: "SMTP_UPDATE_FAILED", message: "Unable to update SMTP settings", status: 500 };
}

const err = publicSmtpError("SMTP_PASSWORD_SECRET_PATH_UNCONFIGURED");
assert.equal(err.status, 503);
assert.equal(JSON.stringify(err).includes("dev-smtp"), false);
assert.equal(JSON.stringify(err).includes("change-me"), false);

/** Controlled SMTP failure sanitization (D-133) — prefer transport codes; never keep raw text. */
function sanitizeSmtpFailure(err) {
  const sysCode = String(err && err.code ? err.code : "").toUpperCase();
  const responseCode = Number(err && err.responseCode);
  if (sysCode === "EAUTH" || responseCode === 535 || responseCode === 534 || responseCode === 530) {
    return { errorCode: "smtp_auth_failed", errorDetail: "SMTP authentication failed" };
  }
  if (
    ["ECONNECTION", "ECONNREFUSED", "ENOTFOUND", "ETIMEDOUT", "ESOCKET", "ECONNRESET"].includes(
      sysCode,
    )
  ) {
    return { errorCode: "smtp_connection_failed", errorDetail: "SMTP connection failed" };
  }
  return { errorCode: "smtp_send_failed", errorDetail: "SMTP send failed" };
}

const sanitized = sanitizeSmtpFailure({
  code: "EAUTH",
  responseCode: 535,
  message: "Invalid login: password=super-secret-value",
});
assert.equal(sanitized.errorCode, "smtp_auth_failed");
assert.equal(JSON.stringify(sanitized).includes("super-secret"), false);
assert.equal(
  sanitizeSmtpFailure({ message: "password=super-secret-value" }).errorDetail.includes("secret"),
  false,
);

const retentionDays = 180;
/** Mirrors SQL: attempted_at < now() - 180 days */
function isExpired(attemptedAt, now) {
  return now.getTime() - attemptedAt.getTime() > retentionDays * 24 * 60 * 60 * 1000;
}
const now = new Date("2026-12-13T12:00:00Z");
const ms180 = retentionDays * 24 * 60 * 60 * 1000;
assert.equal(isExpired(new Date(now.getTime() - ms180 + 60_000), now), false);
assert.equal(isExpired(new Date(now.getTime() - ms180 - 60_000), now), true);

console.log("admin-smtp-policy.test.cjs: ok");

/** Transport failure classification (mirrors admin-smtp.ts; no raw provider text). */
function classifySmtpTransportFailure(err) {
  const e = err || {};
  const code = String(e.code || "").toUpperCase();
  const responseCode = Number(e.responseCode || 0);
  const msg = String(e.message || "").toLowerCase();
  if (
    code === "EAUTH" ||
    responseCode === 535 ||
    responseCode === 534 ||
    responseCode === 530 ||
    /authentication|invalid login|auth failed|credentials/.test(msg)
  ) {
    return "SMTP_AUTH_FAILED";
  }
  if (
    code === "ETIMEDOUT" ||
    code === "ESOCKETTIMEDOUT" ||
    code === "ETIME" ||
    /timed out|timeout/.test(msg)
  ) {
    return "SMTP_TIMEOUT";
  }
  if (
    code === "ECONNECTION" ||
    code === "ECONNREFUSED" ||
    code === "ENOTFOUND" ||
    code === "EDNS" ||
    code === "EHOSTUNREACH" ||
    code === "ENETUNREACH" ||
    /getaddrinfo|connect econnrefused|connection/.test(msg)
  ) {
    return "SMTP_CONNECTION_FAILED";
  }
  return "SMTP_TEST_SEND_FAILED";
}
assert.equal(classifySmtpTransportFailure({ code: "EAUTH" }), "SMTP_AUTH_FAILED");
assert.equal(classifySmtpTransportFailure({ responseCode: 535 }), "SMTP_AUTH_FAILED");
assert.equal(classifySmtpTransportFailure({ code: "ETIMEDOUT" }), "SMTP_TIMEOUT");
assert.equal(
  classifySmtpTransportFailure({ code: "ECONNREFUSED" }),
  "SMTP_CONNECTION_FAILED",
);
assert.equal(classifySmtpTransportFailure({ code: "OTHER" }), "SMTP_TEST_SEND_FAILED");

/** Readiness evidence acceptance (mirrors vault-smtp.ts rules). */
function smtpSecureStorageEvidenceAccepted(evidence) {
  const value = String(evidence || "").trim();
  if (!value) return false;
  if (/^https:\/\/github\.com\/Robin-Process-Co\/Hamsu\/(actions\/runs|issues)\/\d+(\/.*)?$/i.test(value)) {
    return true;
  }
  return /^\/opt\/hamsu\/var\/smtp-readiness\/[A-Za-z0-9._-]+\.md$/.test(value);
}
function smtpSecureStorageReady(env) {
  if (env.SMTP_SECURE_STORAGE_READY !== "1") return false;
  if ((env.SMTP_SECRET_BACKEND || "").toLowerCase() !== "vault") return false;
  if (!(env.VAULT_ADDR || "").trim()) return false;
  if (!smtpSecureStorageEvidenceAccepted(env.SMTP_SECURE_STORAGE_EVIDENCE || "")) return false;
  const revision = (env.SMTP_SECURE_STORAGE_REVISION || "").trim();
  const deployed = (env.HAMSU_DEPLOYED_REVISION || env.GIT_COMMIT || "").trim();
  if (!revision || !deployed || revision !== deployed) return false;
  return true;
}
assert.equal(smtpSecureStorageEvidenceAccepted("arbitrary text"), false);
assert.equal(smtpSecureStorageEvidenceAccepted("https://github.com/Robin-Process-Co/Hamsu/actions/runs/1"), true);
assert.equal(smtpSecureStorageEvidenceAccepted("/opt/hamsu/var/smtp-readiness/dev-host-verify.md"), true);
assert.equal(
  smtpSecureStorageReady({
    SMTP_SECURE_STORAGE_READY: "1",
    SMTP_SECRET_BACKEND: "vault",
    VAULT_ADDR: "http://vault:8200",
    SMTP_SECURE_STORAGE_EVIDENCE: "yes",
    SMTP_SECURE_STORAGE_REVISION: "abc",
    HAMSU_DEPLOYED_REVISION: "abc",
  }),
  false,
);
assert.equal(
  smtpSecureStorageReady({
    SMTP_SECURE_STORAGE_READY: "1",
    SMTP_SECRET_BACKEND: "vault",
    VAULT_ADDR: "http://vault:8200",
    SMTP_SECURE_STORAGE_EVIDENCE: "/opt/hamsu/var/smtp-readiness/dev-host-verify.md",
    SMTP_SECURE_STORAGE_REVISION: "abc",
    HAMSU_DEPLOYED_REVISION: "abc",
  }),
  true,
);
assert.equal(
  smtpSecureStorageReady({
    SMTP_SECURE_STORAGE_READY: "1",
    SMTP_SECRET_BACKEND: "vault",
    VAULT_ADDR: "http://vault:8200",
    SMTP_SECURE_STORAGE_EVIDENCE: "/opt/hamsu/var/smtp-readiness/dev-host-verify.md",
    SMTP_SECURE_STORAGE_REVISION: "abc",
    HAMSU_DEPLOYED_REVISION: "def",
  }),
  false,
);
console.log("admin-smtp-policy + readiness gate tests passed");

// The test send never gives the password to a server without TLS.
const transportSource = require("fs").readFileSync(require("path").join(__dirname, "admin-smtp.ts"), "utf8");
assert.ok(/requireTLS: Boolean\(settings\.user\)/.test(transportSource), "the SMTP test requires STARTTLS with a password");
