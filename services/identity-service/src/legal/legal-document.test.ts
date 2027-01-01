/** Drafts, second person, publication and counts of the legal documents, on an isolated database. Synthetic texts only. */
import "reflect-metadata";
import { strict as assert } from "assert";
import { HttpException, Module, ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { v4 as uuidv4 } from "uuid";
import { setApprovalMode } from "../approval-mode";
import { query } from "../db";
import { closePool, resetIdentitySchemaForTests } from "../otp/otp-test-harness";
import { requireIdentityConsent } from "./identity-consent";
import {
  legalAcceptanceReport, legalDocuments, legalDocumentText, legalDocumentVersions, legalDraft, publishDraft, readContent, returnDraft, saveDraft, submitDraft,
  type DraftInput, type LegalDocumentKind,
} from "./legal-document";
import { LegalDocumentController } from "./legal-document.controller";
import { useLegalDocumentParser } from "./legal-document.parser";
import { acceptLegalText, dueLegalTexts, legalText, versionsForRegistration } from "./legal-text";

const { adminRealm } = require("../../../../packages/shared/test/admin-tokens.cjs");
const CLIENT = "hamsu-admin-kyc-command";
const AUDIENCE = "hamsu-identity-kyc-command";

async function code(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return "ok";
  } catch (err) {
    if (!(err instanceof HttpException)) throw err;
    return (err.getResponse() as { code: string }).code;
  }
}

const sections = (name: string) => ({
  fa: [{ title: `عنوان ${name}`, paragraphs: ["بند نخست", "بند دوم\nخط بعد"] }], en: [{ title: `Synthetic ${name}`, paragraphs: ["First"] }],
});
const consent = { textFa: "متن", textEn: "Text", checkboxFa: "می‌پذیرم", checkboxEn: "I agree" };

@Module({ controllers: [LegalDocumentController] })
class OnlyLegalDocuments {}

