import assert from "node:assert/strict";
import { END_JOB, runCompetitionEnd } from "../../src/competition/closure";
import { confirmAsWinner, confirmSetAsOrganizer, establishAll, lapseUnconfirmed } from "./helpers";
import { issueEstablishedInvoices, readInvoiceIssuance, setInvoiceIssuance } from "../../src/competition/invoice-issuance";
import { submitOffer } from "../../src/competition/offers";
import { recordConfirmationWithdrawal, recordPaymentConfirmation } from "../../src/competition/volume-ledger";
import { getPool, query, withTransaction } from "../../src/infra/db";
import { listMyInvoices } from "../../src/competition/invoice-reads";
import { setPartyTestStandingPort } from "../../src/infra/party-test-standing-port";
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

test("invoice issuance D-205, D-326: disabled, neither selection nor establishment issues an invoice, takes a number or announces one; the terms are kept as one obligation per side and the debts stand on them", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  assert.equal((await setInvoiceIssuance(SUPER_ADMIN, false, at(START))).changed, true);
  const numbersBefore = await query("SELECT * FROM invoice_number_counter");
  const c = await withOffer();
  await end(c.opportunityId);

  assert.equal(await count("allocation"), 1);
  assert.equal(await invoices(c.opportunityId), 0);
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
  await confirmSetAsOrganizer(c.opportunityId, END + HOUR);
  assert.deepEqual((await query<{ status: string }>("SELECT status FROM allocation WHERE opportunity_id = $1", [c.opportunityId])).map((r) => r.status), ["finalized"]);
  // Established: the two debts are recorded on the obligations, and still no invoice exists.
  assert.deepEqual([await count("fee_debt"), await invoices(c.opportunityId)], [2, 0]);
  assert.deepEqual(await events("fee.invoice_issued"), []);
  assert.deepEqual(await query("SELECT * FROM invoice_number_counter"), numbersBefore);

  // Enabling issues nothing for what was established while it was disabled: the obligation stays, without an invoice.
  assert.equal((await setInvoiceIssuance(SUPER_ADMIN, true, at(END + 2 * HOUR))).changed, true);
  assert.equal(await invoices(c.opportunityId), 0);
  assert.deepEqual((await obligations(c.opportunityId)).map((o) => o.invoice_id), [null, null]);
});

