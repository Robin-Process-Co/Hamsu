/** Versions of the evidence policy for foreign parties (D-318, D-356): content, one or two people, history. Isolated database. */
import "reflect-metadata";
import { strict as assert } from "assert";
import { HttpException, Module, ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { setApprovalMode } from "../approval-mode";
import { query } from "../db";
import { useLegalDocumentParser } from "../legal/legal-document.parser";
import { closePool, resetIdentitySchemaForTests } from "../otp/otp-test-harness";
import { approveEvidencePolicy, evidencePolicies, evidencePolicy, prepareEvidencePolicy, retireEvidencePolicy, type EvidenceRule } from "./evidence-policy";
import { EvidencePolicyController } from "./evidence-policy.controller";

const { adminRealm } = require("../../../../packages/shared/test/admin-tokens.cjs");
const CLIENT = "hamsu-admin-kyc-command";
const AUDIENCE = "hamsu-identity-kyc-command";

const PASSPORT: EvidenceRule = {
  partyType: "natural_person", scheme: "passport", issuingCountry: "DE", jurisdiction: "", issuingAuthority: "",
  characters: "letters_digits", minLength: 8, maxLength: 9, canEstablishParty: true,
};
const COMPANY: EvidenceRule = {
  partyType: "legal_entity", scheme: "company_registration", issuingCountry: "US", jurisdiction: "US-DE", issuingAuthority: "REG-A",
  characters: "digits", minLength: 7, maxLength: 7, canEstablishParty: true,
};
const LEI: EvidenceRule = {
  partyType: "legal_entity", scheme: "lei", issuingCountry: "", jurisdiction: "", issuingAuthority: "",
  characters: "letters_digits", minLength: 20, maxLength: 20, canEstablishParty: false,
};

async function code(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return "ok";
  } catch (err) {
    if (!(err instanceof HttpException)) throw err;
    const { code, field } = err.getResponse() as { code: string; field?: string };
    return field ? `${code}:${field}` : code;
  }
}
const prepare = (operator: string, basedOn: number, rules: unknown = [PASSPORT], changeNote = "Synthetic") =>
  prepareEvidencePolicy(operator, { basedOn, rules, changeNote });
const approve = (operator: string, version: number, superAdmin = false) =>
  approveEvidencePolicy(operator, { version, approvalReference: "Synthetic" }, superAdmin);
const mode = (approvers: 1 | 2) => setApprovalMode("sa", { process: "evidence_policy", approvers, reason: "Synthetic" });
const inForce = async () => (await evidencePolicies("reader")).inForce;

async function content() {
  assert.deepEqual(await evidencePolicies("sa"), { newest: 0, inForce: null, versions: [] });
  for (const [rules, field] of [
    [[], "rules"], [{}, "rules"], [Array(501).fill(PASSPORT), "rules"], [[null], "rules.0"], [[{ ...PASSPORT, valuePattern: ".*" }], "rules.0"],
    [[{ ...PASSPORT, partyType: "person" }], "rules.0.partyType"], [[{ ...PASSPORT, scheme: "ir_person_national_id" }], "rules.0.scheme"],
    [[{ ...PASSPORT, issuingCountry: "DEU" }], "rules.0.issuingCountry"], [[{ ...PASSPORT, issuingCountry: "" }], "rules.0.issuingCountry"],
    [[{ ...PASSPORT, issuingCountry: "ZZ" }], "rules.0.issuingCountry"], [[{ ...PASSPORT, jurisdiction: null }], "rules.0.jurisdiction"],
    [[{ ...PASSPORT, characters: "constructor" }], "rules.0.characters"], [[{ ...PASSPORT, minLength: 0 }], "rules.0.minLength"],
    [[{ ...PASSPORT, minLength: "8" }], "rules.0.minLength"], [[{ ...PASSPORT, maxLength: 7 }], "rules.0.maxLength"], [[{ ...PASSPORT, maxLength: 65 }], "rules.0.maxLength"],
    [[PASSPORT, { ...LEI, canEstablishParty: true }], "rules.1.canEstablishParty"],
    // The shape that the table asks for: an Iranian passport, a missing register, a passport for a company.
    [[{ ...PASSPORT, issuingCountry: "IR" }], "rules.0"], [[COMPANY, { ...COMPANY, issuingAuthority: "" }], "rules.1"], [[{ ...PASSPORT, partyType: "legal_entity" }], "rules.0"],
    [[PASSPORT, { ...PASSPORT, minLength: 9 }], "rules.1"],
  ] as Array<[unknown, string]>) {
    assert.equal(await code(prepare("sa", 0, rules)), `VALIDATION:${field}`, JSON.stringify(rules).slice(0, 200));
  }
  assert.equal(await code(prepare("sa", 0, [PASSPORT], "  ")), "VALIDATION:changeNote");
  assert.equal((await evidencePolicies("sa")).newest, 0, "a refused version leaves nothing");
}

