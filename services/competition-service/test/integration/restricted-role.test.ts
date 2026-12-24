import assert from "node:assert/strict";
import { Pool } from "pg";
import { END_JOB, runCompetitionEnd } from "../../src/competition/closure";
import { submitOffer } from "../../src/competition/offers";
import { closePool, query } from "../../src/infra/db";
import { test } from "../harness";
import { actor, at, counterOf, DEFAULT_CONFIG, lease, offerBody, publish, resetDb, setConfig } from "./helpers";

// Invoice numbering (Decision D-180) under a database role that is not a superuser and owns
// nothing. The role below is a CI fixture built from the privileges this service needs; it is
// not the platform's role design, which belongs to the infrastructure owner. It shows two
// things: the service's own issuance works with data privileges only, and such a role cannot
// get around the numbering rules.

const ROLE = "competition_runtime_ci";
const ROLE_PASSWORD = "test"; // throwaway, exists only in the CI database of one job
/** Financial tables whose rows the runtime role may never delete. */
const PROTECTED = [
  "invoice", "invoice_number_counter", "invoice_settlement", "invoice_status_transition",
  "party_volume_entry", "party_tier_determination", "volume_correction",
];
const HOUR = 3_600_000;
const IN_1405 = Date.parse("2027-01-01T11:00:00.000Z");
const ORIGINAL_URL = process.env.DATABASE_URL as string;
const restrictedUrl = () => {
  const url = new URL(ORIGINAL_URL);
  url.username = ROLE;
  url.password = ROLE_PASSWORD;
  return url.toString();
};

async function createRestrictedRole(): Promise<void> {
  await query(
    `DO $$ BEGIN
       IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${ROLE}') THEN
         CREATE ROLE ${ROLE} LOGIN PASSWORD '${ROLE_PASSWORD}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
       END IF;
     END $$`,
  );
  await query(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${ROLE}`);
  await query(`GRANT USAGE ON SCHEMA public TO ${ROLE}`);
  await query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${ROLE}`);
  await query(`REVOKE DELETE ON ${PROTECTED.join(", ")} FROM ${ROLE}`);
  await query(`DO $$ BEGIN IF to_regclass('public.flyway_schema_history') IS NOT NULL THEN REVOKE ALL ON flyway_schema_history FROM ${ROLE}; END IF; END $$`);
  await query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${ROLE}`);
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

  // The service's own code, connected as the restricted role: publication, offer, end, allocation, invoices.
  let opportunityId = "";
  await closePool();
  process.env.DATABASE_URL = restrictedUrl();
  try {
    const who = (await query<{ u: string; su: boolean }>("SELECT current_user AS u, (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS su"))[0];
    assert.deepEqual([who.u, who.su], [ROLE, false], "the service really runs as the restricted role");
    opportunityId = await ready(IN_1405);
    await runCompetitionEnd(await lease(END_JOB, opportunityId), "w1", at(IN_1405));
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
    await assert.rejects(as("UPDATE invoice SET number_seq = number_seq + 10"), /cannot change/);
    await assert.rejects(as("UPDATE invoice SET invoice_number = 'INV-1405-999999'"), /generated column|can only be updated to DEFAULT/);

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
