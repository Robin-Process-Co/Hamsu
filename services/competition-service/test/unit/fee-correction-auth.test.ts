import assert from "node:assert/strict";
import { readFileSync } from "fs";
import { join } from "path";
import * as adminCommand from "../../src/infra/admin-command";
import type { DomainError } from "../../src/infra/errors";
import { test } from "../harness";

const read = (path: string) => readFileSync(join(__dirname, "../../src", path), "utf8").replace(/\r\n/g, "\n");

test("financial commands D-168: closed until operator authentication is integrated; nothing a caller states opens them", () => {
  assert.throws(() => adminCommand.refuseFinancialCommand(), (e: DomainError) => e.code === "FINANCIAL_COMMAND_DISABLED" && e.getStatus() === 503);
  // No function accepts an authority stated by the caller, and no header carries one.
  assert.equal("requireSuperAdminAuthority" in adminCommand, false);
  assert.equal("SUPER_ADMIN_AUTHORITY" in adminCommand, false);
  for (const file of ["infra/admin-command.ts", "http/fees-internal.controller.ts", "http/internal.controller.ts"]) {
    assert.equal(/x-admin-authority|super_admin_singleton/.test(read(file)), false, file);
  }
  // The command has no entry in the permission-key map, so the ordinary command gate cannot open it either.
  for (const command of ["fee.payment_confirmation.withdraw", "fees.withdraw", "volume_ledger.correct"]) {
    assert.throws(() => adminCommand.requireCommandPermission(command, "opportunity:cancel"), (e: DomainError) => e.code === "PERMISSION_KEY_NOT_APPROVED");
  }
});

test("financial routes D-168: every handler goes through the closed gate before it reads or writes anything", () => {
  const source = read("http/fees-internal.controller.ts");
  const gate = source.slice(source.indexOf("private async superAdmin"), source.indexOf("@Post("));
  const caller = gate.indexOf("requireMarketCommandCaller(");
  const refuse = gate.indexOf("return refuseFinancialCommand();");
  assert.ok(caller > 0 && refuse > caller);
  // Nothing follows the refusal inside the gate.
  assert.match(gate.slice(refuse), /^return refuseFinancialCommand\(\);\n  \}\n/);
  const handlers = source.slice(source.indexOf("@Post(")).split(/\n  async /).slice(1);
  assert.equal(handlers.length, 2);
  for (const handler of handlers) assert.ok(/^\w+\(.*\) \{\n    (const actorId = )?await this\.superAdmin\(headers\);/.test(handler), handler.slice(0, 80));
  assert.equal(/requireCommandPermission|requireOperatorId|x-admin-operator-id/.test(source), false);
  assert.ok(source.includes('@Controller("internal/marketplace/fees")'));
});
