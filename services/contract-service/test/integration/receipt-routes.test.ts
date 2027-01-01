import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import type { AddressInfo } from "net";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { FileRefused, type ObjectStorage } from "@hamsu/shared";
import { AppModule } from "../../src/app.module";
import { useReceiptUploadParser } from "../../src/http/receipts.controller";
import { setCsrfSource } from "../../src/infra/csrf";
import { query, withTransaction } from "../../src/infra/db";
import { DomainError } from "../../src/infra/errors";
import { httpIdentityPort, setIdentityPort } from "../../src/infra/identity";
import { setReceiptScanner, setReceiptStorage } from "../../src/infra/receipt-storage";
import { setInvoiceReadPort, type InvoiceFacts } from "../../src/payment/payment-confirmation";
import { RECEIPTS_PER_INVOICE, submitReceipt } from "../../src/payment/payment-receipt";
import { setReceiptFileCheck } from "../../src/payment/receipt-upload";
import { test } from "../harness";

/**
 * The receipt routes over HTTP against PostgreSQL. Identity, the invoice owner, the file check,
 * the scanner and the store are test doubles: this proves the routes, their refusals and what
 * they record, not an operational receipt submission or a real payment.
 */
const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n", "latin1");
const count = async (table: string) => Number((await query<{ n: string }>(`SELECT count(*)::text AS n FROM ${table}`))[0].n);
async function fresh(): Promise<void> {
  // The payment tables refuse TRUNCATE. Only the test database is emptied, by its superuser.
  await withTransaction(async (db) => {
    await db.query("SET LOCAL session_replication_role = replica");
    await db.query("TRUNCATE receipt_rejection_reason_text_version, payment_receipt_review, payment_receipt, payment_confirmation_withdrawal, payment_confirmation, outbox_message, operator_token_use");
  });
}

/** Cookie `s=<name>` is a session of the account of that name; its party is set per test. */
const parties = new Map<string, string | null>();
const sessionName = (cookie?: string) => /(?:^|;\s*)s=([a-z0-9]+)/.exec(cookie ?? "")?.[1];
const invoices = new Map<string, InvoiceFacts>();
let invoiceSource: "up" | "down" = "up";
const stored = new Map<string, { bytes: Buffer; contentType: string }>();
const memory = {
  async put(key: string, bytes: Buffer, contentType: string) { stored.set(key, { bytes, contentType }); },
  async get(key: string) {
    const found = stored.get(key);
    if (!found) throw new Error("no such object");
    return found.bytes;
  },
} as unknown as ObjectStorage;

function invoice(liablePartyId: string, status = "issued"): string {
  const invoiceId = randomUUID();
  invoices.set(invoiceId, { invoiceId, allocationId: randomUUID(), liablePartyId, amount: "1250000", currency: "IRR", status });
  return invoiceId;
}

/** The accounts identity reports as listed test accounts. */
const listed = new Set<string>();
let app: NestExpressApplication | null = null;
let base = "";
async function start(): Promise<void> {
  setIdentityPort({
    async resolveSession(headers) {
      const name = sessionName(headers.cookie);
      if (!name || !parties.has(name)) throw new DomainError("UNAUTHORIZED", "Session required", 401);
      return { userAccountId: name };
    },
    async actingParty(userAccountId) { return parties.get(userAccountId) ?? null; },
    async acting(userAccountId) { return { partyId: parties.get(userAccountId) ?? null, syntheticTest: listed.has(userAccountId) }; },
  });
  setCsrfSource(async (cookie) => `csrf-${sessionName(cookie)}`);
  setInvoiceReadPort({
    async invoice(invoiceId) {
      if (invoiceSource === "down") throw new DomainError("INVOICE_SOURCE_UNAVAILABLE", "The invoice cannot be read from its owner", 503);
      return invoices.get(invoiceId) ?? null;
    },
  });
  setReceiptFileCheck(async (file) => {
    if (file.declaredType !== "application/pdf" || !file.filename.endsWith(".pdf") || !file.bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))) {
      throw new FileRefused("DOCUMENT_TYPE_NOT_ALLOWED");
    }
    return { bytes: file.bytes, contentType: "application/pdf" };
  });
  setReceiptStorage(memory);
  setReceiptScanner({ async scan(bytes) { return { clean: !bytes.includes("EICAR") }; } });
  process.env.PAYMENT_RECEIPT_ROUTES_ENABLED = "true";
  if (app) return;
  app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: false });
  useReceiptUploadParser(app);
  await app.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
}
async function stop(): Promise<void> {
  await app?.close();
  app = null;
  setIdentityPort(httpIdentityPort);
  setCsrfSource(null);
  setInvoiceReadPort(null);
  setReceiptFileCheck(null);
  setReceiptStorage(undefined);
  setReceiptScanner(undefined);
  delete process.env.PAYMENT_RECEIPT_ROUTES_ENABLED;
}

type Options = { method?: string; session?: string; csrf?: string | null; headers?: Record<string, string>; json?: unknown; file?: Buffer; type?: string; name?: string | null; key?: string };
async function call(path: string, o: Options = {}) {
  const method = o.method ?? (o.file || o.json !== undefined ? "POST" : "GET");
  const headers: Record<string, string> = { ...(o.headers ?? {}) };
  if (o.session) headers.cookie = `s=${o.session}`;
  if (o.session && method !== "GET" && o.csrf !== null) headers["x-hamsu-csrf"] = o.csrf ?? `csrf-${o.session}`;
  let body: string | Buffer | undefined;
  if (o.file) {
    headers["content-type"] = o.type ?? "application/pdf";
    headers["idempotency-key"] = o.key ?? randomUUID();
    if (o.name !== null) headers["x-file-name"] = encodeURIComponent(o.name ?? "رسید بانک.pdf");
    body = o.file;
  } else if (o.json !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(o.json);
  }
  const res = await fetch(base + path, { method, headers, body });
  const bytes = Buffer.from(await res.arrayBuffer());
  let parsed: Record<string, any> | null = null;
  try {
    parsed = JSON.parse(bytes.toString("utf8"));
  } catch {
    parsed = null;
  }
  return { status: res.status, headers: res.headers, body: parsed as Record<string, any>, bytes };
}
const receipts = (invoiceId: string) => `/api/v1/payments/invoices/${invoiceId}/receipts`;

