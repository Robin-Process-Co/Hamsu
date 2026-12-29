import assert from "node:assert/strict";
import { END_JOB, runCompetitionEnd } from "../../src/competition/closure";
import { confirmAsWinner } from "./helpers";
import { readInvoiceIssuance, setInvoiceIssuance } from "../../src/competition/invoice-issuance";
import { submitOffer } from "../../src/competition/offers";
import { getPool, query } from "../../src/infra/db";
import type { Actor } from "../../src/infra/identity";
import { test } from "../harness";
import { actor, at, count, DEFAULT_CONFIG, END, events, lease, offerBody, publish, resetDb, setConfig, START } from "./helpers";

const MID = START + 60_000;
const HOUR = 3_600_000;
const SUPER_ADMIN = "super-admin-1";

/** One competition with one offer of 100 at 1300 (basis 130000, Fixed 1.0 %: fee 1300), not yet ended. */
async function withOffer(): Promise<{ opportunityId: string; organizerPartyId: string; bidder: Actor }> {
  const published = await publish();
  const bidder = actor();
  const result = await submitOffer(bidder, offerBody(published.opportunityId, "1300", "100"), at(MID));
  assert.equal((result.body as { status?: string }).status, "accepted", JSON.stringify(result.body));
  return { ...published, bidder };
}
const end = async (opportunityId: string) => runCompetitionEnd(await lease(END_JOB, opportunityId), "w1", at(END));
const obligations = (opportunityId: string) =>
  query<{ liable_side: string; liable_party_id: string; basis: string; fee: string; rate: string; tariff_model: string; invoice_id: string | null; recorded_at: Date }>(
    `SELECT liable_side, liable_party_id, fee_basis_amount::text AS basis, fee_amount_irr::text AS fee, fee_rate_percent::text AS rate,
            tariff_model, invoice_id, recorded_at
       FROM invoice_obligation WHERE opportunity_id = $1 ORDER BY liable_side`,
    [opportunityId],
  );
const invoices = async (opportunityId: string) => Number((await query<{ n: string }>("SELECT count(*)::text AS n FROM invoice WHERE opportunity_id = $1", [opportunityId]))[0].n);

test("invoice issuance D-205: disabled, an allocation issues no invoice, takes no invoice number and announces none; the terms are kept as one obligation per side", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  assert.equal((await setInvoiceIssuance(SUPER_ADMIN, false, at(START))).changed, true);
  const numbersBefore = await query("SELECT * FROM invoice_number_counter");
  const c = await withOffer();
  await end(c.opportunityId);

  assert.equal(await count("allocation"), 1);
  assert.equal(await invoices(c.opportunityId), 0);
  assert.deepEqual(await events("fee.invoice_issued"), []);
  assert.deepEqual(await query("SELECT * FROM invoice_number_counter"), numbersBefore);
  const kept = await obligations(c.opportunityId);
  assert.deepEqual(
    kept.map((o) => [o.liable_side, o.liable_party_id, o.basis, o.fee, o.rate, o.tariff_model, o.invoice_id, o.recorded_at.getTime()]),
    [
      ["organizer", c.organizerPartyId, "130000", "1300", "1", "fixed", null, END],
      ["winning_participant", c.bidder.partyId, "130000", "1300", "1", "fixed", null, END],
    ],
  );
  // The allocation itself is announced, without invoices, and goes on as usual.
  const created = await events("allocation.created", c.opportunityId);
  assert.deepEqual(created.map((e) => e.invoice_ids), [[]]);
  const [allocation] = await query<{ allocation_id: string }>("SELECT allocation_id FROM allocation WHERE opportunity_id = $1", [c.opportunityId]);
  await confirmAsWinner(c.bidder, c.opportunityId, allocation.allocation_id, END + HOUR);

  // Enabling issues nothing for what is pending: the obligation stays, without an invoice.
  assert.equal((await setInvoiceIssuance(SUPER_ADMIN, true, at(END + 2 * HOUR))).changed, true);
  assert.equal(await invoices(c.opportunityId), 0);
  assert.deepEqual((await obligations(c.opportunityId)).map((o) => o.invoice_id), [null, null]);
});

test("invoice issuance D-205: enabled, invoices are issued and no obligation is recorded; a missing state row counts as disabled", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  await setInvoiceIssuance(SUPER_ADMIN, true, at(START));
  const issued = await withOffer();
  await end(issued.opportunityId);
  assert.deepEqual([await invoices(issued.opportunityId), (await obligations(issued.opportunityId)).length], [2, 0]);

  // The row is gone: the state cannot be read as enabled, so nothing is issued.
  await query("DELETE FROM invoice_issuance_control");
  assert.deepEqual(await readInvoiceIssuance(), { enabled: false, changedAt: null, changedBy: null });
  const absent = await withOffer();
  await end(absent.opportunityId);
  assert.deepEqual([await invoices(absent.opportunityId), (await obligations(absent.opportunityId)).length], [0, 2]);
});

test("invoice issuance D-205: a change and an allocation do not overlap; the allocation waits for the change and follows it", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  await setInvoiceIssuance(SUPER_ADMIN, true, at(START));
  const c = await withOffer();
  // A change that has not committed yet holds the state row.
  const changing = await getPool().connect();
  let allocating: Promise<void>;
  try {
    await changing.query("BEGIN");
    await changing.query("UPDATE invoice_issuance_control SET enabled = FALSE, changed_at = clock_timestamp(), changed_by = 'super-admin-1'");
    let finished = false;
    allocating = end(c.opportunityId).then(() => { finished = true; });
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(finished, false, "the allocation waits for the state");
    assert.equal(await count("allocation"), 0);
    await changing.query("COMMIT");
  } catch (err) {
    await changing.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    changing.release();
  }
  await allocating;
  assert.deepEqual([await count("allocation"), await invoices(c.opportunityId), (await obligations(c.opportunityId)).length], [1, 0, 2]);
});

