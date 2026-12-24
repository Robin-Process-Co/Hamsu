import assert from "node:assert/strict";
import { readFileSync } from "fs";
import { join } from "path";
import { requireCommandPermission, requireSuperAdminAuthority, SUPER_ADMIN_AUTHORITY } from "../../src/infra/admin-command";
import type { DomainError } from "../../src/infra/errors";
import { test } from "../harness";

const refused = (e: DomainError) => e.code === "SUPER_ADMIN_REQUIRED" && e.getStatus() === 403;

test("correction authority D-168: only the stated singleton Super Admin authority opens the command", () => {
  assert.doesNotThrow(() => requireSuperAdminAuthority(SUPER_ADMIN_AUTHORITY, undefined));
  for (const authority of [undefined, null, "", "super_admin", "SUPER_ADMIN_SINGLETON", "admin", true, ["super_admin_singleton"]]) {
    assert.throws(() => requireSuperAdminAuthority(authority, undefined), refused, String(authority));
  }
});

test("correction authority D-168: no permission key opens it, alone or next to the authority; it is not delegable", () => {
  for (const key of ["opportunity:cancel", "fee:correct", "finance:payment_confirmation:withdraw", "config:publish", "*", ""]) {
    assert.throws(() => requireSuperAdminAuthority(undefined, key), refused, key);
    // A caller that states a key is using the grantable path: refused even with the authority beside it.
    assert.throws(() => requireSuperAdminAuthority(SUPER_ADMIN_AUTHORITY, key), refused, key);
  }
  // The command has no entry in the key map either, so the ordinary command gate cannot be used for it.
  for (const command of ["fee.payment_confirmation.withdraw", "fees.withdraw", "volume_ledger.correct"]) {
    assert.throws(() => requireCommandPermission(command, "opportunity:cancel"), (e: DomainError) => e.code === "PERMISSION_KEY_NOT_APPROVED");
  }
});

test("correction route D-168: authenticates the service caller, then the authority, before anything is read or written", () => {
  const source = readFileSync(join(__dirname, "../../src/http/fees-internal.controller.ts"), "utf8");
  const gate = source.slice(source.indexOf("private async superAdmin"), source.indexOf("@Post("));
  const order = ["requireMarketCommandCaller(", "requireSuperAdminAuthority(", "requireOperatorId("].map((name) => gate.indexOf(name));
  assert.ok(order.every((at) => at > 0) && order[0] < order[1] && order[1] < order[2]);
  // Every handler of the controller goes through that gate first; none uses a permission key.
  const handlers = source.slice(source.indexOf("@Post(")).split(/\n  async /).slice(1);
  assert.equal(handlers.length, 2);
  for (const handler of handlers) assert.ok(/^\w+\(.*\) \{\n    (const actorId = )?await this\.superAdmin\(headers\);/.test(handler), handler.slice(0, 80));
  assert.equal(/requireCommandPermission|x-admin-permission"\)\s*===/.test(source), false);
  // The route is internal: outside every public prefix.
  assert.ok(source.includes('@Controller("internal/marketplace/fees")'));
});
