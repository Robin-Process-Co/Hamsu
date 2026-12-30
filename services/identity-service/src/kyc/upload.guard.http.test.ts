/** Uploads over real HTTP: nobody's file is read before the session is known, and only a few at once. No database. */
import "reflect-metadata";
import { strict as assert } from "assert";
import { randomBytes } from "crypto";
import { request } from "http";
import type { AddressInfo } from "net";
import { ConflictException, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { CSRF_COOKIE, SESSION_COOKIE } from "../oidc/cookies";
import { signSessionCsrf } from "../oidc/csrf";
import { IdentityConsentService } from "../legal/identity-consent";
import { SessionService } from "../session.service";
import { setIdentityDocumentPipeline } from "./identity-documents";
import { ForeignCompanyService } from "./foreign-company.service";
import { KycController } from "./kyc.controller";
import { KycService } from "./kyc.service";
import { IDENTITY_UPLOADS_AT_ONCE } from "./upload.guard";

const EDGE = "synthetic-edge-credential";
const ORIGIN = "https://main.example.test";
Object.assign(process.env, {
  AUTH_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"), AUTH_TOKEN_ACTIVE_KEY: "v1",
  EDGE_CHANNEL_SECRET: EDGE, PUBLIC_APP_URL: ORIGIN,
});

const received: string[] = [];
/** The kinds of consent that the routes asked for. */
const asked: string[] = [];
let hold: Promise<void> | null = null;
/** Accounts whose session lookup takes until `answerLookups`. */
const lookups: string[] = [];
let answerLookups = () => {};
const lookupsAnswered = new Promise<void>((done) => { answerLookups = done; });
@Module({
  controllers: [KycController],
  providers: [
    { provide: SessionService, useValue: { loadActiveSession: async (id: string) => {
      if (id.startsWith("slow-")) { lookups.push(id); await lookupsAnswered; }
      return id === "ended" ? null : { userAccountId: id };
    } } },
    { provide: IdentityConsentService, useValue: { require: async (user: string, kind: string) => {
      asked.push(kind);
      if (user === "no-consent") throw new ConflictException({ code: "CONSENT_REQUIRED" });
    } } },
    { provide: KycService, useValue: {
      submitPassportImage: async (user: string) => { received.push(user); await hold; return { scanStatus: "pending" }; },
      submitVisualKyc: async (user: string) => { received.push(user); return {}; },
    } },
    { provide: ForeignCompanyService, useValue: {
      submitFile: async (user: string, name: string) => { received.push(`${user}:${name}`); return { scanStatus: "pending" }; },
    } },
  ],
})
class RoutesModule {}

function headersOf(user: string): Record<string, string> {
  const csrf = signSessionCsrf(user, Math.floor(Date.now() / 1000) + 60);
  return {
    cookie: `${SESSION_COOKIE}=${user}; ${CSRF_COOKIE}=${csrf}`, "x-hamsu-csrf": csrf, origin: ORIGIN,
    "x-hamsu-registration-secure": "1", "x-hamsu-edge-auth": EDGE,
  };
}

async function until(done: () => boolean | Promise<boolean>, what: string): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    if (await done()) return;
    await new Promise((next) => setTimeout(next, 10));
  }
  assert.fail(what);
}

