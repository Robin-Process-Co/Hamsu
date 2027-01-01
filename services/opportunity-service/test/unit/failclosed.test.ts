import assert from "node:assert/strict";
import { spawnSync } from "child_process";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { createServer, type Server } from "http";
import type { AddressInfo } from "net";
import { tmpdir } from "os";
import { join } from "path";
import { DomainError } from "../../src/infra/errors";
import { httpIdentityPort } from "../../src/infra/identity";
import { documentScanner, setDocumentScanner } from "../../src/documents/scanner";
import { documentStorage, setDocumentStorage } from "../../src/documents/storage";
import { test } from "../harness";

const ACCOUNT = "6f1c0c6e-0000-4000-8000-000000000001";

const IDENTITY_SETTINGS = ["CONFIG_READ_TOKEN_URL", "CONFIG_READ_CLIENT_ID", "CONFIG_READ_CLIENT_SECRET_FILE"];
/** Authorization headers identity saw, and the scopes the issuer was asked for. */
const seen: { authorization: string[]; scopes: string[] } = { authorization: [], scopes: [] };

async function withIdentity(answer: { status: number; body: string } | null, fn: () => Promise<void>, identified = true): Promise<void> {
  let server: Server | null = null;
  const saved = process.env.IDENTITY_INTERNAL_URL;
  const savedSettings = IDENTITY_SETTINGS.map((n) => process.env[n]);
  const dir = mkdtempSync(join(tmpdir(), "identity-"));
  for (const name of IDENTITY_SETTINGS) delete process.env[name];
  if (answer) {
    server = createServer((req, res) => {
      if (req.url === "/token") {
        let form = "";
        req.on("data", (chunk) => { form += chunk; });
        req.on("end", () => {
          seen.scopes.push(new URLSearchParams(form).get("scope") ?? "");
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ access_token: "unit-test-token", expires_in: 300 }));
        });
        return;
      }
      seen.authorization.push(req.headers.authorization ?? "");
      res.statusCode = answer.status;
      res.setHeader("content-type", "application/json");
      res.end(answer.body);
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    process.env.IDENTITY_INTERNAL_URL = base;
    if (identified) {
      writeFileSync(join(dir, "secret"), "unit-test-value");
      process.env.CONFIG_READ_TOKEN_URL = `${base}/token`;
      process.env.CONFIG_READ_CLIENT_ID = "svc-unit-test";
      process.env.CONFIG_READ_CLIENT_SECRET_FILE = join(dir, "secret");
    }
  } else {
    delete process.env.IDENTITY_INTERNAL_URL;
  }
  try {
    await fn();
  } finally {
    if (saved === undefined) delete process.env.IDENTITY_INTERNAL_URL;
    else process.env.IDENTITY_INTERNAL_URL = saved;
    IDENTITY_SETTINGS.forEach((name, i) => {
      if (savedSettings[i] === undefined) delete process.env[name];
      else process.env[name] = savedSettings[i];
    });
    rmSync(dir, { recursive: true, force: true });
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  }
}

const unavailable = (e: DomainError) => e.code === "PARTICIPATION_CONTEXT_UNAVAILABLE" && e.getStatus() === 503;

