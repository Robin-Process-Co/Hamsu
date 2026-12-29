import assert from "node:assert/strict";
import { readFileSync } from "fs";
import { join } from "path";
import { requireCommandPermission } from "../../src/infra/admin-command";
import { DomainError } from "../../src/infra/errors";
import { submissionProblems } from "../../src/opportunity/drafts";
import type { OpportunityRow } from "../../src/opportunity/model";
import { opportunityView } from "../../src/opportunity/model";
import { test } from "../harness";

const row = (extra: Partial<OpportunityRow> = {}): OpportunityRow => ({
  opportunity_id: "00000000-0000-4000-8000-000000000001", organizer_party_id: "00000000-0000-4000-8000-0000000000aa",
  created_by_account_id: "00000000-0000-4000-8000-0000000000ab", state: "Draft", title: "Base oil SN-150",
  competition_mode: "auction", divisible: true, transaction_currency: "IRR", price_unit: "IRR/kg", quantity_unit: "kg",
  qcap: "100", qmin: "10", quantity_step: "5", base_price: "1000", price_step: "50", max_price_step: null,
  price_weight: "70", quantity_weight: "30", min_allocation_quantity: null, min_total_allocation: null,
  max_winner_count: null, full_completion_required: false, automatic_extension_enabled: false,
  start_time: new Date("2027-01-01T10:00:00Z"), end_time: new Date("2027-01-01T11:00:00Z"), withdrawal_deadline: null,
  rule_version: null, bound_config_version_id: null, parameters_locked_at: null, submitted_at: null, published_at: null,
  parent_opportunity_id: null, is_remainder: false, closure_reason: null, row_version: "1",
  created_at: new Date(), updated_at: new Date(), ...extra,
});
const codes = (extra: Partial<OpportunityRow>) => submissionProblems(row(extra)).map((p) => `${p.field}:${p.code}`);

test("submission: a complete draft has no problems", () => {
  assert.deepEqual(codes({}), []);
});

test("submission: every missing required field is reported together", () => {
  assert.deepEqual(
    codes({ title: null, competition_mode: null, qmin: null, base_price: null, price_weight: null, start_time: null }),
    ["title:REQUIRED", "mode:REQUIRED", "minimumQuantity:REQUIRED", "basePrice:REQUIRED", "priceWeight:REQUIRED", "startTime:REQUIRED"],
  );
});

test("submission: weights must total exactly 100 (§10.1)", () => {
  assert.deepEqual(codes({ price_weight: "70", quantity_weight: "29.99" }), ["priceWeight:WEIGHTS_MUST_TOTAL_100"]);
  assert.deepEqual(codes({ price_weight: "33.3", quantity_weight: "66.7" }), []);
});

test("submission: grids, steps and limits must be consistent", () => {
  assert.deepEqual(codes({ divisible: false, qcap: "100", qmin: "10", quantity_step: "7" }), [
    "quantityCap:CAP_OFF_QUANTITY_GRID", "quantityCap:NOT_A_MULTIPLE_OF_QUANTITY_STEP", "minimumQuantity:NOT_A_MULTIPLE_OF_QUANTITY_STEP",
  ]);
  assert.deepEqual(codes({ divisible: false, qcap: "100", qmin: "100" }), []);
  assert.deepEqual(codes({ max_price_step: "120" }), ["maxPriceStep:NOT_A_MULTIPLE_OF_PRICE_STEP"]);
  assert.deepEqual(codes({ competition_mode: "tender", max_price_step: "100" }), ["maxPriceStep:AUCTION_ONLY"]);
  assert.deepEqual(codes({ competition_mode: "tender", base_price: "50", price_step: "50" }), ["priceStep:NO_VALID_PRICE_BELOW_BASE"]);
  assert.deepEqual(codes({ min_allocation_quantity: "150" }), ["minAllocationQuantity:ABOVE_QUANTITY_CAP"]);
  assert.deepEqual(codes({ end_time: new Date("2027-01-01T10:00:00Z") }), ["endTime:END_NOT_AFTER_START"]);
  assert.deepEqual(codes({ withdrawal_deadline: new Date("2027-01-01T12:00:00Z") }), ["withdrawalDeadline:AFTER_END"]);
});

test("quantity step D-235, D-244: every organizer quantity is an exact multiple of the step, and nothing is rounded", () => {
  assert.deepEqual(codes({ qcap: "100", qmin: "10", quantity_step: "5", min_allocation_quantity: "10", min_total_allocation: "50" }), []);
  assert.deepEqual(codes({ qcap: "102" }), ["quantityCap:NOT_A_MULTIPLE_OF_QUANTITY_STEP"]);
  assert.deepEqual(codes({ qmin: "12" }), ["minimumQuantity:NOT_A_MULTIPLE_OF_QUANTITY_STEP"]);
  assert.deepEqual(codes({ min_allocation_quantity: "12.5" }), ["minAllocationQuantity:NOT_A_MULTIPLE_OF_QUANTITY_STEP"]);
  assert.deepEqual(codes({ min_total_allocation: "52" }), ["minTotalAllocation:NOT_A_MULTIPLE_OF_QUANTITY_STEP"]);
  // Decimal steps are exact: 0.3 is three steps of 0.1, 0.25 is not a multiple of 0.1.
  assert.deepEqual(codes({ qcap: "10", qmin: "0.3", quantity_step: "0.1" }), []);
  assert.deepEqual(codes({ qcap: "10", qmin: "0.25", quantity_step: "0.1" }), ["minimumQuantity:NOT_A_MULTIPLE_OF_QUANTITY_STEP"]);
  // The row is reported, never changed.
  const draft = row({ qcap: "102" });
  submissionProblems(draft);
  assert.equal(draft.qcap, "102");
});

