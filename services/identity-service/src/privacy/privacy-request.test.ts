/** Requests about one's own data (D-350): recording, the steps of an operator, and who may take them. Isolated database. */
import "reflect-metadata";
import { strict as assert } from "assert";
import { HttpException, Module, ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { v4 as uuidv4 } from "uuid";
import { query } from "../db";
import { closePool, resetIdentitySchemaForTests } from "../otp/otp-test-harness";
import { SessionService } from "../session.service";
import { PrivacyRequestCommandController, PrivacyRequestController } from "./privacy-request.controller";
import { createPrivacyRequest, movePrivacyRequest, ownPrivacyRequests, privacyRequest, privacyRequests } from "./privacy-request";

const { adminRealm } = require("../../../../packages/shared/test/admin-tokens.cjs");
const CLIENT = "hamsu-admin-kyc-command";
const AUDIENCE = "hamsu-identity-kyc-command";
const code = (work: Promise<unknown>) => work.then(() => "ok", (err) => {
  if (!(err instanceof HttpException)) throw err;
  return (err.getResponse() as { code: string }).code;
});

@Module({ controllers: [PrivacyRequestController, PrivacyRequestCommandController], providers: [{ provide: SessionService, useValue: { loadActiveSession: async () => null } }] })
class OnlyPrivacyRequests {}

async function run() {
  await resetIdentitySchemaForTests();
  const account = async () => {
    const id = uuidv4();
    await query(
      `INSERT INTO user_account (user_account_id, account_category, email, email_verified_at, password_set_at, password_hash,
         registration_lifecycle, status, is_foreign, created_at, updated_at)
       VALUES ($1,'iranian_individual',$2,NOW(),NOW(),'x','active_restricted','active',FALSE,NOW(),NOW())`, [id, `${id}@example.test`]);
    return id;
  };
  const [one, two] = [await account(), await account()];
  const accountRow = async () => (await query(`SELECT * FROM user_account WHERE user_account_id = $1`, [one])).rows[0];
  const before = await accountRow();

  assert.equal(await code(createPrivacyRequest(one, { type: "correction", description: "  " })), "VALIDATION");
  const deletion = await createPrivacyRequest(one, { type: "deletion" });
  assert.match(deletion.reference, /^PR-[0-9A-F]{10}$/);
  assert.deepEqual([deletion.type, deletion.status], ["deletion", "received"]);
  // One open request of a type, also when two arrive at once. Other types and other people are free.
  assert.equal(await code(createPrivacyRequest(one, { type: "deletion" })), "PRIVACY_REQUEST_OPEN");
  const twice = () => code(createPrivacyRequest(one, { type: "copy", description: " My data " }));
  assert.deepEqual((await Promise.all([twice(), twice()])).sort(), ["PRIVACY_REQUEST_OPEN", "ok"]);
  await createPrivacyRequest(two, { type: "deletion", description: "Two" });
  assert.equal((await ownPrivacyRequests(one)).requests.length, 2);
  assert.deepEqual((await ownPrivacyRequests(two)).requests.map((row) => row.description), ["Two"], "one's own only");

  // Received, in review, then an answer. No step is skipped or repeated.
  const answer = { status: "answered" as const, answer: " Here is what we hold ", authorityCheck: "Signed in and called back" };
  assert.equal(await code(movePrivacyRequest("sa", deletion.id, answer)), "PRIVACY_REQUEST_CHANGED");
  assert.deepEqual((await Promise.all([1, 2].map(() => code(movePrivacyRequest("sa", deletion.id, { status: "in_review" }))))).sort(), ["PRIVACY_REQUEST_CHANGED", "ok"]);
  assert.equal(await code(createPrivacyRequest(one, { type: "deletion" })), "PRIVACY_REQUEST_OPEN");
  assert.equal(await code(movePrivacyRequest("sa", deletion.id, { ...answer, authorityCheck: " " })), "VALIDATION");
  assert.equal(await code(movePrivacyRequest("sa", deletion.id, { ...answer, answer: " " })), "VALIDATION");
  assert.deepEqual(await movePrivacyRequest("sa", deletion.id, answer), { id: deletion.id, status: "answered" });
  assert.equal(await code(movePrivacyRequest("sa", deletion.id, { status: "declined", answer: "No" })), "PRIVACY_REQUEST_CHANGED");
  assert.equal(await code(movePrivacyRequest("sa", uuidv4(), { status: "in_review" })), "PRIVACY_REQUEST_NOT_FOUND");
  assert.equal(await code(privacyRequest(uuidv4())), "PRIVACY_REQUEST_NOT_FOUND");
  const own = (await ownPrivacyRequests(one)).requests.find((row) => row.id === deletion.id)!;
  assert.deepEqual([own.status, own.answer, typeof own.answeredAt], ["answered", "Here is what we hold", "string"]);
  assert.equal(JSON.stringify(own).includes("called back") || JSON.stringify(own).includes("\"sa\""), false, "the check and the operator are not shown");
  assert.deepEqual((await privacyRequest(deletion.id)).events.map((event) => [event.status, event.operatorId, event.authorityCheck]),
    [["in_review", "sa", null], ["answered", "sa", "Signed in and called back"]]);
  assert.deepEqual(await accountRow(), before, "an answered deletion request deletes nothing");
  assert.equal(await code(createPrivacyRequest(one, { type: "deletion" })), "ok", "a new one after the answer");

  const open = await privacyRequests(true);
  assert.deepEqual([open.total, open.requests.map((row) => row.type), (await privacyRequests(false)).requests.map((row) => row.id)], [3, ["copy", "deletion", "deletion"], [deletion.id]]);
  assert.equal("description" in open.requests[0], false);

  // Over HTTP: a session on the public side, the Super Admin on the internal one.
  const realm = adminRealm({ audience: AUDIENCE, clientId: CLIENT });
  Object.assign(process.env, realm.environment, { KYC_COMMAND_CLIENT_ID: CLIENT, KYC_COMMAND_AUDIENCE: AUDIENCE });
  const app = await NestFactory.create(OnlyPrivacyRequests, { logger: false });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
  await app.listen(0, "127.0.0.1");
  try {
    const url = await app.getUrl();
    const json = { "content-type": "application/json" };
    assert.equal((await fetch(`${url}/api/v1/auth/privacy-requests`)).status, 401);
    const outside = await fetch(`${url}/api/v1/auth/privacy-requests`, { method: "POST", headers: json, body: JSON.stringify({ type: "access" }) });
    assert.ok([401, 403].includes(outside.status), String(outside.status));
    const send = async (superAdmin: boolean, path: string, body?: unknown) => {
      const reply = await fetch(`${url}/internal/identity/privacy-requests${path}`, {
        method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined,
        headers: { ...realm.headers("kyc:decide", superAdmin ? { realm_access: { roles: ["super_admin"] } } : {}), ...(superAdmin ? { "x-admin-super-admin": "true" } : {}), ...(body ? json : {}) },
      });
      return { status: reply.status, body: (await reply.json()) as any };
    };
    const id = open.requests[0].id;
    for (const [path, body] of [["", undefined], [`/${id}`, undefined], [`/${id}/take`, {}], [`/${id}/answer`, { answer: "a", authorityCheck: "b" }], [`/${id}/decline`, { answer: "a" }]] as const) {
      assert.equal((await send(false, path, body)).status, 403, path);
    }
    assert.equal((await send(true, "")).body.total, 3);
    assert.equal((await send(true, "?state=closed")).body.total, 1);
    assert.equal((await send(true, "?state=all")).status, 400);
    assert.equal((await send(true, `/${id}`)).body.description, "My data");
    assert.equal((await send(true, "/x")).status, 400);
    assert.equal((await send(true, `/${id}/take`, {})).body.status, "in_review");
    assert.equal((await send(true, `/${id}/answer`, { answer: "a" })).status, 400, "the check of the authority is needed");
    assert.equal((await send(true, `/${id}/decline`, { answer: "Not possible" })).body.status, "declined");
  } finally {
    await app.close();
  }
  console.log("privacy request tests passed");
}

run().then(closePool, async (err) => {
  console.error(err);
  await closePool();
  process.exit(1);
});
