/** The test texts of Stage (D-362 item 3): who sees and accepts them, and that they never meet the real ones. Isolated database, synthetic. */
import "reflect-metadata";
import { strict as assert } from "assert";
import { HttpException, Module, ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { v4 as uuidv4 } from "uuid";
import { query, queryOn, withTransaction } from "../db";
import { closePool, resetIdentitySchemaForTests } from "../otp/otp-test-harness";
import { ParticipationContextService } from "../participation/participation-context.service";
import { RegisterController } from "../register.controller";
import { RegistrationService } from "../registration.service";
import { SessionService } from "../session.service";
import { requireIdentityConsent } from "./identity-consent";
import {
  legalAcceptanceReport, legalDocuments, legalDocumentText, legalDocumentVersions, publishDraft, returnDraft, saveDraft, submitDraft, type LegalDocumentKind,
} from "./legal-document";
import { LegalAcceptanceController } from "./legal.controller";
import {
  acceptLegalText, dueLegalTexts, endTestRegistration, legalAcceptances, legalText, legalTextVersions, ownTestText, recordRegistrationAcceptance, requireTestRegistrationOpen, versionsForRegistration,
} from "./legal-text";
import { publishConsent, publishLegalText, publishTestTexts } from "./legal-text.test-helper";

const code = (work: Promise<unknown>) => work.then(() => "ok", (err) => {
  if (!(err instanceof HttpException)) throw err;
  return (err.getResponse() as { code: string }).code;
});
async function account(email = `${uuidv4()}@example.test`): Promise<string> {
  const id = uuidv4();
  await query(
    `INSERT INTO user_account (user_account_id, account_category, email, registration_lifecycle, status, is_foreign, created_at, updated_at)
     VALUES ($1,'non_iranian_individual',$2,'active_restricted','active',TRUE,NOW(),NOW())`, [id, email]);
  return id;
}
const on = (environment: string) => { process.env.HAMSU_APP_ENV = environment; };
const texts = (fa = "[آزمایشی] متن", en = "[TEST] Text") => ({ fa: [{ title: fa, paragraphs: ["بند"] }], en: [{ title: en, paragraphs: ["Paragraph"] }] });

const registration = new RegistrationService({} as never, {} as never, {} as never, {} as never);
let signedIn = "";
@Module({
  controllers: [RegisterController, LegalAcceptanceController],
  providers: [{ provide: RegistrationService, useValue: registration }, { provide: SessionService, useValue: { loadActiveSession: async () => ({ userAccountId: signedIn }) } }],
})
class OnlyTexts {}

async function run() {
  await resetIdentitySchemaForTests();
  const today = (await query<{ d: string }>(`SELECT to_char(NOW() AT TIME ZONE 'Asia/Tehran', 'YYYY-MM-DD') AS d`)).rows[0].d;
  const write = async (kind: LegalDocumentKind, content: unknown = texts(), requiresAcceptance = true) => {
    const { draftId, revision } = await saveDraft("writer", { kind, baseRevision: 0, content, validFrom: today, requiresAcceptance, changeNote: "Synthetic" });
    return { draftId, revision };
  };
  const publish = async (kind: LegalDocumentKind) => {
    const draft = await write(kind);
    await submitDraft("writer", draft);
    return publishDraft("approver", { ...draft, approvalReference: "D-362", legalReviewReference: "none: test text" }, true);
  };
  const contexts = new ParticipationContextService();
  const asked = async (user: string) => (await contexts.forAccount(user)).participant.reasons.includes("LEGAL_TEXT_NOT_ACCEPTED");

  // ---- they exist on Stage only ----
  for (const environment of ["production", "development", ""]) {
    on(environment);
    assert.equal(await code(write("test_terms")), "TEST_TEXTS_CLOSED", environment);
    assert.equal((await legalDocuments("writer")).documents.some((row) => row.kind.startsWith("test_")), false);
  }
  on("stage");
  process.env.REGISTRATION_TEST_MAILBOXES = "box@example.test";
  const owner = await account("box@example.test"); // registered before, with the address of a listed mailbox
  assert.deepEqual((await legalDocuments("writer")).documents.map((row) => row.kind).slice(-2), ["test_privacy", "test_terms"]);

  // ---- each text says that it is a test, in both languages; the database holds it as well ----
  const unmarked = await write("test_terms", texts("متن", "[TEST] Text"));
  assert.equal(await code(submitDraft("writer", unmarked)), "TEST_LABEL_MISSING");
  const marked = await saveDraft("writer", { kind: "test_terms", draftId: unmarked.draftId, baseRevision: 1, content: texts(), validFrom: today, requiresAcceptance: true, changeNote: "Synthetic" });
  await submitDraft("writer", marked);
  on("production");
  assert.equal(await code(publishDraft("approver", { ...marked, approvalReference: "D-362", legalReviewReference: "none" }, true)), "TEST_TEXTS_CLOSED");
  assert.equal(await code(returnDraft("approver", { ...marked, reason: "Synthetic" })), "TEST_TEXTS_CLOSED");
  on("stage");
  assert.equal(await code(registration.texts("box@example.test")), "LEGAL_TEXT_NOT_PUBLISHED");
  assert.equal(await code(publishDraft("approver", { ...marked, approvalReference: "D-362", legalReviewReference: "none" })), "SUPER_ADMIN_ONLY", "the permission alone opens no registration");
  await publishDraft("approver", { ...marked, approvalReference: "D-362", legalReviewReference: "none: test text" }, true);
  await assert.rejects(query(
    `INSERT INTO test_legal_text_version (kind, version_number, sections, valid_from, requires_acceptance, published_by, approval_reference)
     VALUES ('terms',9,$1,NOW()::date,TRUE,'x','x')`, [JSON.stringify(texts("[آزمایشی] متن", "Text"))]), /label_check/);

  // ---- registration: both or none, for a test mailbox only, and never with the real texts ----
  assert.equal(await code(registration.texts("box@example.test")), "LEGAL_TEXT_NOT_PUBLISHED", "one alone is none");
  assert.equal((await publish("test_privacy")).version, "1");
  const shown = await registration.texts("Box+1@example.test");
  assert.deepEqual([shown.test, shown.terms.version, shown.privacy.version, shown.terms.sections.en[0].title], [true, "1", "1", "[TEST] Text"]);
  assert.equal(await code(registration.texts("somebody@example.test")), "REGISTRATION_TEST_ONLY");
  const said = { termsVersion: "1", privacyVersion: "1", legalLanguage: "fa", testTexts: true };
  const accepted = await versionsForRegistration(said);
  assert.deepEqual(accepted, said, "kept with the request, so the password step asks for the same texts");
  assert.equal(await code(versionsForRegistration({ ...said, termsVersion: "2" })), "LEGAL_TEXT_CHANGED");
  for (const testTexts of [undefined, false, "true"]) assert.equal(await code(versionsForRegistration({ ...said, testTexts })), "LEGAL_TEXT_CHANGED", "a page that showed other texts");
  const tester = await account();
  await withTransaction((client) => recordRegistrationAcceptance(queryOn(client), tester, accepted, new Date()));
  assert.equal((await query(`SELECT 1 FROM legal_text_acceptance`)).rowCount, 0);

  // ---- nobody else meets them: not the public pages, not an account that was not registered with them ----
  assert.deepEqual([await legalText("terms"), await legalText("terms", "1"), await legalTextVersions("privacy")], [null, null, []]);
  assert.deepEqual(await legalAcceptances(owner), { due: [], accepted: [] }, "also when its mailbox is a listed one");
  assert.equal(await asked(owner), false);
  assert.equal(await ownTestText(owner, "terms", "1"), null);
  for (const test of [true, false]) assert.equal(await code(acceptLegalText(owner, { kind: "terms", version: "1", language: "fa", test })), "LEGAL_TEXT_CHANGED");
  assert.deepEqual(await legalAcceptanceReport(), { texts: [] });
  const { rows: [testPolicy] } = await query<{ id: string }>(`SELECT legal_text_version_id AS id FROM test_legal_text_version WHERE kind = 'privacy'`);
  await assert.rejects(publishConsent("passport", 1, testPolicy.id), /foreign key/, "no consent is built on a test text");
  assert.equal(await code(requireIdentityConsent(tester, "passport")), "CONSENT_NOT_AVAILABLE");

  // ---- a tester reads what was accepted, and is asked again by a version that says so ----
  assert.deepEqual((await legalAcceptances(tester)).accepted.map((row) => [row.kind, row.version, row.test]), [["privacy", "1", true], ["terms", "1", true]]);
  assert.equal((await ownTestText(tester, "terms", "1"))?.sections.fa[0].title, "[آزمایشی] متن");
  assert.equal(await ownTestText(tester, "terms", "2"), null);
  assert.deepEqual([await dueLegalTexts(tester), await asked(tester)], [[], false]);
  await publishTestTexts(2, false);
  assert.deepEqual(await dueLegalTexts(tester), [], "a correction of wording asks nobody");
  await publishTestTexts(3);
  assert.deepEqual((await legalAcceptances(tester)).due, [{ kind: "privacy", version: "3", test: true }, { kind: "terms", version: "3", test: true }]);
  assert.equal(await asked(tester), true);
  assert.equal((await ownTestText(tester, "terms", "3"))?.version, "3", "readable before it is accepted");
  assert.equal(await code(acceptLegalText(tester, { kind: "terms", version: "3", language: "en" })), "LEGAL_TEXT_CHANGED", "the page has to say that it showed a test text");
  for (const kind of ["terms", "privacy"] as const) assert.equal((await acceptLegalText(tester, { kind, version: "3", language: "en", test: true })).test, true);
  assert.equal(await asked(tester), false);

  // ---- real texts beside them: a test acceptance counts for nothing there ----
  await publishLegalText("privacy", 1);
  await publishLegalText("terms", 1);
  assert.deepEqual((await dueLegalTexts(owner)).length, 2, "the real texts are for the others");
  assert.deepEqual(await dueLegalTexts(tester), [], "and a tester has the test texts on Stage");
  const real = { termsVersion: "1", privacyVersion: "1", legalLanguage: "fa" };
  assert.equal(await code(versionsForRegistration(real)), "LEGAL_TEXT_CHANGED", "registration on Stage still names the test texts");
  on("production");
  assert.deepEqual(await versionsForRegistration(real), real);
  assert.equal(await code(versionsForRegistration({ ...real, testTexts: true })), "LEGAL_TEXT_CHANGED");
  assert.equal((await dueLegalTexts(tester)).length, 2, "elsewhere the real ones are due for everybody");
  assert.equal(await code(registration.texts("box@example.test")), "LEGAL_TEXT_NOT_FOUND");
  assert.equal((await legalAcceptances(tester)).accepted.length, 4, "what was accepted stays readable");
  on("staging"); // an unknown name: limited like Stage, and without any text
  assert.equal(await code(registration.texts("box@example.test")), "LEGAL_TEXT_NOT_PUBLISHED");
  assert.equal(await code(versionsForRegistration(said)), "LEGAL_TEXT_NOT_PUBLISHED");
  on("stage");

  // ---- the Panel: versions of their own, and the records are permanent ----
  const versions = (await legalDocumentVersions("test_terms")).versions;
  assert.deepEqual(versions.map((row) => [row.version, row.acceptedBy, row.draftId !== null]), [["3", 1, false], ["2", 0, false], ["1", 1, true]]);
  assert.equal((await legalDocumentVersions("terms")).versions.length, 1);
  assert.deepEqual((await legalDocumentText("test_terms", "1")).content, texts());
  const listed = (await legalDocuments("writer")).documents.find((row) => row.kind === "test_terms")!;
  assert.deepEqual([listed.current?.version, listed.inEffect], ["3", true]);
  for (const table of ["test_legal_text_version", "test_legal_text_acceptance"]) {
    for (const change of [`DELETE FROM ${table}`, `TRUNCATE ${table} CASCADE`]) await assert.rejects(query(change), change);
  }

  // ---- over HTTP ----
  const app = await NestFactory.create(OnlyTexts, { logger: false });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
  await app.listen(0, "127.0.0.1");
  try {
    const base = await app.getUrl();
    const post = (email: unknown) => fetch(`${base}/api/v1/auth/register/texts`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email }) });
    const answer = await post("box+2@example.test");
    assert.deepEqual([answer.status, answer.headers.get("cache-control"), (await answer.json()).test], [200, "no-store", true]);
    assert.deepEqual([(await post("somebody@example.test")).status, (await post("no address")).status], [403, 400]);
    signedIn = tester;
    const own = (search: string) => fetch(`${base}/api/v1/auth/legal-acceptance/text?${search}`, { headers: { cookie: `__Host-hamsu_session=${uuidv4()}` } });
    const words = await own("kind=terms&version=1&test=true");
    assert.deepEqual([words.status, (await words.json()).version?.version], [200, "1"]);
    assert.equal((await own("kind=terms&version=1")).status, 400, "only test texts are read there");
    signedIn = owner;
    assert.equal((await own("kind=terms&version=1&test=true")).status, 404);
  } finally {
    await app.close();
  }

  // ---- the stop: nobody registers and no code is sent until both texts are published again; accounts stay ----
  const now3 = { ...said, termsVersion: "3", privacyVersion: "3" };
  assert.deepEqual(await versionsForRegistration(now3), now3);
  await requireTestRegistrationOpen();
  for (const environment of ["production", "development", ""]) {
    on(environment);
    assert.equal(await code(endTestRegistration("operator", "Synthetic")), "TEST_TEXTS_CLOSED", environment);
  }
  on("production");
  await requireTestRegistrationOpen(); // elsewhere it asks nothing
  on("stage");
  const due = await dueLegalTexts(tester);
  await endTestRegistration("operator", "Synthetic stop");
  const shut = async () => [await code(registration.texts("box@example.test")), await code(versionsForRegistration(now3)), await code(requireTestRegistrationOpen())];
  assert.deepEqual(await shut(), Array(3).fill("LEGAL_TEXT_NOT_PUBLISHED"));
  assert.deepEqual([await dueLegalTexts(tester), await asked(tester), (await legalAcceptances(tester)).accepted.length], [due, false, 4], "an account goes on as before");
  assert.equal((await ownTestText(tester, "terms", "1"))?.version, "1");
  const state = async () => (await legalDocuments("writer")).documents.filter((row) => row.kind.startsWith("test_")).map((row) => [row.inEffect, (row as { ended?: boolean }).ended]);
  assert.deepEqual(await state(), [[false, true], [false, true]]);
  assert.equal((await legalText("terms"))?.version, "1", "the real texts are untouched");
  await publish("test_terms");
  assert.deepEqual(await shut(), Array(3).fill("LEGAL_TEXT_NOT_PUBLISHED"), "one alone is none");
  await publish("test_privacy");
  assert.equal((await registration.texts("box@example.test")).terms.version, "4");
  assert.deepEqual(await state(), [[true, false], [true, false]]);
  for (const change of ["UPDATE test_registration_end SET reason = 'x'", "DELETE FROM test_registration_end", "TRUNCATE test_registration_end"]) await assert.rejects(query(change), change);
  console.log("test legal text tests passed");
}

run().then(closePool, async (err) => {
  console.error(err);
  await closePool();
  process.exit(1);
});
