import assert from "node:assert/strict";
import { createServer, type Server } from "http";
import type { AddressInfo } from "net";
import { DomainError } from "../../src/infra/errors";
import { httpIdentityPort } from "../../src/infra/identity";
import { documentScanner, setDocumentScanner } from "../../src/documents/scanner";
import { documentStorage, setDocumentStorage } from "../../src/documents/storage";
import { test } from "../harness";

const ACCOUNT = "6f1c0c6e-0000-4000-8000-000000000001";

async function withIdentity(answer: { status: number; body: string } | null, fn: () => Promise<void>): Promise<void> {
  let server: Server | null = null;
  const saved = process.env.IDENTITY_INTERNAL_URL;
  if (answer) {
    server = createServer((_req, res) => {
      res.statusCode = answer.status;
      res.setHeader("content-type", "application/json");
      res.end(answer.body);
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    process.env.IDENTITY_INTERNAL_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  } else {
    delete process.env.IDENTITY_INTERNAL_URL;
  }
  try {
    await fn();
  } finally {
    if (saved === undefined) delete process.env.IDENTITY_INTERNAL_URL;
    else process.env.IDENTITY_INTERNAL_URL = saved;
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  }
}

const unavailable = (e: DomainError) => e.code === "PARTICIPATION_CONTEXT_UNAVAILABLE" && e.getStatus() === 503;

test("participation context: the real adapter refuses when identity gives no well-formed decision (TASK 14N)", async () => {
  // Not configured at all: this is the state of every deployment until identity serves the contract.
  await withIdentity(null, async () => {
    await assert.rejects(httpIdentityPort.participationContext(ACCOUNT), unavailable);
  });
  const good = { partyId: ACCOUNT, partyType: "natural_person", organizer: { allowed: true, reasons: [] }, participant: { allowed: true, reasons: [] } };
  const answers: Array<[number, unknown]> = [
    [404, { message: "Not Found" }], // the route identity-service has today
    [500, good],
    [403, good],
    [200, null],
    [200, {}],
    [200, { ...good, partyId: undefined }],
    [200, { ...good, partyType: "organization" }],
    [200, { ...good, organizer: undefined }],
    [200, { ...good, participant: { allowed: "true", reasons: [] } }],
    [200, { ...good, organizer: { reasons: [] } }],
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
});

test("documents: without a complete storage or scanner configuration nothing is stored or released (TASK 14N)", () => {
  const names = ["DOCUMENT_S3_ENDPOINT", "DOCUMENT_S3_BUCKET", "DOCUMENT_S3_ACCESS_KEY", "DOCUMENT_S3_SECRET_KEY", "CLAMAV_HOST", "CLAMAV_PORT"];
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

    // No scanner host, or an unusable port: there is no scanner, so no file can receive a clean verdict.
    setDocumentScanner(undefined);
    assert.equal(documentScanner(), null);
    for (const port of ["0", "70000", "abc"]) {
      process.env.CLAMAV_HOST = "clamd.invalid";
      process.env.CLAMAV_PORT = port;
      setDocumentScanner(undefined);
      assert.equal(documentScanner(), null, port);
    }
  } finally {
    for (const name of names) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
    setDocumentStorage(undefined);
    setDocumentScanner(undefined);
  }
});
