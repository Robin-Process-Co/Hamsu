/** One or two people for a company approval (D-352): default, change, history and effect. Isolated database. */
import "reflect-metadata";
import { strict as assert } from "assert";
import { HttpException, Module, ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { v4 as uuidv4 } from "uuid";
import { ApprovalModeController } from "./approval-mode.controller";
import { approvalModes, setApprovalMode } from "./approval-mode";
import { query } from "./db";
import { closePool, resetIdentitySchemaForTests } from "./otp/otp-test-harness";
import { SupportService } from "./support.service";

const { adminRealm } = require("../../../packages/shared/test/admin-tokens.cjs");
const CLIENT = "hamsu-admin-kyc-command";
const AUDIENCE = "hamsu-identity-kyc-command";
const support = new SupportService();

async function code(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return "ok";
  } catch (err) {
    if (!(err instanceof HttpException)) throw err;
    return (err.getResponse() as { code: string }).code;
  }
}

/** A signing-authority case under review: its approval needs no provider evidence and activates nobody by itself. */
async function authorityCase(): Promise<string> {
  const [user, org, authority, id] = [uuidv4(), uuidv4(), uuidv4(), uuidv4()];
  await query(
    `INSERT INTO user_account (user_account_id, account_category, email, registration_lifecycle, status, is_foreign, created_at, updated_at)
     VALUES ($1,'legal_entity_operator',$2,'active_restricted','active',FALSE,NOW(),NOW())`, [user, `${user}@example.test`]);
  await query(
    `INSERT INTO organization (organization_id, legal_name, country_of_incorporation, company_registration_info, created_at, updated_at)
     VALUES ($1,'Synthetic Co','IR','synthetic',NOW(),NOW())`, [org]);
  await query(
    `INSERT INTO organization_operator (user_account_id, organization_id, ceo_full_name, ceo_identity_info, created_at)
     VALUES ($1,$2,'Synthetic CEO','synthetic',NOW())`, [user, org]);
  await query(
    `INSERT INTO representative_authority (representative_authority_id, organization_id, user_account_id, status, created_at, updated_at)
     VALUES ($1,$2,$3,'pending',NOW(),NOW())`, [authority, org, user]);
  await query(
    `INSERT INTO verification_case (verification_case_id, party_type, party_id, user_account_id, case_kind, status, created_at, updated_at)
     VALUES ($1,'legal_entity',$2,$3,'authority','under_review',NOW(),NOW())`, [id, authority, user]);
  return id;
}
const approve = (operator: string, id: string, superAdmin = false) =>
  support.decideVerificationCase(operator, { verificationCaseId: id, outcome: "approved", reason: "Reviewed" }, superAdmin);
const outcomes = async (id: string) => (await query<{ outcome: string }>(
  `SELECT outcome FROM verification_decision_audit WHERE verification_case_id = $1 ORDER BY decided_at`, [id])).rows.map((row) => row.outcome);

const sole = async (id: string) => (await query<{ sole_approval: boolean | null }>(
  `SELECT sole_approval FROM verification_decision_audit WHERE verification_case_id = $1 ORDER BY decided_at`, [id])).rows.map((row) => row.sole_approval);

const AWAITING = { decided: false, outcome: "awaiting_second_approval" };
const APPROVED = { decided: true, outcome: "approved" };
const set = (approvers: 1 | 2) => setApprovalMode("sa", { process: "company_approval", approvers, reason: "Synthetic" });

@Module({ controllers: [ApprovalModeController] })
class OnlyApprovalMode {}

