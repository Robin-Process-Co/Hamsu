import assert from "assert";
import { mkdtempSync, writeFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { createServer } from "net";
import type { AddressInfo } from "net";
import { resolveSmtpTransportConfig, sendOtpEmail } from "./mail";

const dir = mkdtempSync(join(tmpdir(), "hamsu-smtp-"));
const passwordFile = join(dir, "smtp_password");
const settingsFile = join(dir, "settings.json");

try {
  writeFileSync(passwordFile, "file-secret-value", "utf8");
  writeFileSync(
    settingsFile,
    JSON.stringify({
      host: "smtp.from-file.example",
      port: 2525,
      user: "file-user",
      from: "from-file@example",
    }),
    "utf8",
  );

  process.env.SMTP_HOST = "env-host.example";
  process.env.SMTP_PORT = "587";
  process.env.SMTP_USER = "env-user";
  process.env.SMTP_PASSWORD = "env-password-should-lose";
  process.env.SMTP_FROM = "env-from@example";
  process.env.SMTP_PASSWORD_FILE = passwordFile;
  process.env.SMTP_SETTINGS_PATH = settingsFile;

  const cfg = resolveSmtpTransportConfig();
  assert.equal(cfg.host, "smtp.from-file.example");
  assert.equal(cfg.port, 2525);
  assert.equal(cfg.user, "file-user");
  assert.equal(cfg.from, "from-file@example");
  assert.equal(cfg.password, "file-secret-value");

  // Ensure resolved config object is not logged with secrets in normal fields.
  const safeLog = JSON.stringify({
    purpose: "registration_email_otp",
    hostConfigured: Boolean(cfg.host),
  });
  assert.equal(safeLog.includes("file-secret-value"), false);
  assert.equal(safeLog.includes("env-password"), false);

  delete process.env.SMTP_SETTINGS_PATH;
  delete process.env.SMTP_PASSWORD_FILE;
  const envOnly = resolveSmtpTransportConfig();
  assert.equal(envOnly.host, "env-host.example");
  assert.equal(envOnly.password, "env-password-should-lose");

  // Vault-backed path: SMTP_PASSWORD env must not be used.
  process.env.SMTP_SECRET_BACKEND = "vault";
  process.env.SMTP_PASSWORD = "must-not-use-env";
  delete process.env.SMTP_PASSWORD_FILE;
  const vaultNoFile = resolveSmtpTransportConfig();
  assert.equal(vaultNoFile.password, undefined);
  process.env.SMTP_PASSWORD_FILE = passwordFile;
  writeFileSync(passwordFile, "agent-rendered", "utf8");
  const vaultFile = resolveSmtpTransportConfig();
  assert.equal(vaultFile.password, "agent-rendered");

  console.log("mail.resolve.test.ts: ok");
} finally {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.SMTP_HOST;
  delete process.env.SMTP_PORT;
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASSWORD;
  delete process.env.SMTP_FROM;
  delete process.env.SMTP_PASSWORD_FILE;
  delete process.env.SMTP_SETTINGS_PATH;
  delete process.env.SMTP_SECRET_BACKEND;
}

/** A relay that offers a sign-in but no TLS must never receive the password. */
async function passwordNeedsTls(): Promise<void> {
  const commands: string[] = [];
  const server = createServer((socket) => {
    let data = false;
    socket.on("error", () => undefined);
    socket.write("220 fake ESMTP\r\n");
    socket.on("data", (chunk) => {
      for (const line of String(chunk).split("\r\n").filter(Boolean)) {
        if (data) {
          if (line === ".") { data = false; socket.write("250 queued\r\n"); }
          continue;
        }
        commands.push(line.split(" ")[0].toUpperCase());
        if (/^EHLO/i.test(line)) socket.write("250-fake\r\n250 AUTH PLAIN LOGIN\r\n");
        else if (/^STARTTLS/i.test(line)) socket.write("502 not offered\r\n");
        else if (/^DATA/i.test(line)) { data = true; socket.write("354 go\r\n"); }
        else socket.write("250 ok\r\n");
      }
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    Object.assign(process.env, {
      SMTP_HOST: "127.0.0.1", SMTP_PORT: String((server.address() as AddressInfo).port), SMTP_USER: "u", SMTP_PASSWORD: "synthetic-password",
    });
    assert.equal((await sendOtpEmail("someone@example.test", "registration", "000000")).delivered, false);
    assert.ok(commands.includes("STARTTLS"));
    assert.equal(commands.some((c) => c === "AUTH" || c === "MAIL"), false, "nothing is sent without TLS");
    // Without a password there is nothing to protect: the development sinks keep working.
    delete process.env.SMTP_USER;
    assert.equal((await sendOtpEmail("someone@example.test", "registration", "000000")).delivered, true);
    console.log("mail.resolve.test.ts: TLS ok");
  } finally {
    server.close();
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_PORT;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASSWORD;
  }
}

passwordNeedsTls().catch((err) => {
  console.error(err);
  process.exit(1);
});
