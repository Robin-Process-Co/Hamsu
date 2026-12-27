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

test("financial routes D-168, D-177: the only handler goes through the closed gate before it reads anything, and no correction route exists", () => {
  const source = read("http/fees-internal.controller.ts");
  const gate = source.slice(source.indexOf("private async superAdmin"), source.indexOf("@Get("));
  const refuse = gate.indexOf("return refuseFinancialCommand();");
  // The refusal is the gate's only statement: nothing is read before it and nothing follows it.
  assert.match(gate.slice(0, refuse), /^private async superAdmin\(_headers: HeaderBag\): Promise<string> \{\n    $/);
  assert.match(gate.slice(refuse), /^return refuseFinancialCommand\(\);\n  \}\n/);
  const handlers = source.slice(source.indexOf("@Get(")).split(/\n  async /).slice(1);
  assert.equal(handlers.length, 1);
  for (const handler of handlers) assert.ok(/^\w+\(.*\) \{\n    await this\.superAdmin\(headers\);/.test(handler), handler.slice(0, 80));
  // The correction is made in contract-service only: this service has no writing route and no correction function.
  assert.equal(/@Post\(|@Put\(|@Patch\(|@Delete\(|recordConfirmationWithdrawal|Body\(/.test(source), false);
  assert.equal(/export async function withdrawPaymentConfirmation/.test(read("competition/volume-ledger.ts")), false);
  assert.equal(/requireCommandPermission|requireOperatorId|x-admin-operator-id/.test(source), false);
  assert.ok(source.includes('@Controller("internal/marketplace/fees")'));
});

test("financial switches: payment events and the invoice detail read are off unless switched on exactly; off binds nothing and refuses before reading", async () => {
  const { eventHandlers } = await import("../../src/competition/events");
  const switches = await import("../../src/infra/financial-switches");
  const PAYMENT = ["payment.confirmed", "payment.confirmation_withdrawn"];
  const saved = { events: process.env.FINANCIAL_PAYMENT_EVENTS_ENABLED, read: process.env.FINANCIAL_INVOICE_DETAIL_READ_ENABLED };
  const envelope = { event_id: "e", event_type: "payment.confirmed", timestamp: "", aggregate_id: "a", actor_id: null, anonymous_alias: null, correlation_id: null, schema_version: 1, payload: {} };
  try {
    for (const value of [undefined, "", "false", "1", "TRUE", "yes", " true"]) {
      if (value === undefined) { delete process.env.FINANCIAL_PAYMENT_EVENTS_ENABLED; delete process.env.FINANCIAL_INVOICE_DETAIL_READ_ENABLED; }
      else { process.env.FINANCIAL_PAYMENT_EVENTS_ENABLED = value; process.env.FINANCIAL_INVOICE_DETAIL_READ_ENABLED = value; }
      assert.equal(switches.paymentEventsEnabled(), false, String(value));
      assert.deepEqual(Object.keys(eventHandlers()).filter((k) => PAYMENT.includes(k)), [], String(value));
      assert.throws(() => switches.requireInvoiceDetailRead(), (e: DomainError) => e.code === "FINANCIAL_READ_DISABLED" && e.getStatus() === 503);
    }
    // On: both payment events are bound; the other events are the same in both positions.
    const off = Object.keys(eventHandlers()).sort();
    process.env.FINANCIAL_PAYMENT_EVENTS_ENABLED = "true";
    process.env.FINANCIAL_INVOICE_DETAIL_READ_ENABLED = "true";
    assert.equal(switches.paymentEventsEnabled(), true);
    const handlers = eventHandlers();
    assert.deepEqual(Object.keys(handlers).sort(), [...off, ...PAYMENT].sort());
    assert.doesNotThrow(() => switches.requireInvoiceDetailRead());
    // A handler taken while on, called after the switch went off (an old binding): redelivered, never applied.
    process.env.FINANCIAL_PAYMENT_EVENTS_ENABLED = "false";
    await assert.rejects(handlers["payment.confirmed"](envelope as never), /not enabled/);
  } finally {
    for (const [name, value] of [["FINANCIAL_PAYMENT_EVENTS_ENABLED", saved.events], ["FINANCIAL_INVOICE_DETAIL_READ_ENABLED", saved.read]] as const) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
  // The route refuses before it resolves a session, and the workers take their bindings from the switch.
  const controller = read("http/public.controller.ts");
  assert.match(controller, /async one\(@Headers\(\) headers: HeaderBag, @Param\("invoiceId"\) invoiceId: string\) \{\n    requireInvoiceDetailRead\(\);\n    const \{ viewer \} = await requireViewer\(headers\);/);
  const workers = read("workers.ts");
  assert.ok(/const handlers = eventHandlers\(\);/.test(workers) && /bindings: \[\.\.\.Object\.keys\(handlers\), CONFIG_PUBLISHED\]/.test(workers));
  assert.equal(/payment\.confirm/.test(workers), false);
});

