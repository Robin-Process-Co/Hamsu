import assert from "node:assert/strict";
import { Pool } from "pg";
import { END_JOB, runCompetitionEnd } from "../../src/competition/closure";
import { confirmAsWinner, confirmSetAsOrganizer, establishAll } from "./helpers";
import {
  determineTiers, executeHistoricalImport, historyComplete, planHistoricalImport, reconcileLedger, recordConfirmationWithdrawal, recordPaymentConfirmation,
} from "../../src/competition/volume-ledger";
import { dbClock } from "../../src/competition/store";
import { randomUUID } from "crypto";
import { submitOffer } from "../../src/competition/offers";
import { closePool, getPool, query, withTransaction } from "../../src/infra/db";
import { test } from "../harness";
import { actor, at, counterOf, DEFAULT_CONFIG, lease, offerBody, publish, resetDb, setConfig } from "./helpers";

// Invoice numbering (Decision D-180) and the financial flows under a database role that is not a
// superuser and owns nothing. The roles below are a CI fixture built from the privilege list that
// was given to the infrastructure owner; they are not the platform's role design, which belongs to
// that owner, and this fixture is to be replaced by the platform's grant file when it exists. It shows two
// things: the service's own issuance works with data privileges only, and such a role cannot
// get around the numbering rules.

const ROLE = "competition_runtime_ci";
const ROLE_PASSWORD = "test"; // throwaway, exists only in the CI database of one job
/** Holds the runtime privileges and the one more that only the owner-authorized historical import needs. */
const IMPORT_ROLE = "competition_ledger_import_ci";
/** Rows are only ever added: the runtime role gets SELECT and INSERT, so a change is refused by privilege, before any trigger. */
const APPEND_ONLY = [
  "competition_closure_record", "invoice_settlement", "invoice_status_transition", "offer_version", "offer_submission_rejection",
  "opportunity_participant_alias", "party_tier_determination", "party_volume_entry", "volume_correction", "volume_ledger_milestone",
];
/** Financial tables whose rows the runtime role may never delete. */
const PROTECTED = [
  "invoice", "invoice_number_counter", "invoice_settlement", "invoice_status_transition",
  "party_volume_entry", "party_tier_determination", "volume_correction",
];
const HOUR = 3_600_000;
const IN_1405 = Date.parse("2027-01-01T11:00:00.000Z");
const ORIGINAL_URL = process.env.DATABASE_URL as string;
const restrictedUrl = (role = ROLE) => {
  const url = new URL(ORIGINAL_URL);
  url.username = role;
  url.password = ROLE_PASSWORD;
  return url.toString();
};