async function run() {
  await resetIdentitySchemaForTests();
  assert.deepEqual(await approvalModes(), {
    modes: ["company_approval", "legal_text", "evidence_policy"].map((process) => ({ process, approvers: 1, isDefault: true, history: [] })),
  });

  // Default: the Super Admin alone, everybody else with a second person.
  const alone = await authorityCase();
  assert.deepEqual(await approve("sa", alone, true), APPROVED);
  assert.deepEqual([await outcomes(alone), await sole(alone)], [["approved"], [true]]);
  const shared = await authorityCase();
  assert.deepEqual(await approve("op", shared), AWAITING);
  assert.equal(await code(approve("op", shared)), "SECOND_APPROVER_REQUIRED");
  assert.deepEqual(await approve("sa", shared, true), APPROVED);
  assert.deepEqual(await sole(shared), [null, false], "two people approved, although one would have been enough");
  const pair = await authorityCase();
  assert.deepEqual(await approve("op", pair), AWAITING);
  assert.deepEqual(await approve("op-two", pair), APPROVED);
  assert.deepEqual(await sole(pair), [null, false]);
  const refusedCase = await authorityCase();
  await support.decideVerificationCase("sa", { verificationCaseId: refusedCase, outcome: "rejected", reason: "Reviewed" }, true);
  assert.deepEqual(await sole(refusedCase), [null], "one person is always enough to reject");

  // Two people: the Super Admin too. A change of the setting decides nothing.
  assert.equal(await code(set(1)), "APPROVAL_MODE_UNCHANGED");
  assert.deepEqual(await set(2), { process: "company_approval", approvers: 2 });
  const waiting = await authorityCase();
  assert.deepEqual(await approve("sa", waiting, true), AWAITING);
  assert.equal(await code(approve("sa", waiting, true)), "SECOND_APPROVER_REQUIRED");
  const byOther = await authorityCase();
  assert.deepEqual(await approve("op", byOther), AWAITING);
  await set(1);
  assert.deepEqual([await outcomes(waiting), await outcomes(byOther)], [["first_approval"], ["first_approval"]]);
  assert.equal(await code(approve("op", byOther)), "SECOND_APPROVER_REQUIRED", "one person means the Super Admin only");
  assert.deepEqual(await approve("sa", waiting, true), APPROVED, "their own first approval no longer stands in the way");
  assert.equal((await approvalModes()).modes[1].isDefault, true, "each process has its own setting");
  assert.deepEqual(await sole(waiting), [null, true]);
  // Back to two: a first approval of another person still counts, a decided case stays decided.
  await set(2);
  assert.deepEqual(await approve("sa", byOther, true), APPROVED);
  assert.equal(await code(approve("op", alone)), "CASE_ALREADY_DECIDED");

  // The history keeps every change; two changes at once leave one.
  assert.deepEqual((await Promise.all([1, 2].map(() => code(set(1))))).sort(), ["APPROVAL_MODE_UNCHANGED", "ok"]);
  const { modes: [mode] } = await approvalModes();
  assert.deepEqual([mode.approvers, mode.isDefault, mode.history.map((row) => row.approvers), mode.history[0].changedBy], [1, false, [1, 2, 1, 2], "sa"]);
  for (const change of ["DELETE FROM approval_mode_change", "UPDATE approval_mode_change SET approvers = 1", "TRUNCATE approval_mode_change"]) {
    await assert.rejects(query(change), /permanent/);
  }

  // Over HTTP: the Super Admin's own token, and nothing but one or two.
  const realm = adminRealm({ audience: AUDIENCE, clientId: CLIENT });
  Object.assign(process.env, realm.environment, { KYC_COMMAND_CLIENT_ID: CLIENT, KYC_COMMAND_AUDIENCE: AUDIENCE });
  const app = await NestFactory.create(OnlyApprovalMode, { logger: false });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
  await app.listen(0, "127.0.0.1");
  try {
    const url = `${await app.getUrl()}/internal/identity/approval-modes`;
    const send = async (superAdmin: boolean, body?: unknown) => {
      const answer = await fetch(url, {
        method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined,
        headers: { ...realm.headers("kyc:decide", superAdmin ? { realm_access: { roles: ["super_admin"] } } : {}), ...(superAdmin ? { "x-admin-super-admin": "true" } : {}), ...(body ? { "content-type": "application/json" } : {}) },
      });
      return { status: answer.status, body: (await answer.json()) as any };
    };
    const two = { process: "company_approval", approvers: 2, reason: "Synthetic" };
    assert.deepEqual([(await send(false)).status, (await send(false, two)).status], [403, 403]);
    assert.equal((await send(true)).body.modes[0].approvers, 1);
    for (const wrong of [{ approvers: 0 }, { approvers: 3 }, { approvers: null }, { process: "other" }, { reason: "" }, { reason: "  " }, { extra: 1 }]) {
      assert.equal((await send(true, { ...two, ...wrong })).status, 400, JSON.stringify(wrong));
    }
    assert.deepEqual((await send(true, two)).body, { process: "company_approval", approvers: 2 });
    assert.equal((await send(true, two)).status, 409);
  } finally {
    await app.close();
  }
  console.log("approval mode tests passed");
}

run().then(closePool, async (err) => {
  console.error(err);
  await closePool();
  process.exit(1);
});
