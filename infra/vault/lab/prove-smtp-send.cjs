/**
 * Send one synthetic message via nodemailer using Vault-backed resolve.
 * Never logs password. Requires Mailpit on SMTP_HOST:SMTP_PORT.
 */
const path = require("path");
const nodemailer = require("nodemailer");
const { register } = require("ts-node");

register({
  transpileOnly: true,
  compilerOptions: {
    module: "commonjs",
    moduleResolution: "node",
    esModuleInterop: true,
    skipLibCheck: true,
  },
  project: path.join(__dirname, "../../../services/identity-service/tsconfig.json"),
});

process.env.SMTP_SECRET_BACKEND = "vault";
process.env.SMTP_HOST = process.env.SMTP_HOST || "127.0.0.1";
process.env.SMTP_PORT = process.env.SMTP_PORT || "11025";
process.env.SMTP_FROM = process.env.SMTP_FROM || "lab@hamsu.test";

const { resolveSmtpTransportConfig } = require("../../../services/identity-service/src/mail.ts");

async function main() {
  const cfg = resolveSmtpTransportConfig();
  if (!cfg.host || !cfg.password) {
    console.error("smtp_unconfigured");
    process.exit(1);
  }
  if (cfg.password === "must-not-be-used-env-fallback") {
    console.error("env_fallback_used");
    process.exit(1);
  }
  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: false,
    auth: cfg.user ? { user: cfg.user, pass: cfg.password } : undefined,
  });
  await transporter.sendMail({
    from: cfg.from,
    to: "sink@hamsu.test",
    subject: "Hamsu Vault SMTP lab",
    text: "Synthetic lab message. No real credentials.",
  });
  console.log("send_ok");
}

main().catch((err) => {
  console.error("send_failed", err instanceof Error ? err.message : "unknown");
  process.exit(1);
});