test("participation context: the real adapter refuses when identity gives no well-formed decision (TASK 14N)", async () => {
  // Not configured at all.
  await withIdentity(null, async () => {
    await assert.rejects(httpIdentityPort.participationContext(ACCOUNT), unavailable);
  });
  const good = { contractVersion: 1, partyId: ACCOUNT, partyType: "natural_person", organizer: { allowed: true, reasons: [] }, participant: { allowed: true, reasons: [] } };
  const answers: Array<[number, unknown]> = [
    [404, { message: "Not Found" }], // an account identity does not know, or an older identity-service
    [500, good],
    [403, good],
    [200, null],
    [200, {}],
    [401, good],
    [200, { ...good, contractVersion: 2 }],
    [200, { ...good, partyId: undefined }],
    [200, { ...good, partyId: "" }],
    [200, { ...good, partyId: null }], // allowed to act for nobody
    [200, { ...good, partyType: "organization" }],
    [200, { ...good, organizer: undefined }],
    [200, { ...good, participant: { allowed: "true", reasons: [] } }],
    [200, { ...good, organizer: { reasons: [] } }],
    // Without its reasons nobody can tell a party's own restriction from a marketplace that is not open.
    [200, { ...good, participant: { allowed: false } }],
    [200, { ...good, participant: { allowed: false, reasons: [] } }],
    [200, { ...good, participant: { allowed: false, reasons: "PARTICIPATION_NOT_ACTIVATED" } }],
    [200, { ...good, participant: { allowed: false, reasons: [null] } }],
  ];
  for (const [status, body] of answers) {
    await withIdentity({ status, body: JSON.stringify(body) }, async () => {
      await assert.rejects(httpIdentityPort.participationContext(ACCOUNT), unavailable, `${status} ${JSON.stringify(body)}`);
    });
  }
  await withIdentity({ status: 200, body: "<html>" }, async () => {
    await assert.rejects(httpIdentityPort.participationContext(ACCOUNT), unavailable);
  });
  // A well-formed refusal stays a refusal; only an explicit `true` allows.
  await withIdentity({ status: 200, body: JSON.stringify({ ...good, participant: { allowed: false, reasons: ["KYC_NOT_VERIFIED"] } }) }, async () => {
    const context = await httpIdentityPort.participationContext(ACCOUNT);
    assert.deepEqual([context.organizer.allowed, context.participant.allowed], [true, false]);
  });
  // An account without an established party is an answer, not an outage: it may read and nothing else.
  const refused = { allowed: false, reasons: ["IDENTITY_NOT_VERIFIED"] };
  await withIdentity({ status: 200, body: JSON.stringify({ ...good, partyId: null, organizer: refused, participant: refused }) }, async () => {
    const context = await httpIdentityPort.participationContext(ACCOUNT);
    assert.deepEqual([context.partyId, context.organizer.allowed, context.participant.allowed], [null, false, false]);
  });
  // D-362: a test account only when identity says exactly `true`; a missing field or the word as text is "no".
  for (const [stated, expected] of [[undefined, false], ["true", false], [1, false], [null, false], [false, false], [true, true]] as const) {
    await withIdentity({ status: 200, body: JSON.stringify({ ...good, ...(stated === undefined ? {} : { syntheticTest: stated }) }) }, async () => {
      assert.equal((await httpIdentityPort.participationContext(ACCOUNT)).syntheticTest, expected, String(stated));
    });
  }
  // The service proves itself with its own token for this API, and without its identity it does not ask.
  assert.deepEqual([...new Set(seen.scopes)], ["hamsu-participation-read"]);
  assert.deepEqual([...new Set(seen.authorization)], ["Bearer unit-test-token"]);
  const asked = seen.authorization.length;
  await withIdentity({ status: 200, body: JSON.stringify(good) }, async () => {
    await assert.rejects(httpIdentityPort.participationContext(ACCOUNT), unavailable);
  }, false);
  assert.equal(seen.authorization.length, asked);
});

test("start D-362: the service does not start with the Stage review setting on outside Stage, or with another word", () => {
  const root = join(__dirname, "..", "..");
  for (const env of [{ HAMSU_APP_ENV: "production", STAGE_OPPORTUNITY_REVIEW_ENABLED: "true" }, { HAMSU_APP_ENV: "stage", STAGE_OPPORTUNITY_REVIEW_ENABLED: "yes" }]) {
    // The refusal is the first thing the start does, so nothing is opened and the process ends by itself.
    const run = spawnSync(process.execPath, ["--require", "ts-node/register/transpile-only", "src/main.ts"], {
      cwd: root, env: { ...process.env, ...env }, encoding: "utf8", timeout: 120_000,
    });
    assert.notEqual(run.status, 0, JSON.stringify(env));
    assert.match(run.stderr, /STAGE_OPPORTUNITY_REVIEW_ENABLED may be true on Stage only/);
    assert.doesNotMatch(run.stdout, /listening/);
  }
});