test("invoice issuance D-326: enabled, nothing is issued at selection or by one confirmation; the establishment issues one invoice per side from the stored terms, once; a missing state row counts as disabled", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  await setInvoiceIssuance(SUPER_ADMIN, true, at(START));
  const numbersBefore = await query("SELECT * FROM invoice_number_counter");
  const c = await withOffer();
  await end(c.opportunityId);
  // Selection: the terms are stored, and that is all.
  assert.deepEqual([await invoices(c.opportunityId), (await obligations(c.opportunityId)).map((o) => o.invoice_id)], [0, [null, null]]);
  assert.deepEqual([await events("fee.invoice_issued"), await query("SELECT * FROM invoice_number_counter")], [[], numbersBefore]);
  assert.deepEqual((await events("allocation.created", c.opportunityId)).map((e) => e.invoice_ids), [[]]);
  const [allocation] = await query<{ allocation_id: string }>("SELECT allocation_id FROM allocation WHERE opportunity_id = $1", [c.opportunityId]);
  // The database itself refuses an invoice for an obligation whose transaction is not established.
  await assert.rejects(
    query("UPDATE invoice_obligation SET invoice_id = gen_random_uuid(), reconciled_at = clock_timestamp() WHERE allocation_id = $1", [allocation.allocation_id]),
    /only when the transaction is established/,
  );
  // One confirmation establishes nothing and issues nothing.
  await confirmAsWinner(c.bidder, c.opportunityId, allocation.allocation_id, END + HOUR);
  assert.deepEqual([await invoices(c.opportunityId), await count("fee_debt")], [0, 0]);

  // The second confirmation establishes the transaction: invoices, debts and the announcement together.
  await confirmSetAsOrganizer(c.opportunityId, END + 2 * HOUR);
  const issued = await query<{ invoice_id: string; liable_side: string; liable_party_id: string; basis: string; fee: string; rate: string; status: string; issued_at: Date }>(
    `SELECT invoice_id, liable_side, liable_party_id, fee_basis_amount::text AS basis, fee_amount_irr::text AS fee, fee_rate_percent::text AS rate, status, issued_at
       FROM invoice WHERE opportunity_id = $1 ORDER BY liable_side`, [c.opportunityId]);
  assert.deepEqual(
    issued.map((i) => [i.liable_side, i.liable_party_id, i.basis, i.fee, i.rate, i.status, i.issued_at.getTime()]),
    [
      ["organizer", c.organizerPartyId, "130000", "1300", "1", "issued", END + 2 * HOUR],
      ["winning_participant", c.bidder.partyId, "130000", "1300", "1", "issued", END + 2 * HOUR],
    ],
  );
  // Each obligation carries its own invoice; the terms are those stored at selection.
  assert.deepEqual((await obligations(c.opportunityId)).map((o) => [o.invoice_id, o.recorded_at.getTime()]), issued.map((i) => [i.invoice_id, END]));
  const announced = await events("fee.invoice_issued");
  assert.deepEqual(
    announced.map((e) => [e.invoice_id, e.allocation_id, e.liable_side, e.fee_amount_irr, e.fee_basis_amount, e.fee_rate_percent, e.tariff_model]).sort(),
    issued.map((i) => [i.invoice_id, allocation.allocation_id, i.liable_side, "1300", "130000", "1", "fixed"]).sort(),
  );
  assert.deepEqual([await count("fee_debt"), (await events("allocation.established", c.opportunityId)).length], [2, 1]);

  // A repeat issues nothing: the obligations have their invoices, and the confirmed set takes no second confirmation.
  assert.deepEqual(await withTransaction((db) => issueEstablishedInvoices(db, allocation.allocation_id, { ms: BigInt(END + 3 * HOUR), iso: new Date(END + 3 * HOUR).toISOString() })), []);
  await confirmSetAsOrganizer(c.opportunityId, END + 3 * HOUR).catch(() => undefined);
  assert.deepEqual([await invoices(c.opportunityId), await count("fee_debt"), (await events("fee.invoice_issued")).length], [2, 2, 2]);

  // The row is gone: the state cannot be read as enabled, so nothing is issued. The debts still stand on the obligations.
  await query("DELETE FROM invoice_issuance_control");
  assert.deepEqual(await readInvoiceIssuance(), { enabled: false, changedAt: null, changedBy: null });
  const absent = await withOffer();
  await end(absent.opportunityId);
  await establishAll(absent.opportunityId, END + HOUR);
  assert.deepEqual([await invoices(absent.opportunityId), (await obligations(absent.opportunityId)).map((o) => o.invoice_id), await count("fee_debt")], [0, [null, null], 4]);
});

