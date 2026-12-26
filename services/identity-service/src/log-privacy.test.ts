/**
 * No identity value may reach a log (D-139, D-140): unexpected errors over real HTTP with a real
 * PostgreSQL refusal, and every provider call over a real connection that answers, refuses, breaks off or
 * sends the request back. Synthetic values only, no provider is contacted. Needs DATABASE_URL.
 */
import "reflect-metadata";
import { strict as assert } from "assert";
import { createServer } from "http";
import type { AddressInfo } from "net";
import { inspect } from "util";
import { ConflictException, Controller, Get, Module, Post } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { getPool, withTransaction } from "./db";
import { putFinnotechBundle, startFakeVault } from "./finnotech-fake-vault.test-helper";
import { allowPendingFinnotechContractsForTests, clearIdentityFinnotechTokenCache } from "./finnotech-runtime";
import * as provider from "./kyc/finnotech-kyc.client";
import { UnexpectedErrorFilter } from "./unexpected-error.filter";

const NATIONAL = "0012345678";
const MOBILE = "9121234567"; // Part of both written forms.
const OTP = "482913";
const BIRTH = "1371/06/18";
const SERIAL = "9G12345678";
const COMPANY = "10101010101";
const FOREIGNER = "100200300400";
const BYTES = "synthetic-file-bytes";
const SECRET = "synth-privacy-secret-8812";
const TOKEN = "synth-privacy-token-3307";
const VALUES = [NATIONAL, MOBILE, OTP, BIRTH, encodeURIComponent(BIRTH), SERIAL, COMPANY, FOREIGNER, BYTES, SECRET, TOKEN];

const clean = (text: string, where: string) => {
  VALUES.forEach((value, i) => assert.equal(text.includes(value), false, `${where} contains value ${i}`));
};

@Controller()
class FailingController {
  @Get("collision")
  collision() {
    return withTransaction(async (client) => {
      await client.query("CREATE TEMP TABLE privacy_probe (national_id text CONSTRAINT privacy_probe_uq UNIQUE) ON COMMIT DROP");
      const insert = () => client.query("INSERT INTO privacy_probe VALUES ($1)", [NATIONAL]);
      await insert();
      await insert().catch((err: { detail?: string }) => {
        assert.ok(err.detail?.includes(NATIONAL), "the refusal of PostgreSQL carries the value");
        throw err;
      });
    });
  }
  @Get("message")
  message() {
    throw Object.assign(new TypeError(`failed for ${NATIONAL}\n    at ${MOBILE}`), {
      code: "UND_ERR", url: `https://provider.invalid/?nationalCode=${NATIONAL}`, cause: new Error(`code ${OTP}`),
    });
  }
  @Get("text")
  text() {
    throw `not an error object: ${NATIONAL}`;
  }
  @Get("known")
  known() {
    throw new ConflictException({ code: "NATIONAL_ID_IN_USE", message: "In use" });
  }
  @Post("body")
  body() {
    return { ok: true };
  }
}

@Module({ controllers: [FailingController] })
class FailingModule {}