async function run() {
  setIdentityDocumentPipeline({
    storage: { put: async () => undefined, get: async () => Buffer.alloc(0) }, scanner: { scan: async () => ({ clean: true }) },
  });
  const app = await NestFactory.create(RoutesModule, { logger: false });
  await app.listen(0, "127.0.0.1");
  const port = (app.getHttpServer().address() as AddressInfo).port;
  const route = "/api/v1/auth/verification/non-iranian/passport/image";
  const companyFiles = "/api/v1/auth/verification/company/foreign/files/";
  const send = async (headers: Record<string, string>, path = route, name = "image") => {
    const form = new FormData();
    form.append(name, new Blob([Buffer.from("synthetic")], { type: "image/png" }), "x.png");
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", headers, body: form });
    return { status: res.status, code: ((await res.json()) as { code?: string }).code };
  };
  try {
    // Without consent the file is not read either: a wrong name would be refused with 400.
    for (const path of ["/api/v1/auth/verification/iranian/visual-kyc", route, `${companyFiles}ceo-passport`, `${companyFiles}registration`, `${companyFiles}signing-authority`]) {
      assert.deepEqual(await send(headersOf("no-consent"), path, "wrong"), { status: 409, code: "CONSENT_REQUIRED" }, path);
    }
    assert.deepEqual(asked, ["identity_video", "passport", "passport", "company_documents", "company_documents"]);
    // A file under a wrong name is refused by the reader of the file, with 400. Without a session it does not get that far.
    for (const path of [route, `${companyFiles}registration`, "/api/v1/auth/verification/iranian/visual-kyc"]) {
      const good = headersOf("a");
      for (const [headers, status] of [
        [{ ...good, cookie: "" }, 401], [{ ...good, "x-hamsu-csrf": "x" }, 401], [{ ...good, origin: "https://other.example.test" }, 401],
        [headersOf("ended"), 401],
      ] as Array<[Record<string, string>, number]>) assert.equal((await send(headers, path, "wrong")).status, status, path);
      assert.equal((await send({ ...good, "x-hamsu-edge-auth": "x" }, path, "wrong")).code, "SECURE_CHANNEL_REQUIRED");
      const known = await send(good, path, "wrong");
      assert.deepEqual([known.status, known.code], [400, undefined], "with a session the file is read");
    }
    assert.equal((await send(headersOf("a"), `${companyFiles}other`, "file")).status, 400, "an unknown kind of file");
    assert.deepEqual(received, [], "nothing refused reaches the service");
    for (const name of ["registration", "ceo-passport", "signing-authority"]) assert.equal((await send(headersOf("a"), companyFiles + name, "file")).status, 200);
    assert.deepEqual(received.splice(0), ["a:registration", "a:ceo-passport", "a:signing-authority"]);

    // One file per account, and a few in all.
    let release = () => {};
    hold = new Promise<void>((done) => { release = done; });
    const users = Array.from({ length: IDENTITY_UPLOADS_AT_ONCE }, (_, i) => `user-${i}`);
    const sending = [send(headersOf(users[0]))];
    await until(() => received.length === 1, "the first file did not arrive");
    assert.deepEqual(await send(headersOf(users[0])), { status: 503, code: "UPLOAD_BUSY" });
    for (const user of users.slice(1)) sending.push(send(headersOf(user)));
    await until(() => received.length === users.length, "the other files did not arrive");
    assert.deepEqual(await send(headersOf("one-more")), { status: 503, code: "UPLOAD_BUSY" });
    release();
    assert.deepEqual((await Promise.all(sending)).map((r) => r.status), users.map(() => 200));
    hold = null;
    await until(async () => (await send(headersOf("one-more"))).status === 200, "the places were not given back");

    // The sender goes away in the middle of the file: the place is free again.
    const halfFile = (user: string) => {
      const half = request({
        port, host: "127.0.0.1", path: route, method: "POST",
        headers: { ...headersOf(user), "content-type": "multipart/form-data; boundary=x", "content-length": "1000" },
      });
      half.on("error", () => undefined);
      half.write('--x\r\nContent-Disposition: form-data; name="image"; filename="x.png"\r\nContent-Type: image/png\r\n\r\nhalf');
      return half;
    };
    const broken = halfFile("leaver");
    await until(async () => (await send(headersOf("leaver"))).code === "UPLOAD_BUSY", "the half file did not take a place");
    broken.destroy();
    await until(async () => (await send(headersOf("leaver"))).status === 200, "the place of the half file was not given back");

    // Senders that go away while their session is still looked up take no place, however many they are.
    let closed = 0;
    app.getHttpServer().on("request", (_req: unknown, res: { on(event: "close", heard: () => void): void }) => res.on("close", () => { closed += 1; }));
    const early = Array.from({ length: IDENTITY_UPLOADS_AT_ONCE }, (_, i) => halfFile(`slow-${i}`));
    await until(() => lookups.length === early.length, "the lookups did not begin");
    for (const half of early) half.destroy();
    await until(() => closed === early.length, "the service did not notice that the senders left");
    answerLookups();
    await new Promise((next) => setTimeout(next, 50));
    assert.equal((await send(headersOf("a"))).status, 200, "a place was kept for a sender that had left");
    for (const user of lookups.splice(0)) assert.equal((await send(headersOf(user))).status, 200, user);

    // While files are not accepted, none is read.
    setIdentityDocumentPipeline(null);
    assert.deepEqual(await send(headersOf("a"), route, "wrong"), { status: 503, code: "DOCUMENT_STORAGE_UNAVAILABLE" });
  } finally {
    setIdentityDocumentPipeline(undefined);
    await app.close();
  }
  console.log("upload.guard.http.test.ts: ok");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
