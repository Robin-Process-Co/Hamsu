/**
 * Prove identity SMTP resolve under Vault backend (synthetic).
 * Env: SMTP_PASSWORD_FILE, SMTP_PASSWORD (poison), EXPECTED_PASSWORD, ALLOW_EMPTY=1 and MAIL_MODULE optional.
 */
// MAIL_MODULE: the compiled module of an image. Without it the source is loaded, which needs ts-node.
const path = require("path");
if (!process.env.MAIL_MODULE) {
  require("ts-node").register({
    transpileOnly: true,
    compilerOptions: {
      module: "commonjs",
      moduleResolution: "node",
      esModuleInterop: true,
      skipLibCheck: true,
    },
    project: path.join(__dirname, "../../../services/identity-service/tsconfig.json"),
  });
}

process.env.SMTP_SECRET_BACKEND = "vault";
process.env.SMTP_HOST = process.env.SMTP_HOST || "127.0.0.1";
process.env.SMTP_PORT = process.env.SMTP_PORT || "11025";

const { resolveSmtpTransportConfig } = require(
  process.env.MAIL_MODULE || "../../../services/identity-service/src/mail.ts",
);
const cfg = resolveSmtpTransportConfig();
const expected = process.env.EXPECTED_PASSWORD ?? "";
const allowEmpty = process.env.ALLOW_EMPTY === "1";

if (cfg.password === "must-not-be-used-env-fallback") {
  console.error("env_fallback_used");
  process.exit(1);
}
if (!allowEmpty && cfg.password !== expected) {
  console.error("password_mismatch");
  process.exit(1);
}
if (allowEmpty && cfg.password) {
  console.error("expected_empty_password");
  process.exit(1);
}
console.log("resolve_ok");