async function run() {
  const logged: string[] = [];
  const streams = [process.stdout, process.stderr];
  const original = streams.map((stream) => stream.write);
  const capture = () => streams.forEach((stream) => { stream.write = ((chunk: unknown) => logged.push(String(chunk)) > 0) as typeof stream.write; });
  const release = () => streams.forEach((stream, i) => { stream.write = original[i]; });

  // ---------- Unexpected errors ----------
  const app = await NestFactory.create(FailingModule, { logger: ["error", "warn", "log"] });
  app.useGlobalFilters(new UnexpectedErrorFilter(app.getHttpAdapter()));
  await app.listen(0, "127.0.0.1");
  const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  const post = (body: string) => fetch(`${base}/body`, { method: "POST", headers: { "Content-Type": "application/json" }, body });
  const answers: { path: string; status: number; text: string }[] = [];
  capture();
  try {
    for (const path of ["collision", "message", "text", "known"]) {
      const response = await fetch(`${base}/${path}`);
      answers.push({ path, status: response.status, text: await response.text() });
    }
    const broken = await post(`{"nationalId":"${NATIONAL}",`);
    answers.push({ path: "broken body", status: broken.status, text: await broken.text() });
    const large = await post(JSON.stringify({ nationalId: NATIONAL, fill: "x".repeat(200_000) }));
    answers.push({ path: "large body", status: large.status, text: await large.text() });
  } finally {
    release();
  }
  await app.close();
  assert.deepEqual(answers.map((a) => `${a.path} ${a.status}`),
    ["collision 500", "message 500", "text 500", "known 409", "broken body 400", "large body 413"]);
  assert.ok(answers[3].text.includes("NATIONAL_ID_IN_USE"), "an expected refusal is passed on unchanged");
  for (const answer of answers) clean(answer.text, `the answer to ${answer.path}`);
  const errors = logged.join("");
  clean(errors, "the log of unexpected errors");
  // Still useful for operation: which rule refused, and where.
  assert.match(errors, /"request_failed"/);
  assert.match(errors, /"errorCode":"23505"/);
  assert.match(errors, /"constraint":"privacy_probe_uq"/);
  assert.match(errors, /log-privacy\.test\.ts:\d+/);

  // ---------- Provider calls ----------
  const vault = await startFakeVault();
  const services = ["shahkar", "smsOtp", "visualKyc", "companyInfo", "boardMembers", "authorizedSignatories",
    "membershipMatch", "identificationInquiry", "deathStatusInquiry", "foreignerIdInquiry", "ocr"];
  putFinnotechBundle(vault, { secret: SECRET, services: Object.fromEntries(services.map((s) => [s, true])) });
  allowPendingFinnotechContractsForTests(true);

  let mode = "answers";
  const received: string[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("error", () => undefined);
    req.on("end", () => {
      const sent = `${decodeURIComponent(req.url ?? "")} ${Buffer.concat(chunks).toString("utf8")}`;
      const reply = (status: number, body: string) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(body); };
      if (req.url?.endsWith("/oauth2/token")) {
        reply(200, JSON.stringify({ status: "DONE", result: { value: TOKEN, lifeTime: 600_000 } }));
        return;
      }
      received.push(sent);
      if (mode === "answers") reply(200, JSON.stringify({ status: "DONE", result: { isValid: true, numberOfRecords: 1 } }));
      else if (mode === "refuses") reply(400, JSON.stringify({ status: "FAILED", error: { code: "VALIDATION_ERROR", message: sent } }));
      else if (mode === "unauthorized") reply(401, JSON.stringify({ status: "FAILED", error: { code: "UNAUTHORIZED", message: sent } }));
      else if (mode === "fails") reply(502, sent);
      else if (mode === "sends no JSON") reply(200, `<html>${sent}`);
      else req.socket.destroy();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const local = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  provider.setFinnotechKycFetch((url, init) => {
    const target = new URL(url);
    return fetch(`${local}${target.pathname}${target.search}`, init);
  });

  const mobileE164 = `+98${MOBILE}`;
  const file = Buffer.from(BYTES);
  const calls: Record<string, () => Promise<unknown>> = {
    shahkar: () => provider.shahkarVerify({ mobileE164, nationalCode: NATIONAL }),
    message: () => provider.sendFinnotextOtp({ mobileE164, message: `Hamsu ${OTP}` }),
    video: () => provider.compareLiveVideoWithNationalCard({ video: file, contentType: "video/webm", nationalCode: NATIONAL, birthDate: BIRTH, serialNumber: SERIAL }),
    company: () => provider.companyInfo(COMPANY),
    board: () => provider.boardMembers(COMPANY),
    signatories: () => provider.authorizedSignatories(COMPANY),
    membership: () => provider.matchLegalIdWithMembers({ nationalCode: NATIONAL, legalId: COMPANY }),
    identification: () => provider.identificationInquiry({ nationalCode: NATIONAL, birthDate: BIRTH }),
    death: () => provider.deathStatusInquiry({ nationalCode: NATIONAL, birthDate: BIRTH }),
    foreigner: () => provider.foreignerIdInquiry({ foreignerId: FOREIGNER, birthDate: BIRTH }),
    card: () => provider.ocrNationalCard({ cardImage: file, type: "uploadCardFront" }),
  };
  logged.length = 0;
  const outcomes: string[] = [];
  capture();
  try {
    for (mode of ["answers", "refuses", "unauthorized", "fails", "sends no JSON", "breaks off"]) {
      for (const [name, call] of Object.entries(calls)) {
        clearIdentityFinnotechTokenCache();
        outcomes.push(`${mode}, ${name}: ${inspect(await call().catch((err: unknown) => err), { depth: 8 })}`);
      }
    }
  } finally {
    release();
  }
  provider.setFinnotechKycFetch(null);
  allowPendingFinnotechContractsForTests(false);
  server.close();
  await vault.close();
  await getPool().end();

  // Every call did leave with its values, so the silence below means something.
  assert.equal(received.length, outcomes.length);
  for (const value of [NATIONAL, MOBILE, OTP, BIRTH, SERIAL, COMPANY, FOREIGNER, BYTES]) {
    assert.ok(received.some((request) => request.includes(value)), "a value was never sent");
  }
  clean(logged.join(""), "the log of provider calls");
  for (const outcome of outcomes) clean(outcome, outcome.split(":")[0]);
  console.log(`log-privacy.test.ts: ok (${answers.length} failed requests, ${outcomes.length} provider calls)`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