async function createRole(role: string): Promise<void> {
  await query(
    `DO $$ BEGIN
       IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN
         CREATE ROLE ${role} LOGIN PASSWORD '${ROLE_PASSWORD}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
       END IF;
     END $$`,
  );
  await query(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${role}`);
  await query(`GRANT USAGE ON SCHEMA public TO ${role}`);
  await query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${role}`);
  await query(`REVOKE DELETE ON ${PROTECTED.join(", ")} FROM ${role}`);
  await query(`REVOKE UPDATE, DELETE ON ${APPEND_ONLY.join(", ")} FROM ${role}`);
  // An invoice changes only in its settlement projection; the counter only in its value.
  await query(`REVOKE UPDATE ON invoice, invoice_number_counter FROM ${role}`);
  await query(`GRANT UPDATE (status, settled_at, updated_at) ON invoice TO ${role}`);
  await query(`GRANT UPDATE (last_value) ON invoice_number_counter TO ${role}`);
  // The milestones decide whether Tiered may be determined at all: the runtime role reads them and nothing more.
  await query(`REVOKE INSERT ON volume_ledger_milestone FROM ${role}`);
  await query(`DO $$ BEGIN IF to_regclass('public.flyway_schema_history') IS NOT NULL THEN REVOKE ALL ON flyway_schema_history FROM ${role}; END IF; END $$`);
  await query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${role}`);
}

async function createRestrictedRole(): Promise<void> {
  await createRole(ROLE);
  await createRole(IMPORT_ROLE);
  await query(`GRANT INSERT ON volume_ledger_milestone TO ${IMPORT_ROLE}`);
}

async function ready(endMs: number): Promise<string> {
  const start = endMs - HOUR;
  const { opportunityId } = await publish({
    base_price: "1", price_step: "1", qcap: "10", qmin: "1", quantity_step: "1",
    start_time: new Date(start).toISOString(), end_time: new Date(endMs).toISOString(),
  });
  const offer = await submitOffer(actor(), offerBody(opportunityId, "10", "10"), at(start + 60_000));
  assert.equal((offer.body as { status?: string }).status, "accepted", JSON.stringify(offer.body));
  return opportunityId;
}

test("invoice number D-180: under a restricted runtime role the service issues numbered invoices, and the role cannot get around the numbering rules", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  await createRestrictedRole();
  const owner = new URL(ORIGINAL_URL).username;
  const before = await counterOf(1405);

  // The service's own code, connected as the restricted role: publication, offer, end, allocation, both
  // confirmations and, with the establishment, the invoices (Decision D-326).
  let opportunityId = "";
  await closePool();
  process.env.DATABASE_URL = restrictedUrl();
  try {
    const who = (await query<{ u: string; su: boolean }>("SELECT current_user AS u, (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS su"))[0];
    assert.deepEqual([who.u, who.su], [ROLE, false], "the service really runs as the restricted role");
    opportunityId = await ready(IN_1405);
    await runCompetitionEnd(await lease(END_JOB, opportunityId), "w1", at(IN_1405));
    assert.equal(await counterOf(1405), before, "nothing is numbered before the establishment");
    await establishAll(opportunityId, IN_1405);
  } finally {
    await closePool();
    process.env.DATABASE_URL = ORIGINAL_URL;
  }
  const issued = await query<{ invoice_id: string; n: string; seq: string }>(
    "SELECT invoice_id, invoice_number AS n, number_seq::text AS seq FROM invoice WHERE opportunity_id = $1 ORDER BY number_seq", [opportunityId],
  );
  assert.deepEqual(issued.map((r) => r.seq), [(before + 1n).toString(), (before + 2n).toString()]);
  for (const r of issued) assert.match(r.n, /^INV-1405-\d{6,}$/);
  const counter = await counterOf(1405);
  assert.equal(counter, before + 2n);

  // Everything below is attempted by the restricted role itself.
  const restricted = new Pool({ connectionString: restrictedUrl(), max: 2 });
  const as = (sql: string, params: unknown[] = []) => restricted.query(sql, params);
  const tx = async (statements: string[]) => {
    const db = await restricted.connect();
    try {
      await db.query("BEGIN");
      for (const sql of statements) await db.query(sql);
      await db.query("COMMIT");
    } catch (e) {
      await db.query("ROLLBACK").catch(() => undefined);
      throw e;
    } finally {
      db.release();
    }
  };
  const copy = (year: string, seq: string) =>
    `INSERT INTO invoice (invoice_id, allocation_id, liable_party_id, liable_side, opportunity_id, fee_basis_amount, fee_amount_irr,
                          fee_rate_percent, tariff_model, tariff_config_version_id, status, issued_at, updated_at, number_year, number_seq)
     SELECT gen_random_uuid(), allocation_id, liable_party_id, liable_side, opportunity_id, fee_basis_amount, fee_amount_irr,
            fee_rate_percent, tariff_model, tariff_config_version_id, status, issued_at, updated_at, ${year}, ${seq}
       FROM invoice WHERE invoice_id = '${issued[0].invoice_id}'`;
  const take = "UPDATE invoice_number_counter SET last_value = last_value + 1 WHERE solar_year = 1405";
  try {
    // Direct insertion of a number that was not taken, and reuse of a committed one.
    await assert.rejects(as(copy("1405", `${counter + 1n}`)), /not the number just taken/);
    await assert.rejects(as(copy("1405", `${counter + 500n}`)), /not the number just taken/);
    await assert.rejects(as(copy("1404", "1")), /does not fit the issuance time/);
    await assert.rejects(as(copy("1405", `${counter}`)), /duplicate key/);
    // Taking a number properly and then failing to issue returns the number.
    await assert.rejects(tx([take, copy("1405", `${counter + 1n}`)]), /duplicate key/);
    // A committed number cannot be changed.
    // A committed number cannot be changed: the role has no UPDATE on those columns at all, nor on the financial ones.
    for (const column of ["number_seq = number_seq + 10", "number_year = 1406", "fee_amount_irr = 1", "liable_party_id = gen_random_uuid()", "issued_at = now()"]) {
      await assert.rejects(as(`UPDATE invoice SET ${column}`), /permission denied/, column);
    }
    // The text of the number is generated by the database; PostgreSQL refuses to set it before it looks at privileges.
    await assert.rejects(as("UPDATE invoice SET invoice_number = 'INV-1405-999999'"), /generated column|can only be updated to DEFAULT/);
    // A row lock needs the UPDATE privilege: on an append-only table the role has none, so the refusal is the privilege, not a trigger.
    for (const table of APPEND_ONLY) {
      await assert.rejects(as(`SELECT 1 FROM ${table} FOR UPDATE`), /permission denied/, `UPDATE privilege on ${table}`);
      await assert.rejects(as(`DELETE FROM ${table} WHERE false`), /permission denied/, `DELETE privilege on ${table}`);
    }
    await assert.rejects(as("UPDATE invoice_number_counter SET solar_year = 1500 WHERE solar_year = 1405"), /permission denied/);

    // Arbitrary counter movement.
    await assert.rejects(as("UPDATE invoice_number_counter SET last_value = last_value + 5 WHERE solar_year = 1405"), /exactly one/);
    await assert.rejects(as("UPDATE invoice_number_counter SET last_value = 1 WHERE solar_year = 1405"), /exactly one/);
    await assert.rejects(as(take), /no invoice carries it/);
    await assert.rejects(tx([take, "SET CONSTRAINTS ALL IMMEDIATE"]), /no invoice carries it/);
    await assert.rejects(tx([take, "SET CONSTRAINTS ALL DEFERRED"]), /no invoice carries it/);
    await assert.rejects(as("INSERT INTO invoice_number_counter (solar_year, last_value) VALUES (1500, 1)"), /no invoice carries it/);
    await assert.rejects(as("INSERT INTO invoice_number_counter (solar_year, last_value) VALUES (1500, 77)"), /must start at 1/);

    // Deletion and truncation of protected financial rows.
    for (const table of PROTECTED) {
      await assert.rejects(as(`DELETE FROM ${table}`), /permission denied/, `DELETE FROM ${table}`);
      await assert.rejects(as(`TRUNCATE ${table} CASCADE`), /permission denied/, `TRUNCATE ${table}`);
    }

    // Trigger, constraint, function and schema manipulation.
    await assert.rejects(as("ALTER TABLE invoice DISABLE TRIGGER ALL"), /must be owner|permission denied/);
    await assert.rejects(as("ALTER TABLE invoice DISABLE TRIGGER invoice_number_insert_trg"), /must be owner/);
    await assert.rejects(as("ALTER TABLE invoice_number_counter DISABLE TRIGGER invoice_number_counter_issued_trg"), /must be owner/);
    await assert.rejects(as("DROP TRIGGER invoice_number_update_trg ON invoice"), /must be owner/);
    await assert.rejects(as("ALTER TABLE invoice DROP CONSTRAINT invoice_number_parts_key"), /must be owner/);
    await assert.rejects(as("ALTER TABLE invoice ALTER COLUMN number_seq DROP NOT NULL"), /must be owner/);
    await assert.rejects(as("CREATE OR REPLACE FUNCTION invoice_number_guard() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RETURN NEW; END $f$"), /must be owner|permission denied/);
    await assert.rejects(as("DROP FUNCTION invoice_number_counter_issued() CASCADE"), /must be owner/);
    await assert.rejects(as("DROP TABLE invoice_number_counter CASCADE"), /must be owner/);
    await assert.rejects(as("CREATE TABLE numbering_bypass (a int)"), /permission denied/);
    await assert.rejects(as(`ALTER TABLE invoice OWNER TO ${ROLE}`), /must be owner/);
    // PostgreSQL answers a grant without grant option with a warning, not always an error: what counts is that nothing was gained.
    await as(`GRANT ALL ON invoice TO ${ROLE}`).catch(() => undefined);
    await assert.rejects(as("DELETE FROM invoice"), /permission denied/);

    // Privilege escalation.
    await assert.rejects(as(`SET ROLE ${owner}`), /permission denied/);
    await assert.rejects(as(`SET SESSION AUTHORIZATION ${owner}`), /permission denied/);
    await assert.rejects(as("SET session_replication_role = replica"), /permission denied/);
    await assert.rejects(as(`ALTER ROLE ${ROLE} SUPERUSER`), /permission denied|must be superuser|Only roles with/);
    await assert.rejects(as(`GRANT ${owner} TO ${ROLE}`), /permission denied|must have admin option|Only roles with/);
    await as("RESET ROLE");
    assert.equal((await as("SELECT current_user AS u")).rows[0].u, ROLE);
    await assert.rejects(as("SELECT * FROM flyway_schema_history"), /permission denied/);
  } finally {
    await restricted.end();
  }

  // Nothing moved: the same two invoices with the same numbers, and the same counter.
  assert.equal(await counterOf(1405), counter);
  assert.equal(await counterOf(1500), 0n);
  assert.deepEqual(
    await query("SELECT invoice_id, invoice_number AS n, number_seq::text AS seq FROM invoice WHERE opportunity_id = $1 ORDER BY number_seq", [opportunityId]),
    issued,
  );
});

test("restricted runtime role: payment confirmation, withdrawal, reconciliation and tier determination work with data privileges only; the historical import and its milestone need the separate import role, so the runtime role cannot make Tiered determinable", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  await createRestrictedRole();
  const bidder = actor();
  const milestones = () => query<{ milestone: string }>("SELECT milestone FROM volume_ledger_milestone ORDER BY milestone");
  const importPool = new Pool({ connectionString: restrictedUrl(IMPORT_ROLE), max: 1 });
  /** The import's own connection, under the role that may write the milestone. */
  const asImport = async <T>(fn: (db: import("pg").PoolClient) => Promise<T>): Promise<T> => {
    const db = await importPool.connect();
    try {
      await db.query("BEGIN");
      const value = await fn(db);
      await db.query("COMMIT");
      return value;
    } catch (e) {
      await db.query("ROLLBACK").catch(() => undefined);
      throw e;
    } finally {
      db.release();
    }
  };
  await closePool();
  process.env.DATABASE_URL = restrictedUrl();
  try {
    assert.equal((await query<{ u: string }>("SELECT current_user AS u"))[0].u, ROLE);
    // A real competition up to Closed, allocated, all as the runtime role.
    const start = IN_1405 - HOUR;
    const { opportunityId } = await publish({
      base_price: "1", price_step: "1", qcap: "10", qmin: "1", quantity_step: "1",
      start_time: new Date(start).toISOString(), end_time: new Date(IN_1405).toISOString(),
    });
    assert.equal(((await submitOffer(bidder, offerBody(opportunityId, "10", "10"), at(start + 60_000))).body as { status?: string }).status, "accepted");
    await runCompetitionEnd(await lease(END_JOB, opportunityId), "w1", at(IN_1405));
    const allocationId = (await query<{ allocation_id: string }>("SELECT allocation_id FROM allocation WHERE opportunity_id = $1", [opportunityId]))[0].allocation_id;
    await confirmAsWinner(bidder, opportunityId, allocationId, IN_1405 + 60_000);
    await confirmSetAsOrganizer(opportunityId, IN_1405 + 120_000);
    const invoices = await query<{ invoice_id: string; allocation_id: string; liable_party_id: string; fee: string }>(
      "SELECT invoice_id, allocation_id, liable_party_id, fee_amount_irr::text AS fee FROM invoice WHERE opportunity_id = $1 ORDER BY number_seq", [opportunityId],
    );
    assert.equal(invoices.length, 2);

    // Payment confirmation and its withdrawal, through the service's own functions.
    const confirmationId = randomUUID();
    const paid = await recordPaymentConfirmation({
      invoiceId: invoices[0].invoice_id, paymentConfirmationId: confirmationId, confirmedAt: new Date(IN_1405 + 3 * HOUR).toISOString(), fullySettled: true,
      eventId: randomUUID(), paidAt: new Date(IN_1405 + 2 * HOUR).toISOString(), allocationId: invoices[0].allocation_id,
      tradingPartyId: invoices[0].liable_party_id, amountIrr: invoices[0].fee, currency: "IRR",
    }, at(IN_1405 + 4 * HOUR));
    assert.ok(["credited", "recorded"].includes(paid.outcome), paid.outcome);
    assert.equal((await query<{ status: string }>("SELECT status FROM invoice WHERE invoice_id = $1", [invoices[0].invoice_id]))[0].status, "settled");
    const other = await recordPaymentConfirmation({
      invoiceId: invoices[1].invoice_id, paymentConfirmationId: randomUUID(), confirmedAt: new Date(IN_1405 + 3 * HOUR).toISOString(), fullySettled: true, eventId: randomUUID(),
    }, at(IN_1405 + 4 * HOUR));
    assert.ok(["credited", "recorded"].includes(other.outcome), other.outcome);
    await recordConfirmationWithdrawal({
      withdrawalId: randomUUID(), paymentConfirmationId: confirmationId, invoiceId: invoices[0].invoice_id,
      withdrawnAt: new Date(IN_1405 + 5 * HOUR).toISOString(), actorId: "operator-test", eventId: randomUUID(),
    }, at(IN_1405 + 6 * HOUR));
    assert.equal((await query("SELECT 1 FROM volume_correction")).length, 1);
    assert.notEqual((await query<{ status: string }>("SELECT status FROM invoice WHERE invoice_id = $1", [invoices[0].invoice_id]))[0].status, "settled");
    // Reconciliation reads only.
    const reconciled = await reconcileLedger(getPool());
    assert.equal(reconciled.historyComplete, false);

    // The runtime role cannot write a milestone, directly or through the import: nothing of the import stays.
    await assert.rejects(
      query("INSERT INTO volume_ledger_milestone (milestone, report_sha256, approval_reference, detail) VALUES ('trading_party_identity_confirmed', 'x', 'not an approval', '{}'::jsonb)"),
      /permission denied for table volume_ledger_milestone/,
    );
    const plan = await planHistoricalImport(getPool());
    const entriesBefore = (await query("SELECT 1 FROM party_volume_entry")).length;
    await assert.rejects(
      executeHistoricalImport({ approvedReportSha256: plan.reportSha256, approvalReference: "TEST-FIXTURE-NOT-AN-APPROVAL" }, at(IN_1405 + 7 * HOUR)),
      /permission denied for table volume_ledger_milestone/,
    );
    assert.deepEqual([(await query("SELECT 1 FROM party_volume_entry")).length, await historyComplete(getPool()), await milestones()], [entriesBefore, false, []]);
    // Without the milestones a tier is not determined: the allocation would be held, never given another rate.
    const conditions = { windowDays: 30, schedule: [{ upTo: "100000", percent: "1.0" }, { upTo: null, percent: "0.5" }], configVersionId: randomUUID() };
    const held = await withTransaction(async (db) => determineTiers(db, [invoices[1].liable_party_id], conditions, await dbClock(db)));
    assert.deepEqual(held, { ok: false, hold: "tiered_ledger_history_incomplete" });

    // The same import on its own connection, under the import role, completes the history.
    const imported = await executeHistoricalImport(
      { approvedReportSha256: plan.reportSha256, approvalReference: "TEST-FIXTURE-NOT-AN-APPROVAL" }, at(IN_1405 + 7 * HOUR), undefined, asImport,
    );
    assert.equal(imported.historyComplete, true);
    assert.deepEqual(await milestones(), [{ milestone: "history_complete" }]);
    // The second milestone is not the import's to write; here the test database's superuser stands in for its authorized writer.
    await closePool();
    process.env.DATABASE_URL = ORIGINAL_URL;
    await query("INSERT INTO volume_ledger_milestone (milestone, report_sha256, approval_reference, detail) VALUES ('trading_party_identity_confirmed', 'test-fixture', 'TEST-FIXTURE-NOT-AN-APPROVAL', '{\"fixture\": true}'::jsonb)");
    await closePool();
    process.env.DATABASE_URL = restrictedUrl();
    // With both milestones the runtime role determines a tier and records it.
    const determined = await withTransaction(async (db) => determineTiers(db, [invoices[1].liable_party_id], conditions, await dbClock(db)));
    assert.equal(determined.ok, true, JSON.stringify(determined));
    assert.equal((await query("SELECT 1 FROM party_tier_determination")).length, 1);
    // What was recorded stays as it is.
    for (const table of ["invoice_settlement", "volume_correction", "party_volume_entry", "party_tier_determination", "volume_ledger_milestone"]) {
      await assert.rejects(query(`DELETE FROM ${table}`), /permission denied/, `DELETE FROM ${table}`);
      await assert.rejects(query(`TRUNCATE ${table} CASCADE`), /permission denied/, `TRUNCATE ${table}`);
    }
  } finally {
    await importPool.end();
    await closePool();
    process.env.DATABASE_URL = ORIGINAL_URL;
  }
});