test("receipt routes: closed until the switch is on; the payer sends a receipt only for an own open invoice, and it confirms nothing", async () => {
  await fresh();
  await start();
  try {
    stored.clear();
    const payer = randomUUID();
    parties.set("payer", payer);
    parties.set("other", randomUUID());
    parties.set("nobody", null);
    const own = invoice(payer);

    // Closed: nothing is read, whoever asks.
    delete process.env.PAYMENT_RECEIPT_ROUTES_ENABLED;
    for (const res of [await call(receipts(own), { session: "payer" }), await call(receipts(own), { session: "payer", file: PDF })]) {
      assert.deepEqual([res.status, res.body?.code], [503, "RECEIPT_ROUTES_NOT_AVAILABLE"]);
    }
    process.env.PAYMENT_RECEIPT_ROUTES_ENABLED = "TRUE";
    assert.equal((await call(receipts(own), { session: "payer" })).status, 503);
    process.env.PAYMENT_RECEIPT_ROUTES_ENABLED = "true";

    // No session, no CSRF token, another party, no party, an unknown invoice: nothing is stored.
    assert.equal((await call(receipts(own), { file: PDF })).status, 401);
    assert.deepEqual([(await call(receipts(own), { session: "payer", file: PDF, csrf: null })).body.code, (await call(receipts(own), { session: "payer", file: PDF, csrf: "csrf-other" })).body.code], ["CSRF_TOKEN_INVALID", "CSRF_TOKEN_INVALID"]);
    for (const [session, id] of [["other", own], ["nobody", own], ["payer", randomUUID()]] as const) {
      for (const res of [await call(receipts(id), { session, file: PDF }), await call(receipts(id), { session })]) {
        assert.deepEqual([res.status, res.body?.code], [404, "NOT_FOUND"], `${session} ${id === own}`);
      }
    }
    assert.equal((await call(receipts("x"), { session: "payer", file: PDF })).status, 400);
    assert.equal((await call(receipts(own), { session: "payer", file: PDF, key: "not-a-uuid" })).status, 400);
    // An invoice that is settled or voided takes no receipt.
    for (const status of ["settled", "voided"]) {
      const res = await call(receipts(invoice(payer, status)), { session: "payer", file: PDF });
      assert.deepEqual([res.status, res.body.code], [409, "INVOICE_NOT_OPEN"], status);
    }
    // The file: another type, a name that does not fit, an infected file.
    assert.deepEqual([(await call(receipts(own), { session: "payer", file: PDF, type: "image/png", name: "a.png" })).body.code, (await call(receipts(own), { session: "payer", file: PDF, name: "a.exe" })).body.code, (await call(receipts(own), { session: "payer", file: PDF, name: null })).body.code],
      ["DOCUMENT_TYPE_NOT_ALLOWED", "DOCUMENT_TYPE_NOT_ALLOWED", "DOCUMENT_TYPE_NOT_ALLOWED"]);
    const infected = await call(receipts(own), { session: "payer", file: Buffer.concat([PDF, Buffer.from("EICAR")]) });
    assert.deepEqual([infected.status, infected.body.code], [422, "DOCUMENT_INFECTED"]);
    // No scanner, no store, no answer of the invoice owner: refused, never "accepted unscanned".
    setReceiptScanner(null);
    assert.deepEqual([(await call(receipts(own), { session: "payer", file: PDF })).status, (await call(receipts(own), { session: "payer", file: PDF })).body.code], [503, "RECEIPT_SCAN_UNAVAILABLE"]);
    setReceiptScanner({ async scan() { throw new Error("down"); } });
    assert.equal((await call(receipts(own), { session: "payer", file: PDF })).body.code, "RECEIPT_SCAN_UNAVAILABLE");
    setReceiptScanner({ async scan(bytes) { return { clean: !bytes.includes("EICAR") }; } });
    setReceiptStorage(undefined);
    assert.deepEqual([(await call(receipts(own), { session: "payer", file: PDF })).status, (await call(receipts(own), { session: "payer", file: PDF })).body.code], [503, "RECEIPT_STORAGE_UNAVAILABLE"]);
    setReceiptStorage(memory);
    invoiceSource = "down";
    for (const res of [await call(receipts(own), { session: "payer", file: PDF }), await call(receipts(own), { session: "payer" })]) {
      assert.deepEqual([res.status, res.body.code], [503, "INVOICE_SOURCE_UNAVAILABLE"]);
    }
    invoiceSource = "up";
    // What the request states is checked before the file is kept.
    for (const reference of ["a%00b", "x".repeat(101), "%0A"]) {
      const res = await call(receipts(own), { session: "payer", file: PDF, headers: { "x-transaction-reference": reference } });
      assert.deepEqual([res.status, res.body.code], [400, "VALIDATION_FAILED"], reference);
    }
    assert.deepEqual([await count("payment_receipt"), stored.size], [0, 0]);

    // The receipt: stored once under a key that names its content, and answered as the payer reads it.
    const key = randomUUID();
    const sent = await call(receipts(own), { session: "payer", file: PDF, key, headers: { "x-transaction-reference": encodeURIComponent(" TRX-77 ") } });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    assert.deepEqual(Object.keys(sent.body).sort(), ["invoiceId", "receiptId", "rejectionReason", "reviewStatus", "transactionReference", "uploadedAt"]);
    assert.deepEqual([sent.body.invoiceId, sent.body.transactionReference, sent.body.reviewStatus, sent.body.rejectionReason, sent.headers.get("cache-control")], [own, "TRX-77", "uploaded", null, "no-store"]);
    const [row] = await query<{ object_key: string; uploader_party_id: string; content_type: string; size_bytes: string }>("SELECT object_key, uploader_party_id, content_type, size_bytes::text FROM payment_receipt");
    assert.deepEqual([row.uploader_party_id, row.content_type, row.size_bytes, stored.get(row.object_key)?.bytes.equals(PDF)], [payer, "application/pdf", String(PDF.length), true]);
    assert.ok(row.object_key.startsWith(`receipts/${own}/${key}-`));

    // A retry answers the first record; the same key with another file is refused and replaces nothing.
    const again = await call(receipts(own), { session: "payer", file: PDF, key, headers: { "x-transaction-reference": "TRX-77" } });
    assert.deepEqual([again.status, again.body.receiptId], [201, sent.body.receiptId]);
    // The same key stating another reference, or none, is another request too.
    const unstated = await call(receipts(own), { session: "payer", file: PDF, key });
    assert.deepEqual([unstated.status, unstated.body.code], [409, "REQUEST_ID_REUSED"]);
    const changed = await call(receipts(own), { session: "payer", file: Buffer.concat([PDF, Buffer.from("\n")]), key, headers: { "x-transaction-reference": "TRX-77" } });
    assert.deepEqual([changed.status, changed.body.code], [409, "REQUEST_ID_REUSED"]);
    assert.deepEqual([await count("payment_receipt"), stored.size, stored.get(row.object_key)?.bytes.equals(PDF)], [1, 1, true]);
    // The repeated request is answered with its first record also after the invoice closed; a new one is refused then.
    invoices.get(own)!.status = "settled";
    assert.deepEqual([(await call(receipts(own), { session: "payer", file: PDF, key, headers: { "x-transaction-reference": "TRX-77" } })).body.receiptId, (await call(receipts(own), { session: "payer", file: PDF })).body.code], [sent.body.receiptId, "INVOICE_NOT_OPEN"]);
    invoices.get(own)!.status = "issued";
    // A second receipt of the same invoice, with the same reference, is accepted (D-300 item 2).
    assert.equal((await call(receipts(own), { session: "payer", file: PDF, headers: { "x-transaction-reference": "TRX-77" } })).status, 201);

    const list = await call(receipts(own), { session: "payer" });
    assert.deepEqual([list.status, list.body.invoiceId, list.body.receipts.length, list.body.upload], [200, own, 2, { open: true, reason: null }]);
    // The owner stated no deadline and no test mark for this invoice: none is invented.
    assert.deepEqual([list.body.syntheticTest, list.body.dueAt, list.body.restrictionPaused], [false, null, null]);
    Object.assign(invoices.get(own)!, { syntheticTest: true, dueAt: "2027-03-13T08:30:00.000Z", restrictionPaused: false });
    const marked = await call(receipts(own), { session: "payer" });
    assert.deepEqual([marked.body.syntheticTest, marked.body.dueAt, marked.body.restrictionPaused], [true, "2027-03-13T08:30:00.000Z", false]);
    assert.deepEqual(Object.keys(marked.body).sort(), ["dueAt", "feeAccount", "invoiceId", "receipts", "restrictionPaused", "syntheticTest", "upload"]);
    assert.equal(marked.body.feeAccount, null);
    Object.assign(invoices.get(own)!, { feeAccountText: { text: "TEST ONLY: no real account. Invented text.", test: true } });
    assert.deepEqual((await call(receipts(own), { session: "payer" })).body.feeAccount, { text: "TEST ONLY: no real account. Invented text.", test: true });
    // The page learns before the form whether sending is possible.
    assert.deepEqual((await call(receipts(invoice(payer, "settled")), { session: "payer" })).body.upload, { open: false, reason: "invoice_closed" });
    setReceiptScanner(null);
    assert.deepEqual((await call(receipts(own), { session: "payer" })).body.upload, { open: false, reason: "not_available" });
    setReceiptScanner({ async scan(bytes) { return { clean: !bytes.includes("EICAR") }; } });
    assert.equal(/objectKey|object_key|reviewNote|reviewedBy|uploaderPartyId|receipts\//.test(JSON.stringify(list.body)), false);
    // Evidence only: no confirmation, no event.
    assert.deepEqual([await count("payment_confirmation"), await count("outbox_message WHERE event_type LIKE 'payment.%'")], [0, 0]);

    // The technical limit of receipts per invoice: the next one is refused before its file is kept, a repeated one is still answered.
    const full = invoice(payer);
    const lastKey = randomUUID();
    for (let i = 1; i < RECEIPTS_PER_INVOICE; i++) await submitReceipt({ requestId: randomUUID(), invoiceId: full, uploaderPartyId: payer, objectKey: `receipts/${full}/seed-${i}` });
    assert.equal((await call(receipts(full), { session: "payer", file: PDF, key: lastKey })).status, 201);
    const before = stored.size;
    const over = await call(receipts(full), { session: "payer", file: PDF });
    assert.deepEqual([over.status, over.body.code, stored.size], [409, "RECEIPT_LIMIT_REACHED", before]);
    assert.equal((await call(receipts(full), { session: "payer", file: PDF, key: lastKey })).status, 201);
    const fullList = await call(receipts(full), { session: "payer" });
    assert.deepEqual([fullList.body.receipts.length, fullList.body.upload], [RECEIPTS_PER_INVOICE, { open: false, reason: "limit_reached" }]);
  } finally {
    await stop();
  }
});

test("receipt routes D-362: where only test accounts may act, the payer's own upload is refused unless the account is listed now; reads stay", async () => {
  await fresh();
  await start();
  const environment = process.env.HAMSU_APP_ENV;
  const routes = process.env.PAYMENT_RECEIPT_ROUTES_ENABLED;
  try {
    stored.clear();
    listed.clear();
    const payer = randomUUID();
    parties.set("payer", payer);
    parties.set("other", randomUUID());
    const own = invoice(payer);
    process.env.PAYMENT_RECEIPT_ROUTES_ENABLED = "true";
    // Stage, an environment without a name and one with an unknown name: the same rule.
    for (const name of ["stage", undefined, "other"]) {
      if (name === undefined) delete process.env.HAMSU_APP_ENV; else process.env.HAMSU_APP_ENV = name;
      const refused = await call(receipts(own), { session: "payer", file: PDF });
      assert.deepEqual([refused.status, refused.body.code], [403, "SYNTHETIC_ACCOUNT_REQUIRED"], String(name));
      // Another party learns nothing from the refusal, and the payer still reads.
      assert.equal((await call(receipts(own), { session: "other", file: PDF })).status, 404);
      const list = await call(receipts(own), { session: "payer" });
      assert.deepEqual([list.status, list.body.upload], [200, { open: false, reason: "not_available" }], String(name));
    }
    assert.deepEqual([await count("payment_receipt"), stored.size], [0, 0]);
    process.env.HAMSU_APP_ENV = "stage";
    listed.add("payer");
    assert.deepEqual((await call(receipts(own), { session: "payer" })).body.upload, { open: true, reason: null });
    assert.equal((await call(receipts(own), { session: "payer", file: PDF })).status, 201);
    // The listing ended: the next upload is refused.
    listed.delete("payer");
    assert.equal((await call(receipts(own), { session: "payer", file: PDF })).body.code, "SYNTHETIC_ACCOUNT_REQUIRED");
    assert.deepEqual([await count("payment_receipt"), stored.size], [1, 1]);
    // Where the environment's own gates decide, this rule adds nothing.
    process.env.HAMSU_APP_ENV = "production";
    assert.equal((await call(receipts(own), { session: "payer", file: PDF })).status, 201);
  } finally {
    if (environment === undefined) delete process.env.HAMSU_APP_ENV; else process.env.HAMSU_APP_ENV = environment;
    if (routes === undefined) delete process.env.PAYMENT_RECEIPT_ROUTES_ENABLED; else process.env.PAYMENT_RECEIPT_ROUTES_ENABLED = routes;
    await stop();
  }
});

test("identity adapter D-362: a test account only when identity says exactly true; a missing field or the word as text is no", async () => {
  const { serviceTokens } = await import("../../src/infra/service-token");
  const tokens = serviceTokens as unknown as { get: (scope: string) => Promise<string> };
  const [get, fetched, url] = [tokens.get, globalThis.fetch, process.env.IDENTITY_INTERNAL_URL];
  const party = randomUUID();
  let answer: Record<string, unknown> = {};
  try {
    tokens.get = async () => "unit-test-token";
    process.env.IDENTITY_INTERNAL_URL = "http://identity.invalid";
    globalThis.fetch = (async () => new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch;
    for (const [stated, expected] of [[undefined, false], ["true", false], [1, false], [null, false], [false, false], [true, true]] as const) {
      answer = { contractVersion: 1, partyId: party, ...(stated === undefined ? {} : { syntheticTest: stated }) };
      assert.deepEqual(await httpIdentityPort.acting("account-1"), { partyId: party, syntheticTest: expected }, String(stated));
      assert.equal(await httpIdentityPort.actingParty("account-1"), party);
    }
    answer = { contractVersion: 1, partyId: null, syntheticTest: true };
    assert.deepEqual(await httpIdentityPort.acting("account-1"), { partyId: null, syntheticTest: true });
  } finally {
    tokens.get = get;
    globalThis.fetch = fetched;
    if (url === undefined) delete process.env.IDENTITY_INTERNAL_URL; else process.env.IDENTITY_INTERNAL_URL = url;
  }
});

test("invoice read adapter: the test mark and the deadline are taken as the owner states them; absent they are no and none, and a wrong value is no answer", async () => {
  const { serviceTokens } = await import("../../src/infra/service-token");
  const { httpInvoiceRead } = await import("../../src/infra/invoice-read");
  const tokens = serviceTokens as unknown as { get: (scope: string) => Promise<string> };
  const [get, fetched, url] = [tokens.get, globalThis.fetch, process.env.COMPETITION_INTERNAL_URL];
  const id = randomUUID();
  const six = { invoice_id: id, allocation_id: randomUUID(), liable_party_id: randomUUID(), amount: "1300", currency: "IRR", status: "issued" };
  let answer: Record<string, unknown> = six;
  try {
    tokens.get = async () => "unit-test-token";
    process.env.COMPETITION_INTERNAL_URL = "http://competition.invalid";
    globalThis.fetch = (async () => new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch;
    const read = async () => { const f = await httpInvoiceRead.invoice(id); return [f?.syntheticTest, f?.dueAt, f?.restrictionPaused]; };
    // An owner of an earlier release states none of the three.
    assert.deepEqual(await read(), [false, null, null]);
    answer = { ...six, synthetic_test: true, due_at: "2027-03-13T12:00:00+03:30", restriction_paused: false };
    assert.deepEqual(await read(), [true, "2027-03-13T08:30:00.000Z", false]);
    answer = { ...six, synthetic_test: false, due_at: null, restriction_paused: true };
    assert.deepEqual(await read(), [false, null, true]);
    answer = { ...six, synthetic_test: false, due_at: null, restriction_paused: null };
    assert.deepEqual(await read(), [false, null, null]);
    answer = { ...six, invoice_number: "INV-1405-000007" };
    assert.equal((await httpInvoiceRead.invoice(id))?.invoiceNumber, "INV-1405-000007");
    answer = { ...six, fee_account_text: { text: "TEST ONLY: invented text", test: true, other: 1 } };
    assert.deepEqual((await httpInvoiceRead.invoice(id))?.feeAccountText, { text: "TEST ONLY: invented text", test: true });
    answer = { ...six, fee_account_text: null };
    assert.equal((await httpInvoiceRead.invoice(id))?.feeAccountText, null);
    for (const wrong of [{ fee_account_text: "x" }, { fee_account_text: { text: "", test: true } }, { fee_account_text: { text: "x" } }, { fee_account_text: { text: "x", test: "yes" } }, { invoice_number: "7" }, { invoice_number: 7 }, { synthetic_test: "true" }, { synthetic_test: 1 }, { synthetic_test: null }, { due_at: "soon" }, { due_at: 7 }, { restriction_paused: "no" }]) {
      answer = { ...six, ...wrong };
      await assert.rejects(httpInvoiceRead.invoice(id), undefined, JSON.stringify(wrong));
    }
  } finally {
    tokens.get = get;
    globalThis.fetch = fetched;
    if (url === undefined) delete process.env.COMPETITION_INTERNAL_URL; else process.env.COMPETITION_INTERNAL_URL = url;
  }
});

test("party test standing adapter D-362: only an answer of the contract is read; anything else is no answer, never 'listed'", async () => {
  const { serviceTokens } = await import("../../src/infra/service-token");
  const { httpPartyTestStandingPort } = await import("../../src/infra/party-test-standing-port");
  const tokens = serviceTokens as unknown as { get: (scope: string) => Promise<string>; forget: (scope: string) => void };
  const [get, forget, fetched, url] = [tokens.get, tokens.forget, globalThis.fetch, process.env.IDENTITY_INTERNAL_URL];
  const party = randomUUID();
  const listed = { contractVersion: 1, partyId: party, syntheticTest: true };
  let answer: { status: number; body: unknown } | "down" = { status: 200, body: listed };
  const seen: Array<[string, string | null]> = [];
  const forgotten: string[] = [];
  const unreadable = /cannot be read/;
  try {
    tokens.get = async (scope) => `token-for-${scope}`;
    tokens.forget = (scope) => void forgotten.push(scope);
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      seen.push([String(input), new Headers(init?.headers).get("authorization")]);
      if (answer === "down") throw new Error("connection refused");
      return new Response(typeof answer.body === "string" ? answer.body : JSON.stringify(answer.body), { status: answer.status, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    // No address of identity: no answer, and no call.
    delete process.env.IDENTITY_INTERNAL_URL;
    await assert.rejects(httpPartyTestStandingPort.isTestParty(party), unreadable);
    assert.equal(seen.length, 0);
    process.env.IDENTITY_INTERNAL_URL = "http://identity.invalid";
    assert.equal(await httpPartyTestStandingPort.isTestParty(party), true);
    assert.deepEqual(seen, [[`http://identity.invalid/internal/identity/party-test-standing/${party}`, "Bearer token-for-hamsu-participation-read"]]);
    // Identity answers the id in lower case whatever the caller wrote.
    assert.equal(await httpPartyTestStandingPort.isTestParty(party.toUpperCase()), true);
    answer = { status: 200, body: { ...listed, syntheticTest: false } };
    assert.equal(await httpPartyTestStandingPort.isTestParty(party), false);
    const noAnswers: Array<{ status: number; body: unknown } | "down"> = [
      "down",
      // Another status, also with a body that would be an answer.
      { status: 404, body: listed }, { status: 403, body: listed }, { status: 500, body: listed }, { status: 503, body: listed }, { status: 201, body: listed },
      // Not the contract.
      { status: 200, body: "not json" }, { status: 200, body: "null" }, { status: 200, body: {} },
      { status: 200, body: { ...listed, contractVersion: 2 } }, { status: 200, body: { ...listed, contractVersion: "1" } }, { status: 200, body: { partyId: party, syntheticTest: true } },
      { status: 200, body: { ...listed, partyId: randomUUID() } }, { status: 200, body: { ...listed, partyId: 7 } }, { status: 200, body: { contractVersion: 1, syntheticTest: true } },
      // No exact boolean.
      { status: 200, body: { contractVersion: 1, partyId: party } }, { status: 200, body: { ...listed, syntheticTest: "true" } },
      { status: 200, body: { ...listed, syntheticTest: 1 } }, { status: 200, body: { ...listed, syntheticTest: null } },
    ];
    for (const next of noAnswers) {
      answer = next;
      await assert.rejects(httpPartyTestStandingPort.isTestParty(party), unreadable, JSON.stringify(next));
    }
    assert.deepEqual(forgotten, []);
    // 401: no answer, and the token is forgotten so that the next call asks for a new one.
    answer = { status: 401, body: listed };
    await assert.rejects(httpPartyTestStandingPort.isTestParty(party), unreadable);
    assert.deepEqual(forgotten, ["hamsu-participation-read"]);
    // No token: no answer, and identity is not called.
    const calls = seen.length;
    tokens.get = async () => { throw new Error("no token"); };
    await assert.rejects(httpPartyTestStandingPort.isTestParty(party), unreadable);
    assert.equal(seen.length, calls);
  } finally {
    tokens.get = get;
    tokens.forget = forget;
    globalThis.fetch = fetched;
    if (url === undefined) delete process.env.IDENTITY_INTERNAL_URL; else process.env.IDENTITY_INTERNAL_URL = url;
  }
});

test("receipt routes: the Admin commands need both tokens of their own audience and the exact permission; review and confirmation record the operator of the token", async () => {
  await fresh();
  await start();
  const { adminRealm } = require("../../../../packages/shared/test/admin-tokens.cjs");
  const aud = "hamsu-contract-command";
  const client = "hamsu-admin-contract-command";
  const realm = adminRealm({ audience: aud, clientId: client });
  // The reads have their own audience and client; the realm double signs both with one key.
  const readAud = "hamsu-contract-finance-read";
  const readClient = "hamsu-admin-contract-finance-read";
  const reads = (permission?: string, operator: object = {}): Record<string, string> => ({
    authorization: `Bearer ${realm.service({ aud: readAud, azp: readClient, client_id: readClient, preferred_username: `service-account-${readClient}` })}`,
    "x-admin-operator-token": realm.operator({ aud: readAud, ...operator }), ...(permission ? { "x-admin-permission": permission } : {}),
  });
  const NAMES = ["ADMIN_OIDC_ISSUER", "ADMIN_PANEL_CLIENT_ID", "ADMIN_SIGNING_KEYS_FILE", "CONTRACT_COMMAND_AUDIENCE", "CONTRACT_COMMAND_CLIENT_ID",
    "CONTRACT_FINANCE_READ_AUDIENCE", "CONTRACT_FINANCE_READ_CLIENT_ID"];
  const saved = NAMES.map((name) => [name, process.env[name]] as const);
  const BASE = "/internal/finance/payments";
  try {
    stored.clear();
    const payer = randomUUID();
    parties.set("payer", payer);
    const own = invoice(payer);
    const first = (await call(receipts(own), { session: "payer", file: PDF, headers: { "x-transaction-reference": "TRX-1" } })).body.receiptId as string;
    const second = (await call(receipts(own), { session: "payer", file: PDF, headers: { "x-transaction-reference": "TRX-1" } })).body.receiptId as string;
    const list = `${BASE}/invoices/${own}/receipts`;
    const review = (id: string) => `${BASE}/receipts/${id}/review`;
    const confirmation = `${BASE}/invoices/${own}/confirmation`;

    // Not configured: closed for everyone.
    for (const name of NAMES) delete process.env[name];
    const closed = await call(list, { headers: reads("invoice:view") });
    assert.deepEqual([closed.status, closed.body?.code], [503, "ADMIN_COMMAND_UNCONFIGURED"]);
    // One audience for reads and commands is refused as a whole.
    Object.assign(process.env, realm.environment, { CONTRACT_COMMAND_AUDIENCE: aud, CONTRACT_COMMAND_CLIENT_ID: client, CONTRACT_FINANCE_READ_AUDIENCE: aud, CONTRACT_FINANCE_READ_CLIENT_ID: client });
    for (const res of [await call(list, { headers: realm.headers("invoice:view") }), await call(`${BASE}/receipts/${first}/review`, { headers: realm.headers("payment:confirm"), json: { to: "under_review", expectedStatus: "uploaded" } })]) {
      assert.deepEqual([res.status, res.body?.code], [503, "ADMIN_COMMAND_UNCONFIGURED"]);
    }
    Object.assign(process.env, { CONTRACT_FINANCE_READ_AUDIENCE: readAud, CONTRACT_FINANCE_READ_CLIENT_ID: readClient });
    // A token of the commands opens no read, and a token of the reads no command.
    assert.equal((await call(list, { headers: realm.headers("invoice:view") })).status, 401);
    assert.equal((await call(`${BASE}/receipts/${first}/review`, { headers: reads("payment:confirm"), json: { to: "under_review", expectedStatus: "uploaded" } })).status, 401);
    // The comparison of one invoice with its payment record is a read under invoice:view and nothing else.
    const paymentState = `${BASE}/invoices/${own}/payment-state`;
    assert.equal((await call(paymentState, { headers: realm.headers("invoice:view") })).status, 401);
    for (const permission of [undefined, "payment:confirm", "*", "super_admin"]) {
      assert.equal((await call(paymentState, { headers: reads(permission) })).status, 403, String(permission));
    }
    const compared = await call(paymentState, { headers: reads("invoice:view") });
    assert.equal(compared.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(Object.keys(compared.body.invoice).sort(), ["amount", "currency", "dueAt", "number", "status", "syntheticTest"]);
    assert.deepEqual([compared.status, compared.body.invoiceId, compared.body.confirmations, compared.body.confirmationInForce, compared.body.state], [200, own, [], false, "consistent"]);
    assert.equal((await call(`${BASE}/invoices/${randomUUID()}/payment-state`, { headers: reads("invoice:view") })).status, 404);
    assert.equal((await call(`${BASE}/invoices/not-an-id/payment-state`, { headers: reads("invoice:view") })).status, 400);

    // No token, a Main session, a token of another audience or client, another or no permission, the Super Admin role stated.
    const SUPER = { realm_access: { roles: ["super_admin"] } };
    const market = { aud: "hamsu-marketplace-command" };
    assert.equal((await call(list)).status, 401);
    assert.equal((await call(list, { session: "payer" })).status, 401);
    assert.equal((await call(list, { headers: { authorization: `Bearer ${realm.service(market)}`, "x-admin-operator-token": realm.operator(market), "x-admin-permission": "invoice:view" } })).status, 401);
    assert.equal((await call(list, { headers: { authorization: `Bearer ${realm.service({ aud: readAud, azp: "hamsu-admin-market-command", client_id: "hamsu-admin-market-command" })}`, "x-admin-operator-token": realm.operator({ aud: readAud }), "x-admin-permission": "invoice:view" } })).status, 403);
    for (const permission of [undefined, "payment:confirm", "payment:view", "super_admin", "*"]) {
      const res = await call(list, { headers: reads(permission, SUPER) });
      assert.deepEqual([res.status, res.body.code], [403, "PERMISSION_KEY_NOT_APPROVED"], String(permission));
    }
    for (const permission of [undefined, "invoice:view", "payment:review", "payment_correction:view", "super_admin"]) {
      for (const [path, json] of [[review(first), { to: "under_review", expectedStatus: "uploaded" }], [confirmation, { requestId: randomUUID(), evidenceReference: "E-1", paidAt: new Date(Date.now() - 60_000).toISOString() }]] as const) {
        const res = await call(path, { headers: realm.headers(permission, SUPER), json });
        assert.deepEqual([res.status, res.body.code], [403, "PERMISSION_KEY_NOT_APPROVED"], `${path} ${permission}`);
      }
    }
    assert.deepEqual([await count("payment_receipt_review"), await count("payment_confirmation")], [0, 0]);

    // The reviewer's read: the record with the repeated reference flagged, and the file as a download.
    const read = await call(list, { headers: reads("invoice:view") });
    assert.equal(read.status, 200, JSON.stringify(read.body));
    assert.deepEqual(read.body.receipts.map((r: Record<string, unknown>) => [r.receiptId, r.sameReferenceCount, r.uploaderPartyId, r.contentType, r.sizeBytes]),
      [[first, 1, payer, "application/pdf", PDF.length], [second, 1, payer, "application/pdf", PDF.length]]);
    // The storage key never leaves the service.
    assert.equal(/objectKey|receipts\//.test(JSON.stringify(read.body)), false);
    assert.deepEqual(read.body.rejectionReasonTexts, {});
    // The work list: the receipts of one status over all invoices, oldest first, without party, file or note.
    const queue = `${BASE}/receipts`;
    const waiting = await call(queue, { headers: reads("invoice:view") });
    assert.deepEqual([waiting.status, waiting.body.nextAfter, waiting.body.items.map((i: Record<string, unknown>) => [i.receiptId, i.invoiceId, i.reviewStatus, i.sameReferenceCount])],
      [200, null, [[first, own, "uploaded", 1], [second, own, "uploaded", 1]]]);
    assert.deepEqual(Object.keys(waiting.body.items[0]).sort(), ["invoiceId", "receiptId", "reviewStatus", "sameReferenceCount", "transactionReference", "uploadedAt"]);
    assert.deepEqual((await call(`${queue}?after=${first}`, { headers: reads("invoice:view") })).body.items.map((i: Record<string, unknown>) => i.receiptId), [second]);
    assert.deepEqual((await call(`${queue}?reviewStatus=rejected`, { headers: reads("invoice:view") })).body.items, []);
    assert.equal((await call(`${queue}?reviewStatus=paid`, { headers: reads("invoice:view") })).status, 400);
    assert.equal((await call(`${queue}?after=${randomUUID()}`, { headers: reads("invoice:view") })).status, 400);
    assert.equal((await call(queue, { headers: reads("payment:confirm") })).status, 403);
    const file = await call(`${BASE}/receipts/${first}/content`, { headers: reads("invoice:view") });
    assert.deepEqual([file.status, file.bytes.equals(PDF), file.headers.get("content-type"), file.headers.get("x-content-type-options"), file.headers.get("cache-control")],
      [200, true, "application/pdf", "nosniff", "private, no-store"]);
    assert.ok(/^attachment; filename="receipt-[0-9a-f]{8}\.pdf"$/.test(file.headers.get("content-disposition") ?? ""));
    assert.equal((await call(`${BASE}/receipts/${randomUUID()}/content`, { headers: reads("invoice:view") })).status, 404);
    assert.equal((await call(`${BASE}/receipts/${first}/content`, { headers: reads("payment:confirm") })).status, 403);

    // The review: the operator is the subject of the token; an operator token works once.
    const once = realm.headers("payment:confirm");
    const taken = await call(review(first), { headers: once, json: { to: "under_review", expectedStatus: "uploaded", note: "checking the bank statement" } });
    assert.deepEqual([taken.status, taken.body], [200, { receiptId: first, reviewStatus: "under_review" }]);
    const replayed = await call(review(first), { headers: once, json: { to: "accepted_for_confirmation", expectedStatus: "under_review" } });
    assert.deepEqual([replayed.status, replayed.body.code], [409, "OPERATOR_TOKEN_REPLAYED"]);
    // A rejection states a standard reason for the payer and a note that stays inside.
    const bad: Array<[Record<string, unknown>, string]> = [
      [{ to: "rejected", expectedStatus: "under_review", note: "no such transfer" }, "VALIDATION_FAILED"],
      [{ to: "rejected", expectedStatus: "under_review", note: "no such transfer", reasonCode: "because" }, "VALIDATION_FAILED"],
      [{ to: "rejected", expectedStatus: "under_review", reasonCode: "payment_not_found" }, "VALIDATION_FAILED"],
      [{ to: "accepted_for_confirmation", expectedStatus: "under_review", reasonCode: "other" }, "VALIDATION_FAILED"],
      [{ to: "settled", expectedStatus: "under_review" }, "VALIDATION_FAILED"],
      [{ to: "rejected", expectedStatus: "uploaded", note: "no such transfer", reasonCode: "payment_not_found" }, "RECEIPT_REVIEW_CHANGED"],
    ];
    for (const [json, code] of bad) {
      assert.equal((await call(review(first), { headers: realm.headers("payment:confirm"), json })).body.code, code, JSON.stringify(json));
    }
    const rejected = await call(review(first), { headers: realm.headers("payment:confirm", { actorId: "someone-else" }), json: { to: "rejected", expectedStatus: "under_review", note: "no such transfer in the statement of account 12", reasonCode: "payment_not_found", actorId: "someone-else" } });
    assert.deepEqual([rejected.status, rejected.body.reviewStatus], [200, "rejected"]);
    assert.deepEqual(await query("SELECT to_status, actor_id, client_id, rejection_reason_code FROM payment_receipt_review ORDER BY reviewed_at, to_status DESC"), [
      { to_status: "under_review", actor_id: "operator-7", client_id: client, rejection_reason_code: null },
      { to_status: "rejected", actor_id: "operator-7", client_id: client, rejection_reason_code: "payment_not_found" },
    ]);
    assert.equal((await call(review(first), { headers: realm.headers("payment:confirm"), json: { to: "accepted_for_confirmation", expectedStatus: "rejected" } })).body.code, "RECEIPT_REVIEW_FINAL");
    // The payer reads the standard reason and nothing of the note or the reviewer.
    const mine = await call(receipts(own), { session: "payer" });
    assert.deepEqual(mine.body.receipts.map((r: Record<string, unknown>) => [r.receiptId, r.reviewStatus, r.rejectionReason]), [[first, "rejected", "payment_not_found"], [second, "uploaded", null]]);
    assert.equal(/statement|operator-7|reviewNote/.test(JSON.stringify(mine.body)), false);
    // No text was entered for the reason: the page shows its own. An entered one is read per language.
    assert.deepEqual(mine.body.receipts.map((r: Record<string, unknown>) => r.rejectionReasonText), [null, null]);
    const TEXTS = `${BASE}/rejection-reason-texts`;
    const superRead = reads(undefined, SUPER);
    // Super Admin only: a permission stated in a header opens nothing, with either key.
    for (const headers of [reads("invoice:view"), reads("payment:confirm"), reads()]) {
      const refused = await call(TEXTS, { headers });
      assert.deepEqual([refused.status, refused.body.code], [403, "SUPER_ADMIN_ONLY"]);
    }
    for (const permission of ["payment:confirm", undefined]) {
      const refused = await call(`${TEXTS}/payment_not_found`, { method: "PUT", headers: realm.headers(permission), json: { fa: "x", en: null, expectedVersionNo: null } });
      assert.deepEqual([refused.status, refused.body.code], [403, "SUPER_ADMIN_ONLY"]);
    }
    // No token; a token of the other audience on each route.
    assert.equal((await call(TEXTS, { session: "payer" })).status, 401);
    assert.equal((await call(TEXTS, { headers: realm.headers(undefined, SUPER) })).status, 401);
    assert.equal((await call(`${TEXTS}/payment_not_found`, { method: "PUT", headers: superRead, json: { fa: "x", en: null, expectedVersionNo: null } })).status, 401);
    const empty = await call(TEXTS, { headers: superRead });
    assert.deepEqual([empty.status, empty.body.items.map((i: { code: string; inForce: unknown }) => [i.code, i.inForce])],
      [200, [["unreadable", null], ["wrong_invoice", null], ["amount_mismatch", null], ["payment_not_found", null], ["duplicate", null], ["other", null]]]);
    const put = (code: string, json: object) => call(`${TEXTS}/${code}`, { method: "PUT", headers: realm.headers(undefined, SUPER), json });
    const codes: string[] = [];
    for (const [code, json] of [["no_such_reason", { fa: "x", en: null, expectedVersionNo: null }], ["payment_not_found", { fa: "", en: null, expectedVersionNo: null }],
      ["payment_not_found", { fa: "x".repeat(501), en: null, expectedVersionNo: null }], ["payment_not_found", { fa: "x", en: "12\u202e34", expectedVersionNo: null }], ["payment_not_found", { fa: "12\u00ad34", en: null, expectedVersionNo: null }], ["payment_not_found", { fa: "12\u061c34", en: null, expectedVersionNo: null }], ["payment_not_found", { fa: "x", en: null }],
      ["payment_not_found", { fa: "x", en: null, expectedVersionNo: 4 }]] as Array<[string, object]>) codes.push((await put(code, json)).body.code);
    assert.deepEqual(codes, ["VALIDATION_FAILED", "REASON_TEXT_INVALID", "REASON_TEXT_INVALID", "REASON_TEXT_INVALID", "REASON_TEXT_INVALID", "REASON_TEXT_INVALID", "VALIDATION_FAILED", "REASON_TEXT_CHANGED"]);
    assert.equal((await query<{ n: string }>("SELECT count(*)::text AS n FROM receipt_rejection_reason_text_version"))[0].n, "0");
    // Invented test wording only.
    const entered = await put("payment_not_found", { fa: "  متن آزمایشی دلیل  ", en: null, expectedVersionNo: null });
    assert.deepEqual([entered.status, entered.body.versionNo, entered.body.fa, entered.body.en, entered.body.enteredBy], [200, 1, "متن آزمایشی دلیل", null, "operator-7"]);
    const shown = await call(receipts(own), { session: "payer" });
    assert.deepEqual(shown.body.receipts.map((r: Record<string, unknown>) => r.rejectionReasonText), [{ fa: "متن آزمایشی دلیل", en: null }, null]);
    assert.equal(/operator-7|enteredBy|versionNo/.test(JSON.stringify(shown.body)), false);
    // The operator's read of the receipts carries the same text, and neither version nor author.
    const forOperator = (await call(list, { headers: reads("invoice:view") })).body.rejectionReasonTexts;
    assert.deepEqual(forOperator, { payment_not_found: { fa: "متن آزمایشی دلیل", en: null } });
    // Based on a version that is not in force: nothing is written. Both languages back to null: the page's own text again.
    assert.equal((await put("payment_not_found", { fa: "y", en: "y", expectedVersionNo: null })).body.code, "REASON_TEXT_CHANGED");
    // The operator token of an entry is used once.
    const textToken = realm.headers(undefined, SUPER);
    assert.equal((await call(`${TEXTS}/payment_not_found`, { method: "PUT", headers: textToken, json: { fa: null, en: null, expectedVersionNo: 1 } })).body.versionNo, 2);
    assert.equal((await call(`${TEXTS}/payment_not_found`, { method: "PUT", headers: textToken, json: { fa: "y", en: null, expectedVersionNo: 2 } })).body.code, "OPERATOR_TOKEN_REPLAYED");
    assert.deepEqual((await call(receipts(own), { session: "payer" })).body.receipts.map((r: Record<string, unknown>) => r.rejectionReasonText), [null, null]);
    assert.deepEqual((await call(list, { headers: reads("invoice:view") })).body.rejectionReasonTexts, {});
    const kept = (await call(TEXTS, { headers: superRead })).body.items.find((i: { code: string }) => i.code === "payment_not_found");
    assert.deepEqual([kept.inForce.versionNo, kept.versions.map((v: { versionNo: number; fa: string | null }) => [v.versionNo, v.fa])], [2, [[2, null], [1, "متن آزمایشی دلیل"]]]);
    // One event per entered version and none for a refusal: reason, versions, operator and digests, never a text.
    const sent = await query<{ actor: string; payload: Record<string, unknown> }>(
      "SELECT headers->>'actor_id' AS actor, payload FROM outbox_message WHERE event_type = 'contract.rejection_reason_text_changed' ORDER BY (payload->>'version_no')::int");
    assert.deepEqual(sent.map((e) => [e.actor, e.payload.reason_code, e.payload.version_no, e.payload.previous_version_no, e.payload.text_sha256_fa === null, e.payload.text_sha256_en]),
      [["operator-7", "payment_not_found", 1, null, false, null], ["operator-7", "payment_not_found", 2, 1, true, null]]);
    assert.equal(sent[0].payload.text_sha256_fa, require("crypto").createHash("sha256").update("متن آزمایشی دلیل", "utf8").digest("hex"));
    assert.equal(JSON.stringify(sent).includes("متن"), false);
    await assert.rejects(query("UPDATE receipt_rejection_reason_text_version SET text_fa = 'x'"), /cannot be changed or removed/);
    await assert.rejects(query("DELETE FROM receipt_rejection_reason_text_version"), /cannot be changed or removed/);
    await assert.rejects(query("TRUNCATE receipt_rejection_reason_text_version"));
    // Accepting a receipt confirms nothing.
    assert.equal((await call(review(second), { headers: realm.headers("payment:confirm"), json: { to: "accepted_for_confirmation", expectedStatus: "uploaded" } })).status, 200);
    assert.deepEqual([await count("payment_confirmation"), await count("outbox_message WHERE event_type LIKE 'payment.%'")], [0, 0]);

    // The confirmation: amount and liable party from the invoice owner, the operator from the token.
    const requestId = randomUUID();
    const paidAt = new Date(Date.now() - 60_000).toISOString();
    assert.equal((await call(confirmation, { headers: realm.headers("payment:confirm"), json: { requestId, evidenceReference: "E-1", paidAt: new Date(Date.now() + 3_600_000).toISOString() } })).body.code, "PAYMENT_DATED_IN_FUTURE");
    assert.equal((await call(confirmation, { headers: realm.headers("payment:confirm"), json: { requestId: "x", paidAt, evidenceReference: "E-1" } })).status, 400);
    // A payment time that is text but no time is refused with the body, before the operator token is used:
    // the same token then still opens a well-formed command (here refused later, for its date).
    const spared = realm.headers("payment:confirm");
    for (const bad of ["yesterday", "2027-01-01", "2027-01-01T10:00:00", 1767261600000]) {
      assert.equal((await call(confirmation, { headers: spared, json: { requestId, paidAt: bad, evidenceReference: "E-1" } })).status, 400, String(bad));
    }
    assert.equal((await call(confirmation, { headers: spared, json: { requestId, evidenceReference: "E-1", paidAt: new Date(Date.now() + 3_600_000).toISOString() } })).body.code, "PAYMENT_DATED_IN_FUTURE");
    // Where the bank evidence is kept has to be named.
    for (const evidenceReference of [undefined, "", " ", "x".repeat(501)]) {
      assert.equal((await call(confirmation, { headers: realm.headers("payment:confirm"), json: { requestId, paidAt, evidenceReference } })).status, 400, String(evidenceReference?.length));
    }
    assert.equal((await call(confirmation, { headers: realm.headers("payment:confirm"), json: { requestId, paidAt, evidenceReference: "E-1", justification: "x".repeat(1001) } })).status, 400);
    assert.equal(await count("payment_confirmation"), 0);
    const confirmed = await call(confirmation, { headers: realm.headers("payment:confirm"), json: { requestId, paidAt, evidenceReference: " synthetic, no bank evidence ", actorId: "someone-else", amount: "1", liablePartyId: randomUUID() } });
    assert.deepEqual([confirmed.status, confirmed.body.invoiceId, confirmed.body.replayed], [200, own, false]);
    assert.deepEqual(await query("SELECT invoice_id, liable_party_id, amount::text AS amount, currency, confirmed_by_actor_id, confirmed_by_client_id, evidence_reference FROM payment_confirmation"),
      [{ invoice_id: own, liable_party_id: payer, amount: "1250000", currency: "IRR", confirmed_by_actor_id: "operator-7", confirmed_by_client_id: client, evidence_reference: "synthetic, no bank evidence" }]);
    // The same request again is answered with the first result; with another evidence reference it is refused.
    const other = await call(confirmation, { headers: realm.headers("payment:confirm"), json: { requestId, paidAt, evidenceReference: "E-1" } });
    assert.deepEqual([other.status, other.body.code], [409, "REQUEST_ID_REUSED"]);
    const reworded = await call(confirmation, { headers: realm.headers("payment:confirm"), json: { requestId, paidAt, evidenceReference: "synthetic, no bank evidence", justification: "added later" } });
    assert.deepEqual([reworded.status, reworded.body.code], [409, "REQUEST_ID_REUSED"]);
    const repeat = await call(confirmation, { headers: realm.headers("payment:confirm"), json: { requestId, paidAt, evidenceReference: "synthetic, no bank evidence" } });
    assert.deepEqual([repeat.status, repeat.body.paymentConfirmationId, repeat.body.replayed], [200, confirmed.body.paymentConfirmationId, true]);
    assert.equal((await call(confirmation, { headers: realm.headers("payment:confirm"), json: { requestId: randomUUID(), paidAt, evidenceReference: "E-1" } })).body.code, "INVOICE_ALREADY_CONFIRMED");
    // One confirmation and its one event in the outbox; nothing is published by this test.
    assert.deepEqual([await count("payment_confirmation"), await count("outbox_message WHERE event_type LIKE 'payment.%'"), await count("payment_confirmation_withdrawal")], [1, 1, 0]);
    // Every event of this test by type, so that one of a type nobody expects cannot pass: two text versions, one confirmation.
    assert.deepEqual(
      (await query<{ event_type: string; n: number }>("SELECT event_type, count(*)::int AS n FROM outbox_message GROUP BY event_type ORDER BY event_type")).map((r) => [r.event_type, r.n]),
      [["contract.rejection_reason_text_changed", 2], ["payment.confirmed", 1]]);
    // The payer's session reaches no command, and a withdrawal has no route.
    assert.equal((await call(confirmation, { session: "payer", json: { requestId: randomUUID(), paidAt, evidenceReference: "E-1" } })).status, 401);
    assert.equal((await call(`${confirmation}/withdrawal`, { headers: realm.headers("payment:confirm", SUPER), json: { requestId: randomUUID() } })).status, 404);
    assert.equal((await call(`/api/v1/payments/invoices/${own}/confirmation`, { session: "payer", json: { requestId: randomUUID(), paidAt } })).status, 404);
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
    await stop();
  }
});