async function run() {
  await resetIdentitySchemaForTests();
  const day = async (offset: number) => (await query<{ d: string }>(
    `SELECT to_char((NOW() AT TIME ZONE 'Asia/Tehran')::date + $1::int, 'YYYY-MM-DD') AS d`, [offset])).rows[0].d;
  const [yesterday, today, tomorrow] = await Promise.all([day(-1), day(0), day(1)]);
  const draft = (kind: LegalDocumentKind, baseRevision: number, change: Partial<DraftInput> = {}): DraftInput => ({
    kind, baseRevision, content: kind === "privacy" || kind === "terms" ? sections(kind) : consent, validFrom: today, requiresAcceptance: true, changeNote: "Synthetic", ...change,
  });
  const references = { approvalReference: "synthetic approval", legalReviewReference: "synthetic review" };
  const publishNow = async (kind: LegalDocumentKind, change: Partial<DraftInput> = {}) => {
    const { draftId, revision } = await saveDraft("writer", draft(kind, 0, change));
    await submitDraft("writer", { draftId, revision });
    return publishDraft("approver", { draftId, revision, ...references });
  };
  const of = async (operator: string, kind: LegalDocumentKind) => (await legalDocuments(operator)).documents.find((row) => row.kind === kind)!;

  // Nothing exists and nobody is asked for anything.
  assert.deepEqual((await legalDocuments("writer")).documents.map((row) => row.kind), ["privacy", "terms", "identity_video", "passport", "company_documents"]);
  assert.deepEqual(await of("writer", "terms"), { kind: "terms", current: null, next: null, inEffect: false, draft: null });
  assert.deepEqual(await legalAcceptanceReport(), { texts: [] });

  // Saving: the known shape only, one open draft for each document, and never over somebody else's revision.
  for (const content of [null, [], {}, { fa: [] }, { fa: [], en: [], de: [] }, { fa: [{ title: "a" }], en: [] }, { fa: [{ title: "a", paragraphs: [1] }], en: [] },
    { fa: [{ title: "a\u0007", paragraphs: [] }], en: [] }, consent, { fa: [{ title: "a", paragraphs: ["x".repeat(200_001)] }], en: [] }]) {
    assert.equal(await code(saveDraft("writer", draft("terms", 0, { content }))), "VALIDATION", JSON.stringify(content)?.slice(0, 80));
  }
  assert.equal(await code(saveDraft("writer", draft("passport", 0, { content: sections("x") }))), "VALIDATION");
  assert.equal(await code(saveDraft("writer", draft("passport", 0, { requiresAcceptance: false }))), "VALIDATION", "a consent text always asks again");
  for (const validFrom of ["2027-02-30", "x"]) assert.equal(await code(saveDraft("writer", draft("terms", 0, { validFrom }))), "VALIDATION");
  assert.equal(await code(saveDraft("writer", draft("terms", 0, { changeNote: "  " }))), "VALIDATION");
  assert.equal(await code(saveDraft("writer", draft("terms", 1))), "DRAFT_CHANGED");
  assert.deepEqual((await Promise.all(["writer", "writer"].map((who) => code(saveDraft(who, draft("terms", 0, { content: { fa: [], en: [] }, validFrom: null })))))).sort(), ["DRAFT_CHANGED", "ok"]);
  const { draftId } = (await of("writer", "terms")).draft!;
  assert.equal(await code(saveDraft("writer", draft("terms", 0, { draftId }))), "DRAFT_CHANGED");
  assert.deepEqual([(await of("writer", "terms")).draft!.isAuthor, (await of("approver", "terms")).draft!.isAuthor], [true, false]);

  for (const other of [undefined, uuidv4()]) assert.equal(await code(saveDraft("writer", draft("terms", 1, { draftId: other }))), "DRAFT_CHANGED", "not over another draft with the same number");

  // Submitting: complete, in both languages, for a day that can still come.
  assert.equal(await code(submitDraft("writer", { draftId, revision: 1 })), "DRAFT_INCOMPLETE");
  assert.equal(await code(submitDraft("writer", { draftId, revision: 2 })), "DRAFT_CHANGED");
  assert.equal(await code(submitDraft("writer", { draftId: uuidv4(), revision: 1 })), "LEGAL_DOCUMENT_NOT_FOUND");
  assert.equal(await code(publishDraft("approver", { draftId, revision: 1, ...references })), "DRAFT_NOT_SUBMITTED");
  await saveDraft("second writer", draft("terms", 1, { draftId, validFrom: yesterday }));
  assert.equal(await code(submitDraft("writer", { draftId, revision: 2 })), "VALID_FROM_PASSED");
  await saveDraft("writer", draft("terms", 2, { draftId, requiresAcceptance: false }));
  assert.equal(await code(submitDraft("writer", { draftId, revision: 3 })), "FIRST_VERSION_ASKS_EVERYBODY");
  await saveDraft("writer", draft("terms", 3, { draftId }));
  await submitDraft("submitter", { draftId, revision: 4 });
  assert.equal(await code(submitDraft("writer", { draftId, revision: 4 })), "DRAFT_NOT_OPEN");

  // Publishing: by somebody who wrote no revision and did not submit it; the database says the same.
  for (const author of ["writer", "second writer", "submitter"]) {
    assert.equal(await code(publishDraft(author, { draftId, revision: 4, ...references })), "SECOND_PERSON_REQUIRED", author);
    await assert.rejects(query(
      `INSERT INTO legal_document_event (draft_id, revision, action, operator_id, approval_reference, legal_review_reference, version_number)
       VALUES ($1,4,'published',$2,'x','x',1)`, [draftId, author]), /second person/);
  }
  assert.equal(await code(publishDraft("approver", { draftId, revision: 4, ...references, approvalReference: " " })), "VALIDATION");
  assert.equal(await code(publishDraft("approver", { draftId, revision: 4, ...references, legalReviewReference: "" })), "VALIDATION");
  assert.equal(await code(returnDraft("approver", { draftId, revision: 4, reason: " " })), "VALIDATION");
  await returnDraft("approver", { draftId, revision: 4, reason: "Say it in plain words" });
  assert.equal(await code(submitDraft("writer", { draftId, revision: 4 })), "DRAFT_NOT_OPEN", "a returned draft is changed first");
  await saveDraft("writer", draft("terms", 4, { draftId }));
  await submitDraft("writer", { draftId, revision: 5 });
  // Changed after it was submitted: the approver has not read this revision.
  await saveDraft("writer", draft("terms", 5, { draftId }));
  assert.equal(await code(publishDraft("approver", { draftId, revision: 5, ...references })), "DRAFT_CHANGED");
  assert.equal(await code(publishDraft("approver", { draftId, revision: 6, ...references })), "DRAFT_NOT_SUBMITTED");
  await submitDraft("writer", { draftId, revision: 6 });
  assert.equal(await legalText("terms"), null, "nothing of a draft is public");
  assert.deepEqual((readContent("passport", { ...consent, textEn: "A\tpasted\r\ntext" }) as typeof consent).textEn, "A pasted\ntext");
  const twice = await Promise.all(["approver", "approver"].map((who) => code(publishDraft(who, { draftId, revision: 6, ...references }))));
  assert.deepEqual(twice.sort(), ["DRAFT_NOT_SUBMITTED", "ok"]);
  assert.deepEqual((await legalText("terms"))?.sections, sections("terms"));
  const history = await legalDraft("approver", draftId);
  assert.deepEqual([history.status, history.isAuthor, history.revisions.length, history.shown.revision, history.shown.complete], ["published", false, 6, 6, true]);
  assert.deepEqual(history.events.map((event) => event.action), ["published", "submitted", "submitted", "returned", "submitted"]);
  assert.deepEqual([history.events[0].version, history.events[0].approvalReference, history.events[3].reason], ["1", "synthetic approval", "Say it in plain words"]);
  assert.deepEqual((await legalDraft("writer", draftId, 1)).shown.content, { fa: [], en: [] });
  assert.equal(await code(legalDraft("writer", draftId, 7)), "LEGAL_DOCUMENT_NOT_FOUND");

  // One person is enough for the Super Admin only, and only while the setting says so; the submission is still needed.
  const solo = await saveDraft("sa", draft("terms", 0, { requiresAcceptance: false }));
  const step = { draftId: solo.draftId, revision: solo.revision, ...references };
  assert.equal(await code(publishDraft("sa", step, true)), "DRAFT_NOT_SUBMITTED");
  await submitDraft("sa", step);
  assert.equal(await code(publishDraft("sa", step)), "SECOND_PERSON_REQUIRED");
  await setApprovalMode("sa", { process: "legal_text", approvers: 2, reason: "Synthetic" });
  assert.equal(await code(publishDraft("sa", step, true)), "SECOND_PERSON_REQUIRED");
  await assert.rejects(query(
    `INSERT INTO legal_document_event (draft_id, revision, action, operator_id, approval_reference, legal_review_reference, version_number, sole_approval)
     VALUES ($1,1,'published','sa','x','x',2,TRUE)`, [solo.draftId]), /second person/);
  await setApprovalMode("sa", { process: "legal_text", approvers: 1, reason: "Synthetic" });
  assert.equal((await publishDraft("sa", step, true)).version, "2");
  assert.equal((await query(`SELECT 1 FROM legal_document_event WHERE draft_id = $1 AND action = 'published' AND sole_approval`, [solo.draftId])).rowCount, 1);

  assert.deepEqual((await legalDraft("sa", solo.draftId)).events.map((event) => event.soleApproval), [true, null]);
  assert.equal((await legalDraft("sa", draftId)).events[0].soleApproval, false);

  // The terms alone ask nobody. A consent text needs a policy that is in force on its first day.
  assert.equal((await of("writer", "terms")).inEffect, false);
  assert.equal(await code(versionsForRegistration({})), "LEGAL_TEXT_NOT_PUBLISHED");
  assert.equal(await code(publishNow("passport")), "PRIVACY_NOT_PUBLISHED");
  const waiting = (await of("writer", "passport")).draft!;
  await publishNow("privacy");
  await publishDraft("approver", { draftId: waiting.draftId, revision: waiting.revision, ...references });
  assert.deepEqual([(await of("writer", "terms")).inEffect, (await of("writer", "passport")).inEffect, (await of("writer", "passport")).current], [true, true, { version: "1", validFrom: today }]);

  // The published texts work: an account accepts them, and the report counts without naming anybody.
  const accounts = [uuidv4(), uuidv4()];
  for (const id of accounts) {
    await query(
      `INSERT INTO user_account (user_account_id, account_category, email, email_verified_at, password_set_at, password_hash,
         registration_lifecycle, status, is_foreign, created_at, updated_at)
       VALUES ($1,'non_iranian_individual',$2,NOW(),NOW(),'x','active_restricted','active',TRUE,NOW(),NOW())`, [id, `${id}@example.test`]);
  }
  assert.equal(await code(requireIdentityConsent(accounts[0], "passport")), "CONSENT_REQUIRED");
  await acceptLegalText(accounts[0], { kind: "terms", version: "2", language: "fa" });
  assert.deepEqual(await legalAcceptanceReport(), { texts: [
    { kind: "privacy", version: "1", accounts: 2, accepted: 0, waiting: 2 }, { kind: "terms", version: "2", accounts: 2, accepted: 1, waiting: 1 },
  ] });

  // A correction of wording asks nobody again; a version for a later day waits, and none may start before it.
  await publishNow("terms", { requiresAcceptance: false, content: sections("terms, corrected") });
  assert.deepEqual((await dueLegalTexts(accounts[0])).map((due) => due.kind), ["privacy"]);
  assert.equal((await legalAcceptanceReport()).texts[1].accepted, 1);
  await publishNow("terms", { validFrom: tomorrow });
  assert.deepEqual([(await of("x", "terms")).current?.version, (await of("x", "terms")).next], ["3", { version: "4", validFrom: tomorrow }]);
  assert.equal(await code(publishNow("terms")), "VALID_FROM_TOO_EARLY");
  const versions = (await legalDocumentVersions("terms")).versions;
  assert.deepEqual(versions.map((row) => [row.version, row.started, row.requiresAcceptance, row.acceptedBy, row.publishedBy]),
    [["4", false, true, 0, "approver"], ["3", true, false, 0, "approver"], ["2", true, false, 1, "sa"], ["1", true, true, 0, "approver"]]);
  assert.equal(versions[3].draftId, draftId);
  assert.deepEqual((await legalDocumentText("terms", "1")).content, sections("terms"), "the exact text that was published");
  assert.deepEqual((await legalDocumentText("passport", "1")).content, consent);
  assert.equal((await legalDocumentVersions("passport")).versions[0].privacyVersion, "1");
  assert.equal(await code(legalDocumentText("terms", "9")), "LEGAL_DOCUMENT_NOT_FOUND");
  // A new policy takes the consent text out of effect until a new one names it.
  await publishNow("privacy");
  assert.equal((await of("x", "passport")).inEffect, false);
  for (const table of ["legal_document_revision", "legal_document_event"]) await assert.rejects(query(`DELETE FROM ${table}`), /rows are permanent/);

  // Over HTTP: the exact permission of each step, a long text, and only a real yes or no.
  const realm = adminRealm({ audience: AUDIENCE, clientId: CLIENT });
  Object.assign(process.env, realm.environment, { KYC_COMMAND_CLIENT_ID: CLIENT, KYC_COMMAND_AUDIENCE: AUDIENCE });
  const app = await NestFactory.create<NestExpressApplication>(OnlyLegalDocuments, { logger: false });
  useLegalDocumentParser(app);
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
  await app.listen(0, "127.0.0.1");
  try {
    const base = `${await app.getUrl()}/internal/identity/legal-documents`;
    const send = async (path: string, permission: string, body?: unknown) => {
      const answer = await fetch(base + path, {
        method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body),
        headers: { ...realm.headers(permission), ...(body === undefined ? {} : { "content-type": "application/json" }) },
      });
      return { status: answer.status, body: (await answer.json()) as any };
    };
    assert.equal((await send("", "legal_text:view")).body.documents.length, 5);
    for (const permission of ["legal_text:manage", "legal_text:publish", "kyc:decide"]) assert.equal((await send("", permission)).status, 403, permission);
    assert.equal((await send("/versions?kind=terms", "legal_text:view")).body.versions.length, 4);
    assert.equal((await send("/versions?kind=other", "legal_text:view")).status, 400);
    assert.equal((await send("/text?kind=terms&version=1", "legal_text:view")).body.content.en[0].title, "Synthetic terms");
    assert.equal((await send(`/drafts/${draftId}?revision=1`, "legal_text:view")).body.shown.revision, 1);
    assert.equal((await send("/acceptance-report", "legal_text:view")).body.texts.length, 2);
    const long = draft("company_documents", 0, { content: { ...consent, textFa: "الف ".repeat(45_000) } });
    assert.equal((await send("/save", "legal_text:view", long)).status, 403);
    for (const wrong of [{ requiresAcceptance: "false" }, { requiresAcceptance: undefined }, { baseRevision: -1 }, { draftId: "x" }, { validFrom: "today" }, { content: "x" }, { extra: 1 }]) {
      assert.equal((await send("/save", "legal_text:manage", { ...long, ...wrong })).status, 400, JSON.stringify(wrong));
    }
    const saved = await send("/save", "legal_text:manage", long);
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const step = { draftId: saved.body.draftId, revision: 1 };
    assert.equal((await send("/submit", "legal_text:publish", step)).status, 403);
    assert.equal((await send("/submit", "legal_text:manage", step)).body.status, "submitted");
    assert.equal((await send("/publish", "legal_text:manage", { ...step, ...references })).status, 403);
    const own = await send("/publish", "legal_text:publish", { ...step, ...references });
    assert.deepEqual([own.status, own.body.code], [409, "SECOND_PERSON_REQUIRED"]);
    assert.equal((await send("/return", "legal_text:publish", { ...step, reason: "Again" })).body.status, "returned");
    // The stop of registration on Stage: its own permission and a reason. Nothing is ended outside Stage.
    for (const permission of ["legal_text:view", "legal_text:manage"]) assert.equal((await send("/end-test-texts", permission, { reason: "Synthetic" })).status, 403, permission);
    for (const body of [{}, { reason: " " }, { reason: "x".repeat(501) }]) assert.equal((await send("/end-test-texts", "legal_text:publish", body)).status, 400);
    assert.equal((await send("/end-test-texts", "legal_text:publish", { reason: "Synthetic" })).body.code, "TEST_TEXTS_CLOSED");
  } finally {
    await app.close();
  }
  console.log("legal document tests passed");
}

run().then(closePool, async (err) => {
  console.error(err);
  await closePool();
  process.exit(1);
});