async function approvals() {
  // One person: the Super Admin alone, everybody else with a second person.
  assert.deepEqual(await prepare("sa", 0, [PASSPORT, COMPANY, LEI]), { version: 1, status: "draft" });
  assert.equal(await inForce(), null, "a draft accepts nothing");
  assert.equal(await code(approve("sa", 1)), "SECOND_PERSON_REQUIRED", "the same person without the role");
  assert.deepEqual(await approve("sa", 1, true), { version: 1, status: "approved" });
  assert.equal(await code(approve("sa", 1, true)), "EVIDENCE_POLICY_NOT_OPEN");
  assert.equal(await code(approve("sa", 9, true)), "EVIDENCE_POLICY_NOT_FOUND");
  const first = await evidencePolicy("sa", 1);
  assert.deepEqual([first.status, first.soleApproval, first.isAuthor, first.approvedBy, first.effectiveUntil], ["approved", true, true, "sa", null]);
  assert.deepEqual(first.rules, [PASSPORT, COMPANY, LEI], "read back as it was written");

  // An older list prepares nothing, and an older draft is not put in force.
  assert.equal(await code(prepare("op", 0)), "EVIDENCE_POLICY_CHANGED");
  await prepare("op", 1);
  await prepare("op", 2);
  assert.equal(await code(approve("op-two", 2)), "EVIDENCE_POLICY_CHANGED");
  assert.equal(await code(approve("op", 3)), "SECOND_PERSON_REQUIRED");
  assert.equal(await inForce(), 1, "a refusal changes nothing");
  await approve("op-two", 3);
  assert.equal(await inForce(), 3);
  const [third, second, replaced] = (await evidencePolicies("op")).versions;
  assert.deepEqual([third.soleApproval, third.isAuthor, second.status, second.soleApproval], [false, true, "draft", null]);
  assert.deepEqual([replaced.status, replaced.retiredBy, replaced.retireReason], ["retired", "op-two", "Replaced by version 3"]);
  assert.equal(replaced.effectiveUntil, third.effectiveFrom, "no gap and no overlap");

  // Two people: the Super Admin too, in the service and in the table.
  await mode(2);
  await prepare("sa", 3);
  assert.equal(await code(approve("sa", 4, true)), "SECOND_PERSON_REQUIRED");
  await assert.rejects(query(
    `UPDATE identity_policy_version SET status = 'approved', approved_by = 'sa', approval_reference = 'x', approved_at = NOW(), sole_approval = TRUE WHERE policy_version = 4`),
  /second person/);
  await approve("op", 4);
  await mode(1);

  // Two approvals at once: one is done.
  await prepare("op", 4);
  assert.deepEqual((await Promise.all(["sa", "op-two"].map((who) => code(approve(who, 5))))).sort(), ["EVIDENCE_POLICY_NOT_OPEN", "ok"]);
  assert.deepEqual((await Promise.all(["sa", "op"].map((who) => code(prepare(who, 5))))).sort(), ["EVIDENCE_POLICY_CHANGED", "ok"]);
}

/** An approval beside another change: in either order one version at most is in force, and the setting of two people holds. */
async function atTheSameTime() {
  await prepare("op", 8);
  await approve("sa", 9);
  await prepare("op", 9);
  const [approved, ended] = await Promise.all([code(approve("sa", 10)), code(retireEvidencePolicy("op", { version: 9, reason: "Synthetic" }))]);
  assert.equal(approved, "ok");
  assert.ok(["ok", "EVIDENCE_POLICY_NOT_IN_FORCE"].includes(ended), ended);
  assert.equal(await inForce(), 10);

  await prepare("sa", 10);
  const [alone] = await Promise.all([code(approve("sa", 11, true)), mode(2)]);
  assert.ok(["ok", "SECOND_PERSON_REQUIRED"].includes(alone), alone);
  assert.equal(await inForce(), alone === "ok" ? 11 : 10);
  await prepare("sa", 11);
  assert.equal(await code(approve("sa", 12, true)), "SECOND_PERSON_REQUIRED");
  await mode(1);
}