test("full-offer allocation D-245: under a rule version that carries it, the minimum per winner is the minimum offer quantity", () => {
  const under = (version: string | null, extra: Partial<OpportunityRow>) =>
    submissionProblems(row(extra), version).map((p) => `${p.field}:${p.code}`);
  assert.deepEqual(under("competition-v2", { min_allocation_quantity: null }), []);
  assert.deepEqual(under("competition-v2", { min_allocation_quantity: "10" }), []);
  assert.deepEqual(under("competition-v2", { min_allocation_quantity: "20" }), ["minAllocationQuantity:MUST_EQUAL_MINIMUM_QUANTITY"]);
  // An earlier rule version keeps its own separate minimum per winner.
  assert.deepEqual(under("competition-v1", { min_allocation_quantity: "20" }), []);
  assert.deepEqual(under(null, { min_allocation_quantity: "20" }), []);
});

test("public view never carries the organizer's identity", () => {
  const view = JSON.stringify(opportunityView(row(), "00000000-0000-4000-8000-0000000000ff"));
  assert.equal(view.includes("0000000000aa"), false);
  assert.equal(view.includes("0000000000ab"), false);
  assert.equal(opportunityView(row(), "00000000-0000-4000-8000-0000000000aa").viewerIsOrganizer, true);
});

test("admin commands: approved keys are exact; approve and reject stay fail closed (D-149, D-191)", () => {
  assert.equal(requireCommandPermission("opportunity.cancel", "opportunity:cancel"), "opportunity:cancel");
  const approved: Record<string, string> = {
    "opportunity.review": "opportunity:review",
    "catalog.read": "catalog:view", "catalog.manage": "catalog:manage",
    "catalog.publish_template": "catalog:publish", "document.review": "opportunity_document:review",
  };
  for (const [command, key] of Object.entries(approved)) {
    assert.equal(requireCommandPermission(command, key), key);
    // One key never stands in for another, and no role name or wildcard is a key.
    for (const stated of [undefined, "*", "super_admin", "opportunity:cancel", ...Object.values(approved).filter((k) => k !== key)]) {
      assert.throws(() => requireCommandPermission(command, stated), (e: DomainError) => e.getStatus() === 403, `${command} ${stated}`);
    }
  }
  for (const command of ["opportunity.approve", "opportunity.reject"]) {
    for (const stated of ["opportunity:cancel", "opportunity:review", command.replace(".", ":"), "super_admin", "*"]) {
      assert.throws(() => requireCommandPermission(command, stated), (e: DomainError) => e.code === "PERMISSION_KEY_NOT_APPROVED", `${command} ${stated}`);
    }
  }
});

const UNRESOLVED = ["opportunity.approve", "opportunity.reject", "competition.view", "offer.invalidate"];
/** Sets every `MARKET_COMMAND_KEY_*` name a deployment could try, runs `fn`, then removes them. */
function withCommandKeyEnvironment(fn: () => void): void {
  const commands = ["opportunity.review", "opportunity.approve", "opportunity.reject", "opportunity.cancel", "competition.view",
    "offer.invalidate", "catalog.read", "catalog.manage", "catalog.publish_template", "document.review"];
  const names = commands.map((c) => `MARKET_COMMAND_KEY_${c.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`);
  for (const [i, name] of names.entries()) process.env[name] = commands[i].replace(".", ":");
  try {
    fn();
  } finally {
    for (const name of names) delete process.env[name];
  }
}

test("admin commands: no environment value activates an unresolved command or moves an approved one (TASK 14N)", () => {
  withCommandKeyEnvironment(() => {
    for (const command of UNRESOLVED) {
      for (const stated of [command.replace(".", ":"), "opportunity:cancel", "*", "super_admin"]) {
        assert.throws(() => requireCommandPermission(command, stated), (e: DomainError) => e.code === "PERMISSION_KEY_NOT_APPROVED", `${command} ${stated}`);
      }
    }
    assert.equal(requireCommandPermission("opportunity.cancel", "opportunity:cancel"), "opportunity:cancel");
    assert.throws(() => requireCommandPermission("opportunity.cancel", "opportunity:cancel".replace(":", ".")), (e: DomainError) => e.code === "PERMISSION_KEY_NOT_APPROVED");
  });
  for (const name of ["constructor", "toString", "__proto__", ""]) {
    assert.throws(() => requireCommandPermission(name, "x:y"), (e: DomainError) => e.code === "PERMISSION_KEY_NOT_APPROVED", name);
  }
  const source = readFileSync(join(__dirname, "../../src/infra/admin-command.ts"), "utf8");
  assert.equal(source.includes("MARKET_COMMAND_KEY"), false);
});

test("public edge and D-025: no internal route in Kong, no extension path in the API or schema", () => {
  const kong = readFileSync(join(__dirname, "../../../../infra/kong/kong.yml"), "utf8");
  assert.equal(/\/internal\b/.test(kong), false);
  const sql = readFileSync(join(__dirname, "../../flyway/sql/V2__opportunity_domain.sql"), "utf8");
  assert.equal(/'Extended'/.test(sql), false);
  const routes = readFileSync(join(__dirname, "../../src/http/public.controller.ts"), "utf8")
    + readFileSync(join(__dirname, "../../src/http/internal.controller.ts"), "utf8");
  assert.equal(/extend(?!ed)/i.test(routes.replace(/Automatic Extension/g, "")), false);
});