test("no fee before disclosure D-337: an allocation that is released without establishment is never invoiced, whatever is recorded later, and the database refuses an invoice for it", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  await setInvoiceIssuance(SUPER_ADMIN, true, at(START));
  const c = await withOffer();
  await end(c.opportunityId);
  const [allocation] = await query<{ allocation_id: string }>("SELECT allocation_id FROM allocation WHERE opportunity_id = $1", [c.opportunityId]);
  // The organizer confirms, the winner stays silent: the window ends and the allocation is released.
  await lapseUnconfirmed(c.opportunityId, allocation.allocation_id, END + HOUR);
  assert.deepEqual((await query<{ status: string }>("SELECT status FROM allocation WHERE allocation_id = $1", [allocation.allocation_id])).map((r) => r.status), ["released"]);
  assert.deepEqual([await invoices(c.opportunityId), await count("fee_debt"), (await events("fee.invoice_issued")).length], [0, 0, 0]);
  // Both stored obligations are as they were recorded: nothing closes, voids or rewrites them.
  assert.deepEqual((await obligations(c.opportunityId)).map((o) => [o.liable_side, o.fee, o.invoice_id]), [["organizer", "1300", null], ["winning_participant", "1300", null]]);
  for (const side of ["organizer", "winning_participant"]) {
    await assert.rejects(
      query("UPDATE invoice_obligation SET invoice_id = gen_random_uuid(), reconciled_at = clock_timestamp() WHERE allocation_id = $1 AND liable_side = $2", [allocation.allocation_id, side]),
      /no fee exists before the mutual disclosure/, side,
    );
  }
  // A cause recorded as the participant's changes nothing about the fee.
  await query(
    `INSERT INTO allocation_release_cause (cause_id, allocation_id, cause, source, reason, evidence_reference, actor_id, recorded_at)
     VALUES (gen_random_uuid(), $1, 'participant', 'administrator', 'stayed silent', 'DOC-1', 'super-admin-1', clock_timestamp())`, [allocation.allocation_id]);
  await assert.rejects(
    query("UPDATE invoice_obligation SET invoice_id = gen_random_uuid(), reconciled_at = clock_timestamp() WHERE allocation_id = $1 AND liable_side = 'winning_participant'", [allocation.allocation_id]),
    /no fee exists before the mutual disclosure/,
  );
  assert.equal(await withTransaction((db) => issueEstablishedInvoices(db, allocation.allocation_id, { ms: BigInt(END + 30 * HOUR), iso: new Date(END + 30 * HOUR).toISOString() })).then(() => "issued", (e: Error) => /no fee exists/.test(e.message) ? "refused" : e.message), "refused");
  assert.equal(await invoices(c.opportunityId), 0);
});