async function endAndHistory() {
  assert.equal(await code(retireEvidencePolicy("op", { version: 6, reason: "Synthetic" })), "EVIDENCE_POLICY_NOT_IN_FORCE");
  assert.equal(await code(retireEvidencePolicy("op", { version: 5, reason: " " })), "VALIDATION:reason");
  assert.deepEqual(await retireEvidencePolicy("op", { version: 5, reason: "Synthetic" }), { version: 5, status: "retired" });
  assert.equal(await inForce(), null);
  for (const change of [
    "DELETE FROM identity_policy_version", "TRUNCATE identity_policy_version CASCADE", "TRUNCATE identity_evidence_rule CASCADE", "DELETE FROM identity_evidence_rule",
    "UPDATE identity_policy_version SET change_note = 'other' WHERE policy_version = 6", "UPDATE identity_policy_version SET retire_reason = 'other' WHERE policy_version = 5",
    "UPDATE identity_policy_version SET status = 'approved', approved_by = 'x', approval_reference = 'x', approved_at = NOW(), change_note = 'other' WHERE policy_version = 6",
  ]) {
    await assert.rejects(query(change), /permanent|only moves from draft|draft policy version only/, change);
  }
}

@Module({ controllers: [EvidencePolicyController] })
class OnlyEvidencePolicy {}

async function overHttp() {
  const realm = adminRealm({ audience: AUDIENCE, clientId: CLIENT });
  Object.assign(process.env, realm.environment, { KYC_COMMAND_CLIENT_ID: CLIENT, KYC_COMMAND_AUDIENCE: AUDIENCE });
  const app = await NestFactory.create<NestExpressApplication>(OnlyEvidencePolicy, { logger: false });
  useLegalDocumentParser(app);
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
  await app.listen(0, "127.0.0.1");
  const [PREPARE, APPROVE] = ["kyc:evidence_policy:prepare", "kyc:evidence_policy:approve"];
  try {
    const url = `${await app.getUrl()}/internal/identity/evidence-policies`;
    const send = async (key: string, path: string, body?: unknown, superAdmin = false) => {
      const answer = await fetch(url + path, {
        method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined,
        headers: { ...realm.headers(key, superAdmin ? { realm_access: { roles: ["super_admin"] } } : {}), ...(superAdmin ? { "x-admin-super-admin": "true" } : {}), ...(body ? { "content-type": "application/json" } : {}) },
      });
      return { status: answer.status, body: (await answer.json()) as any };
    };
    assert.deepEqual([(await send(PREPARE, "")).body.newest, (await send(APPROVE, "/1")).body.rules.length], [6, 3]);
    assert.deepEqual([(await send("kyc:decide", "")).status, (await send(PREPARE, "/x")).status, (await send(PREPARE, "/99")).status], [403, 400, 404]);
    const draft = { basedOn: 6, rules: [PASSPORT], changeNote: "Synthetic" };
    assert.equal((await send(APPROVE, "/prepare", draft)).status, 403, "each command has its own key");
    assert.equal((await send(PREPARE, "/prepare", { ...draft, preparedBy: "forged" })).status, 400);
    assert.deepEqual((await send(PREPARE, "/prepare", draft)).body, { version: 7, status: "draft" });
    assert.deepEqual((await evidencePolicy("reader", 7)).rules, [PASSPORT]);
    const approval = { version: 7, approvalReference: "Synthetic" };
    assert.equal((await send(PREPARE, "/approve", approval)).status, 403);
    assert.equal((await send(APPROVE, "/approve", approval)).body.code, "SECOND_PERSON_REQUIRED");
    assert.deepEqual((await send(APPROVE, "/approve", approval, true)).body, { version: 7, status: "approved" });
    assert.equal((await send(PREPARE, "/retire", { version: 7, reason: "Synthetic" })).status, 403);
    assert.equal((await send(APPROVE, "/retire", { version: 7, reason: "Synthetic" })).status, 200);

    // The largest version is above the usual body limit and still accepted, on this route only.
    const most = Array.from({ length: 500 }, (_, at) => ({ ...COMPANY, issuingAuthority: `SYNTHETIC-REGISTER-WITH-A-LONG-NAME-${at}` }));
    const largest = { basedOn: 7, rules: most, changeNote: "Synthetic" };
    assert.ok(JSON.stringify(largest).length > 100 * 1024);
    assert.deepEqual((await send(PREPARE, "/prepare", largest)).body, { version: 8, status: "draft" });
    assert.equal((await evidencePolicy("reader", 8)).rules.length, 500);
    assert.equal((await send(APPROVE, "/approve", { version: 8, approvalReference: "x".repeat(101 * 1024) }, true)).status, 413);
  } finally {
    await app.close();
  }
}

async function run() {
  await resetIdentitySchemaForTests();
  await content();
  await approvals();
  await endAndHistory();
  await overHttp();
  await atTheSameTime();
  console.log("evidence policy tests passed");
}

run().then(closePool, async (err) => {
  console.error(err);
  await closePool();
  process.exit(1);
});