test("invoice issuance D-205: every change is recorded once with its actor; the same state again records nothing; history and obligations cannot be changed or removed", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const first = await setInvoiceIssuance(SUPER_ADMIN, false, at(START));
  const again = await setInvoiceIssuance(SUPER_ADMIN, false, at(START + 1000));
  const second = await setInvoiceIssuance("super-admin-2", true, at(START + 2000));
  assert.deepEqual([first.changed, again.changed, second.changed], [true, false, true]);
  assert.deepEqual(again.state, { enabled: false, changedAt: new Date(START).toISOString(), changedBy: SUPER_ADMIN });
  assert.deepEqual(await readInvoiceIssuance(), { enabled: true, changedAt: new Date(START + 2000).toISOString(), changedBy: "super-admin-2" });
  const history = await query<{ enabled: boolean; previous_enabled: boolean; actor_id: string; changed_at: Date }>(
    "SELECT enabled, previous_enabled, actor_id, changed_at FROM invoice_issuance_change ORDER BY changed_at",
  );
  assert.deepEqual(
    history.map((h) => [h.enabled, h.previous_enabled, h.actor_id, h.changed_at.getTime()]),
    [[false, true, SUPER_ADMIN, START], [true, false, "super-admin-2", START + 2000]],
  );
  assert.deepEqual((await events("fee.invoice_issuance_changed")).map((e) => [e.enabled, e.previous_enabled]), [[false, true], [true, false]]);
  await assert.rejects(setInvoiceIssuance("", true), /actor/);

  await assert.rejects(query("UPDATE invoice_issuance_change SET actor_id = 'x'"), /cannot be changed or removed/);
  await assert.rejects(query("DELETE FROM invoice_issuance_change"), /cannot be changed or removed/);
  await assert.rejects(query("TRUNCATE invoice_issuance_change"), /cannot be truncated/);

  await setInvoiceIssuance(SUPER_ADMIN, false, at(START + 3000));
  const c = await withOffer();
  await end(c.opportunityId);
  await assert.rejects(query("UPDATE invoice_obligation SET fee_amount_irr = 1"), /terms of an invoice obligation cannot change/);
  await assert.rejects(query("UPDATE invoice_obligation SET fee_rate_percent = 0"), /terms of an invoice obligation cannot change/);
  await assert.rejects(query("DELETE FROM invoice_obligation"), /cannot be removed/);
  await assert.rejects(query("TRUNCATE invoice_obligation CASCADE"), /cannot be truncated/);
  // One obligation per allocation and side.
  await assert.rejects(
    query(
      `INSERT INTO invoice_obligation
         (obligation_id, allocation_id, liable_party_id, liable_side, opportunity_id, fee_basis_amount, fee_amount_irr, fee_rate_percent,
          tariff_model, tariff_config_version_id, recorded_at)
       SELECT gen_random_uuid(), allocation_id, gen_random_uuid(), liable_side, opportunity_id, fee_basis_amount, fee_amount_irr, fee_rate_percent,
              tariff_model, tariff_config_version_id, recorded_at FROM invoice_obligation LIMIT 1`,
    ),
    /duplicate key|unique/i,
  );
  assert.equal((await obligations(c.opportunityId)).length, 2);

  // An obligation takes only the invoice of its own allocation, side and party, and is never recorded with one.
  await setInvoiceIssuance(SUPER_ADMIN, true, at(START + 4000));
  const other = await withOffer();
  await end(other.opportunityId);
  const foreign = (await query<{ invoice_id: string }>("SELECT invoice_id FROM invoice WHERE opportunity_id = $1 AND liable_side = 'organizer'", [other.opportunityId]))[0].invoice_id;
  const attach = (invoiceId: string) => query(
    "UPDATE invoice_obligation SET invoice_id = $1, reconciled_at = clock_timestamp() WHERE opportunity_id = $2 AND liable_side = 'organizer'",
    [invoiceId, c.opportunityId],
  );
  await assert.rejects(attach(foreign), /invoice of its allocation, side and party/);
  await assert.rejects(attach("6f1c0c6e-0000-4000-8000-0000000000aa"), /invoice of its allocation, side and party/);
  await assert.rejects(
    query(
      `INSERT INTO invoice_obligation
         (obligation_id, allocation_id, liable_party_id, liable_side, opportunity_id, fee_basis_amount, fee_amount_irr, fee_rate_percent,
          tariff_model, tariff_config_version_id, recorded_at, invoice_id, reconciled_at)
       SELECT gen_random_uuid(), allocation_id, liable_party_id, liable_side, opportunity_id, fee_basis_amount, fee_amount_irr, fee_rate_percent,
              tariff_model, tariff_config_version_id, issued_at, invoice_id, clock_timestamp() FROM invoice WHERE invoice_id = $1`,
      [foreign],
    ),
    /recorded without an invoice/,
  );
  assert.deepEqual((await obligations(c.opportunityId)).map((o) => o.invoice_id), [null, null]);
});