test("documents: without a complete storage or scanner configuration nothing is stored or released (TASK 14N)", () => {
  const names = ["DOCUMENT_S3_ENDPOINT", "DOCUMENT_S3_BUCKET", "DOCUMENT_S3_ACCESS_KEY", "DOCUMENT_S3_SECRET_KEY", "DOCUMENT_S3_SECRET_KEY_FILE", "CLAMAV_HOST", "CLAMAV_PORT", "CLAMAV_MAX_SIGNATURE_AGE_HOURS"];
  const saved = Object.fromEntries(names.map((n) => [n, process.env[n]]));
  const complete: Record<string, string> = {
    DOCUMENT_S3_ENDPOINT: "http://storage.invalid:8333", DOCUMENT_S3_BUCKET: "market-documents",
    DOCUMENT_S3_ACCESS_KEY: "unit-test-access", DOCUMENT_S3_SECRET_KEY: "unit-test-value",
  };
  const refused = (e: DomainError) => e.code === "DOCUMENT_STORAGE_UNAVAILABLE" && e.getStatus() === 503;
  try {
    for (const name of names) delete process.env[name];
    setDocumentStorage(undefined);
    assert.throws(() => documentStorage(), refused);
    // Any single missing value, or a bucket name that is not a plain private bucket, is a refusal.
    for (const missing of Object.keys(complete)) {
      for (const [k, v] of Object.entries(complete)) process.env[k] = v;
      delete process.env[missing];
      setDocumentStorage(undefined);
      assert.throws(() => documentStorage(), refused, missing);
    }
    for (const [k, v] of Object.entries(complete)) process.env[k] = v;
    process.env.DOCUMENT_S3_BUCKET = "../public";
    setDocumentStorage(undefined);
    assert.throws(() => documentStorage(), refused);

    // The secret from a file: unreadable or empty refuses, and a later delivery is noticed without a restart.
    process.env.DOCUMENT_S3_BUCKET = "market-documents";
    const file = join(mkdtempSync(join(tmpdir(), "hamsu-files-")), "secret_key");
    process.env.DOCUMENT_S3_SECRET_KEY_FILE = file;
    setDocumentStorage(undefined);
    assert.throws(() => documentStorage(), refused);
    writeFileSync(file, "\n");
    assert.throws(() => documentStorage(), refused);
    writeFileSync(file, "unit-test-value\n");
    assert.ok(documentStorage());

    // No scanner host, or an unusable port: there is no scanner, so no file can receive a clean verdict.
    setDocumentScanner(undefined);
    assert.equal(documentScanner(), null);
    for (const port of ["0", "70000", "abc"]) {
      process.env.CLAMAV_HOST = "clamd.invalid";
      process.env.CLAMAV_PORT = port;
      setDocumentScanner(undefined);
      assert.equal(documentScanner(), null, port);
    }
    // A host and a port without a decided greatest age of the signatures: no scanner either. The age has no default.
    process.env.CLAMAV_PORT = "3310";
    for (const age of [undefined, "", "0", "-1", "abc"]) {
      if (age === undefined) delete process.env.CLAMAV_MAX_SIGNATURE_AGE_HOURS; else process.env.CLAMAV_MAX_SIGNATURE_AGE_HOURS = age;
      setDocumentScanner(undefined);
      assert.equal(documentScanner(), null, String(age));
    }
    process.env.CLAMAV_MAX_SIGNATURE_AGE_HOURS = "72";
    setDocumentScanner(undefined);
    assert.ok(documentScanner());
  } finally {
    for (const name of names) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
    setDocumentStorage(undefined);
    setDocumentScanner(undefined);
  }
});
