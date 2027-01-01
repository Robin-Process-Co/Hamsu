/**
 * Admin commands of identity-service (D-141, D-161): both tokens, the exact permission or the
 * Super Admin role, and single use of the operator token. Local keys; no live identity provider.
 */
import "reflect-metadata";
import { strict as assert } from "assert";
import { readFileSync } from "fs";
import { join } from "path";
import { PATH_METADATA } from "@nestjs/common/constants";
import { authorizeKeyedCommand, authorizeSuperAdminCommand } from "./admin-command";
import { ApprovalModeController } from "./approval-mode.controller";
import { SyntheticAccountController } from "./participation/synthetic-account.controller";
import { getPool, query } from "./db";
import { DocumentScanController } from "./kyc/document-scan.controller";
import { KycCommandController } from "./kyc/kyc-command.controller";
import { LegalDocumentController } from "./legal/legal-document.controller";
import { CategoryCorrectionCommandController } from "./category/category-correction.controller";
import { EvidencePolicyController } from "./policy/evidence-policy.controller";
import { PrivacyRequestCommandController } from "./privacy/privacy-request.controller";
import { SupportController } from "./support.controller";

const { adminRealm } = require("../../../packages/shared/test/admin-tokens.cjs");
const CLIENT = "hamsu-admin-kyc-command";
const AUDIENCE = "hamsu-identity-kyc-command";

async function run() {
  const realm = adminRealm({ audience: AUDIENCE, clientId: CLIENT });
  Object.assign(process.env, realm.environment, { KYC_COMMAND_CLIENT_ID: CLIENT, KYC_COMMAND_AUDIENCE: AUDIENCE });
  // The migration's own statements, so the test does not depend on the order of the schema tests.
  await query("DROP TABLE IF EXISTS operator_token_use");
  await getPool().query(readFileSync(join(__dirname, "../flyway/sql/V11__operator_token_use.sql"), "utf8"));
  const outcome = (p: Promise<{ operatorId: string }>) => p.then((c) => c.operatorId, (e) => (e.getResponse?.() as { code?: string })?.code ?? String(e));

  const decide = (headers: Record<string, unknown>) => outcome(authorizeKeyedCommand(headers as never, "kyc.final_decision", "sensitive"));
  assert.equal(await decide(realm.headers("kyc:decide")), "operator-7");
  assert.equal(await decide({}), "COMMAND_AUTH_REQUIRED");
  for (const stated of [undefined, "kyc:preliminary:review", "*", "super_admin", "kyc:decide "]) {
    assert.equal(await decide(realm.headers(stated, { realm_access: { roles: ["super_admin"] } })), "PERMISSION_KEY_NOT_APPROVED", String(stated));
  }
  assert.equal(await decide({ ...realm.headers("kyc:decide"), "x-admin-operator-id": "operator-8" }), "OPERATOR_MISMATCH");
  const once = realm.headers("kyc:decide");
  assert.equal(await decide(once), "operator-7");
  assert.equal(await decide(once), "OPERATOR_TOKEN_REPLAYED");
  assert.equal(await outcome(authorizeKeyedCommand(realm.headers("kyc:decide"), "kyc.request_missing_information", "sensitive")), "PERMISSION_KEY_NOT_APPROVED");
  assert.equal(await outcome(authorizeKeyedCommand(realm.headers("kyc:preliminary:review"), "kyc.activate_representative", "sensitive")), "PERMISSION_KEY_NOT_APPROVED");

  // A read of the monitoring section needs its own key, and may reuse its token.
  const monitor = (headers: Record<string, unknown>) => outcome(authorizeKeyedCommand(headers as never, "documents.scan_status", "read"));
  assert.equal(await monitor(realm.headers("kyc:decide")), "PERMISSION_KEY_NOT_APPROVED");
  const watching = realm.headers("system_monitoring:view");
  assert.deepEqual([await monitor(watching), await monitor(watching)], ["operator-7", "operator-7"]);

  // Support: the realm role inside the verified token and the statement of the Admin backend, both.
  const support = (headers: Record<string, unknown>, kind: "read" | "sensitive" = "read") =>
    outcome(authorizeSuperAdminCommand(headers as never, "support.tickets.list", kind));
  assert.equal(await support(realm.headers("super_admin")), "PERMISSION_KEY_NOT_APPROVED");
  const role = { realm_access: { roles: ["super_admin"] } };
  const stated = { "x-admin-super-admin": "true" };
  for (const half of [realm.headers(undefined, role), { ...realm.headers(undefined, role), "x-admin-super-admin": "1" }, { ...realm.headers("super_admin"), ...stated }]) {
    assert.equal(await support(half), "PERMISSION_KEY_NOT_APPROVED");
  }
  const superAdmin = { ...realm.headers(undefined, role), ...stated };
  const keyed = async (headers: Record<string, unknown>) => (await authorizeKeyedCommand(headers as never, "kyc.final_decision", "sensitive")).superAdmin;
  assert.deepEqual([
    await keyed(realm.headers("kyc:decide", role)), await keyed({ ...realm.headers("kyc:decide"), ...stated }), await keyed({ ...realm.headers("kyc:decide", role), ...stated }),
  ], [false, false, true]);
  assert.equal(await support(superAdmin), "operator-7");
  assert.equal(await support(superAdmin), "operator-7", "a read may reuse its token");
  assert.equal(await support(superAdmin, "sensitive"), "operator-7");
  assert.equal(await support(superAdmin, "sensitive"), "OPERATOR_TOKEN_REPLAYED");

  // Every Admin route of this service is internal; every handler authorizes before anything else.
  for (const controller of [SupportController, KycCommandController, DocumentScanController, ApprovalModeController, LegalDocumentController, PrivacyRequestCommandController, CategoryCorrectionCommandController, EvidencePolicyController, SyntheticAccountController]) {
    const proto = controller.prototype as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    const handlers = Object.getOwnPropertyNames(proto).filter((name) => name !== "constructor" && Reflect.hasMetadata(PATH_METADATA, proto[name]));
    assert.ok(handlers.length > 0);
    for (const name of handlers) {
      const route = [controller, proto[name]].map((target) => String(Reflect.getMetadata(PATH_METADATA, target)).replace(/^\/+|\/+$/g, "")).filter(Boolean).join("/");
      assert.match(route, /^internal\/identity\//, name);
      const untouchable = new Proxy({}, { get: () => { throw new Error("the service was reached"); } });
      await assert.rejects(async () => proto[name].call({ support: untouchable }, { headers: {} }, { headers: {} }), (e: any) => e.getStatus?.() === 401, name);
    }
  }
  await getPool().end();
  console.log("admin-command.test.ts: ok");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