test("invoice issuance D-205: a change and an establishment do not overlap; the establishment waits for the change and follows it", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  await setInvoiceIssuance(SUPER_ADMIN, true, at(START));
  const c = await withOffer();
  await end(c.opportunityId);
  const [allocation] = await query<{ allocation_id: string }>("SELECT allocation_id FROM allocation WHERE opportunity_id = $1", [c.opportunityId]);
  await confirmAsWinner(c.bidder, c.opportunityId, allocation.allocation_id, END + HOUR);
  // A change that has not committed yet holds the state row.
  const changing = await getPool().connect();
  let establishing: Promise<void>;
  try {
    await changing.query("BEGIN");
    await changing.query("UPDATE invoice_issuance_control SET enabled = FALSE, changed_at = clock_timestamp(), changed_by = 'super-admin-1'");
    let finished = false;
    establishing = confirmSetAsOrganizer(c.opportunityId, END + 2 * HOUR).then(() => { finished = true; });
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(finished, false, "the establishment waits for the state");
    assert.equal(await count("allocation WHERE status = 'finalized'"), 0);
    await changing.query("COMMIT");
  } catch (err) {
    await changing.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    changing.release();
  }
  await establishing;
  assert.deepEqual(
    [await count("allocation WHERE status = 'finalized'"), await invoices(c.opportunityId), (await obligations(c.opportunityId)).map((o) => o.invoice_id), await count("fee_debt")],
    [1, 0, [null, null], 2],
  );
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
  // Both transactions are established: the first while issuance is disabled, so its obligations have no invoice.
  await establishAll(c.opportunityId, END + HOUR);
  await setInvoiceIssuance(SUPER_ADMIN, true, at(END + 2 * HOUR));
  const other = await withOffer();
  await end(other.opportunityId);
  await establishAll(other.opportunityId, END + 3 * HOUR);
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

test("test invoices D-362 item 4: where only test accounts may act, the establishment issues test invoices only when every liable party is a listed test account now; otherwise it issues nothing and the obligations stay open", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const environment = process.env.HAMSU_APP_ENV;
  const asked: string[] = [];
  let listed: Set<string> | "all" | "down" = new Set();
  setPartyTestStandingPort({
    async isTestParty(partyId) {
      asked.push(partyId);
      if (listed === "down") throw new Error("identity is down");
      return listed === "all" || listed.has(partyId);
    },
  });
  /** One competition carried to its establishment at the environment and the answers of that moment. */
  const established = async () => {
    const c = await withOffer();
    await end(c.opportunityId);
    const [allocation] = await query<{ allocation_id: string }>("SELECT allocation_id FROM allocation WHERE opportunity_id = $1", [c.opportunityId]);
    await confirmAsWinner(c.bidder, c.opportunityId, allocation.allocation_id, END + HOUR);
    await confirmSetAsOrganizer(c.opportunityId, END + HOUR);
    assert.deepEqual((await query<{ status: string }>("SELECT status FROM allocation WHERE opportunity_id = $1", [c.opportunityId])).map((r) => r.status), ["finalized"]);
    return { ...c, allocationId: allocation.allocation_id };
  };
  const marks = async (opportunityId: string) =>
    (await query<{ synthetic_test: boolean }>("SELECT synthetic_test FROM invoice WHERE opportunity_id = $1 ORDER BY liable_side", [opportunityId])).map((r) => r.synthetic_test);
  const openObligations = (opportunityId: string) => count("invoice_obligation WHERE opportunity_id = $1 AND invoice_id IS NULL", [opportunityId]);
  const establishedMark = async (opportunityId: string) => (await events("allocation.established", opportunityId)).map((e) => e.synthetic_test);
  const announced = async (opportunityId: string) => (await events("fee.invoice_issued")).filter((e) => e.opportunity_id === opportunityId);
  // The events before the establishment carry the same mark, so the notices of a selection and of one side's confirmation can be labelled.
  const earlierMarks = async (opportunityId: string) => [
    (await events("allocation.created", opportunityId)).map((e) => e.synthetic_test),
    (await events("allocation.side_confirmed", opportunityId)).map((e) => e.synthetic_test),
  ];
  try {
    // Stage, an environment without a name and one with an unknown name: the same rule.
    for (const name of ["stage", undefined, "other"]) {
      if (name === undefined) delete process.env.HAMSU_APP_ENV; else process.env.HAMSU_APP_ENV = name;
      // Disabled: nothing is issued. The listing is still read, for the mark of the establishment alone.
      await setInvoiceIssuance(SUPER_ADMIN, false, at(START));
      listed = "all";
      asked.length = 0;
      const off = await established();
      assert.deepEqual([await marks(off.opportunityId), await openObligations(off.opportunityId), [...new Set(asked)].sort()], [[], 2, [off.bidder.partyId, off.organizerPartyId].sort()], String(name));
      assert.deepEqual(await establishedMark(off.opportunityId), [true], String(name));
      assert.deepEqual(await earlierMarks(off.opportunityId), [[true], [true, true]], String(name));
      // A window that ends in silence says the same: released after the organizer alone confirmed, suspended when nobody did.
      for (const answer of ["all", "down"] as const) {
        listed = answer;
        const lapsed = await withOffer();
        await end(lapsed.opportunityId);
        const [open] = await query<{ allocation_id: string }>("SELECT allocation_id FROM allocation WHERE opportunity_id = $1", [lapsed.opportunityId]);
        await lapseUnconfirmed(lapsed.opportunityId, open.allocation_id, END + HOUR);
        const silent = await withOffer();
        await end(silent.opportunityId);
        const [waiting] = await query<{ allocation_id: string }>("SELECT allocation_id FROM allocation WHERE opportunity_id = $1", [silent.opportunityId]);
        await lapseUnconfirmed(silent.opportunityId, waiting.allocation_id);
        const mark = answer === "down" ? null : true;
        assert.deepEqual(
          [(await events("allocation.released", lapsed.opportunityId)).map((e) => [e.reason, e.synthetic_test]),
            (await events("allocation.confirmation_suspended", silent.opportunityId)).map((e) => [e.reason, e.synthetic_test])],
          [[["response_deadline_expired", mark]], [["both_not_confirmed", mark]]], `${name} ${answer}`);
      }
      listed = "all";
      // The same with issuance disabled: one side listed is a "no", an unreadable identity is "not known", never a "no".
      for (const answer of ["winner", "organizer", "down"] as const) {
        const c = await withOffer();
        listed = answer === "down" ? "down" : new Set([answer === "winner" ? c.bidder.partyId : c.organizerPartyId]);
        await end(c.opportunityId);
        const [allocation] = await query<{ allocation_id: string }>("SELECT allocation_id FROM allocation WHERE opportunity_id = $1", [c.opportunityId]);
        await confirmAsWinner(c.bidder, c.opportunityId, allocation.allocation_id, END + HOUR);
        await confirmSetAsOrganizer(c.opportunityId, END + HOUR);
        assert.deepEqual([await establishedMark(c.opportunityId), await marks(c.opportunityId)], [[answer === "down" ? null : false], []], `${name} disabled ${answer}`);
        const mark = answer === "down" ? null : false;
        assert.deepEqual(await earlierMarks(c.opportunityId), [[mark], [mark, mark]], `${name} disabled ${answer}`);
      }

      await setInvoiceIssuance(SUPER_ADMIN, true, at(START));
      // Nobody listed, only one side listed, identity unreadable: the transaction is established with its debts, and no invoice exists.
      for (const answer of ["none", "winner", "organizer", "down"] as const) {
        const c = await withOffer();
        listed = answer === "down" ? "down" : new Set(answer === "winner" ? [c.bidder.partyId] : answer === "organizer" ? [c.organizerPartyId] : []);
        await end(c.opportunityId);
        const [allocation] = await query<{ allocation_id: string }>("SELECT allocation_id FROM allocation WHERE opportunity_id = $1", [c.opportunityId]);
        await confirmAsWinner(c.bidder, c.opportunityId, allocation.allocation_id, END + HOUR);
        await confirmSetAsOrganizer(c.opportunityId, END + HOUR);
        assert.deepEqual(
          [(await query<{ status: string }>("SELECT status FROM allocation WHERE opportunity_id = $1", [c.opportunityId]))[0].status,
            await marks(c.opportunityId), await openObligations(c.opportunityId), await count("fee_debt WHERE allocation_id = $1", [allocation.allocation_id]),
            (await announced(c.opportunityId)).length],
          ["finalized", [], 2, 2, 0], `${name} ${answer}`);
        assert.deepEqual(await establishedMark(c.opportunityId), [answer === "down" ? null : false], `${name} ${answer}`);
        // Without the answer read before the transaction nothing is issued either, whatever identity would say.
        listed = "all";
        assert.deepEqual(await withTransaction((db) => issueEstablishedInvoices(db, allocation.allocation_id, { ms: BigInt(END + 2 * HOUR), iso: new Date(END + 2 * HOUR).toISOString() })), []);
        // With it, and one liable party missing from it, nothing either.
        assert.deepEqual(await withTransaction((db) => issueEstablishedInvoices(
          db, allocation.allocation_id, { ms: BigInt(END + 2 * HOUR), iso: new Date(END + 2 * HOUR).toISOString() }, new Set([c.bidder.partyId]))), []);
        assert.equal(await openObligations(c.opportunityId), 2);
      }

      // Both liable parties listed: one test invoice per side, announced as a test, read as a test.
      listed = "all";
      asked.length = 0;
      const ok = await established();
      assert.deepEqual([await marks(ok.opportunityId), await openObligations(ok.opportunityId)], [[true, true], 0], String(name));
      assert.deepEqual([...new Set(asked)].sort(), [ok.bidder.partyId, ok.organizerPartyId].sort());
      assert.deepEqual((await announced(ok.opportunityId)).map((e) => e.synthetic_test), [true, true]);
      // The establishment and a settlement of such an invoice say the same, so their notices can carry the mark.
      assert.deepEqual((await events("allocation.established", ok.opportunityId)).map((e) => e.synthetic_test), [true], String(name));
      const [testInvoice] = await query<{ invoice_id: string }>("SELECT invoice_id FROM invoice WHERE opportunity_id = $1 ORDER BY liable_side", [ok.opportunityId]);
      await recordPaymentConfirmation({ invoiceId: testInvoice.invoice_id, paymentConfirmationId: `pc-test-${String(name)}`, confirmedAt: new Date(END + 3 * HOUR).toISOString(), fullySettled: true, eventId: require("crypto").randomUUID() }, at(END + 4 * HOUR));
      assert.deepEqual((await events("fee.invoice_settlement_changed", testInvoice.invoice_id)).map((e) => [e.resulting_status, e.synthetic_test]), [["settled", true]], String(name));
      assert.deepEqual((await listMyInvoices(ok.bidder.partyId, { limit: undefined, cursor: undefined })).items.map((i) => i.syntheticTest), [true]);
      // The mark never changes.
      await assert.rejects(query("UPDATE invoice SET synthetic_test = FALSE WHERE opportunity_id = $1", [ok.opportunityId]), /test mark of an issued invoice cannot change/);
      assert.deepEqual(await marks(ok.opportunityId), [true, true]);
    }

    // Production with the state still enabled from Stage (a restored database, a wrong name): nobody is asked and
    // nothing is issued, also with every party listed and with a set handed in, because real issuance is not open.
    process.env.HAMSU_APP_ENV = "production";
    assert.equal((await readInvoiceIssuance()).enabled, true);
    for (const answer of ["all", "down"] as const) {
      listed = answer;
      asked.length = 0;
      const p = await established();
      assert.deepEqual([await marks(p.opportunityId), await openObligations(p.opportunityId), (await announced(p.opportunityId)).length, asked.length], [[], 2, 0, 0], answer);
      assert.deepEqual(await withTransaction((db) => issueEstablishedInvoices(
        db, p.allocationId, { ms: BigInt(END + 2 * HOUR), iso: new Date(END + 2 * HOUR).toISOString() }, new Set([p.bidder.partyId, p.organizerPartyId]))), []);
      assert.equal(await openObligations(p.opportunityId), 2);
    }

    // Development, whose own gates decide (the tests of real-shaped invoices run there): nobody is asked and no invoice is a test.
    process.env.HAMSU_APP_ENV = "development";
    listed = "down";
    asked.length = 0;
    const real = await established();
    assert.deepEqual([await marks(real.opportunityId), asked.length], [[false, false], 0]);
    assert.deepEqual((await announced(real.opportunityId)).map((e) => e.synthetic_test), [false, false]);
    assert.deepEqual((await events("allocation.established", real.opportunityId)).map((e) => e.synthetic_test), [false]);
    assert.deepEqual([await earlierMarks(real.opportunityId), asked.length], [[[false], [false, false]], 0]);
    const plain = await withOffer();
    await end(plain.opportunityId);
    const [unanswered] = await query<{ allocation_id: string }>("SELECT allocation_id FROM allocation WHERE opportunity_id = $1", [plain.opportunityId]);
    await lapseUnconfirmed(plain.opportunityId, unanswered.allocation_id, END + HOUR);
    assert.deepEqual([(await events("allocation.released", plain.opportunityId)).map((e) => e.synthetic_test), asked.length], [[false], 0]);
    assert.deepEqual((await listMyInvoices(real.bidder.partyId, { limit: undefined, cursor: undefined })).items.map((i) => i.syntheticTest), [false]);
    await assert.rejects(query("UPDATE invoice SET synthetic_test = TRUE WHERE opportunity_id = $1", [real.opportunityId]), /test mark of an issued invoice cannot change/);

    // Such an invoice where only test accounts may act (records of another environment): a payment confirmation
    // settles nothing and is reported, however it is repeated. Where the environment's own gates decide, it settles.
    const [unmarked] = await query<{ invoice_id: string }>("SELECT invoice_id FROM invoice WHERE opportunity_id = $1 ORDER BY liable_side", [real.opportunityId]);
    const payment = { invoiceId: unmarked.invoice_id, paymentConfirmationId: "pc-unmarked", confirmedAt: new Date(END + 3 * HOUR).toISOString(), fullySettled: true, eventId: require("crypto").randomUUID() as string };
    const settledNow = async () => [(await query<{ status: string }>("SELECT status FROM invoice WHERE invoice_id = $1", [unmarked.invoice_id]))[0].status === "settled",
      await count("invoice_settlement WHERE invoice_id = $1", [unmarked.invoice_id])];
    process.env.HAMSU_APP_ENV = "stage";
    assert.deepEqual([(await recordPaymentConfirmation(payment, at(END + 4 * HOUR))).outcome, (await recordPaymentConfirmation(payment, at(END + 4 * HOUR))).outcome], ["conflict", "conflict"]);
    assert.deepEqual([await settledNow(), (await events("fee.settlement_conflict", unmarked.invoice_id)).map((e) => e.reason)], [[false, 0], ["invoice_not_a_test"]]);
    process.env.HAMSU_APP_ENV = "development";
    assert.notEqual((await recordPaymentConfirmation({ ...payment, eventId: require("crypto").randomUUID() as string }, at(END + 4 * HOUR))).outcome, "conflict");
    assert.deepEqual(await settledNow(), [true, 1]);
    // Applied before, then read where only test accounts may act: the repeated delivery changes nothing and is no conflict.
    process.env.HAMSU_APP_ENV = "stage";
    assert.notEqual((await recordPaymentConfirmation({ ...payment, eventId: require("crypto").randomUUID() as string }, at(END + 4 * HOUR))).outcome, "conflict");
    assert.deepEqual([await settledNow(), (await events("fee.settlement_conflict", unmarked.invoice_id)).length], [[true, 1], 1]);
    // A withdrawal of a confirmation that was refused this way: it is kept as one that came before its
    // confirmation, and settles, reverses and credits nothing.
    const [, other] = await query<{ invoice_id: string }>("SELECT invoice_id FROM invoice WHERE opportunity_id = $1 ORDER BY liable_side", [real.opportunityId]);
    const refusedOne = { ...payment, invoiceId: other.invoice_id, paymentConfirmationId: "pc-unmarked-refused", eventId: require("crypto").randomUUID() as string };
    assert.equal((await recordPaymentConfirmation(refusedOne, at(END + 4 * HOUR))).outcome, "conflict");
    const withdrawal = await recordConfirmationWithdrawal({
      withdrawalId: "wd-unmarked-refused", paymentConfirmationId: refusedOne.paymentConfirmationId, invoiceId: other.invoice_id,
      withdrawnAt: new Date(END + 5 * HOUR).toISOString(), actorId: "operator-1", eventId: require("crypto").randomUUID() as string,
    }, at(END + 5 * HOUR));
    assert.deepEqual([withdrawal.outcome, withdrawal.reversalEntryId], ["recorded_before_confirmation", null]);
    assert.deepEqual(
      [(await query<{ status: string }>("SELECT status FROM invoice WHERE invoice_id = $1", [other.invoice_id]))[0].status === "settled", await count("invoice_settlement WHERE invoice_id = $1", [other.invoice_id])],
      [false, 0]);
  } finally {
    setPartyTestStandingPort(null);
    if (environment === undefined) delete process.env.HAMSU_APP_ENV; else process.env.HAMSU_APP_ENV = environment;
  }
});
