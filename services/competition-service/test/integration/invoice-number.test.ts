import assert from "node:assert/strict";
import { Pool, type PoolClient } from "pg";
import { END_JOB, runCompetitionEnd } from "../../src/competition/closure";
import { formatInvoiceNumber, solarHijriYear, takeInvoiceNumber } from "../../src/competition/invoice-number";
import { submitOffer } from "../../src/competition/offers";
import type { Clock, ClockFn } from "../../src/competition/store";
import { query, withTransaction } from "../../src/infra/db";
import type { DomainError } from "../../src/infra/errors";
import { test } from "../harness";
import { actor, at, counterOf, DEFAULT_CONFIG, events, lease, offerBody, publish, resetDb, setConfig } from "./helpers";

// Internal invoice number (Decision D-180), against a real PostgreSQL. The counter table is
// deliberately not emptied between tests (it refuses that), so every expectation is relative
// to the counter value read at the start of the test.

const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
const IN_1405 = Date.parse("2027-01-01T11:00:00.000Z");
const START_OF_1406 = Date.parse("2027-03-20T20:30:00.000Z"); // 1 Farvardin 1406, 00:00 in Tehran

async function fresh(): Promise<void> {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
}

/** A competition with `winners` winners that is ready to end at `endMs`. Nothing is issued yet. */
async function ready(endMs: number, winners = 1): Promise<string> {
  const start = endMs - HOUR;
  const { opportunityId } = await publish({
    base_price: "1", price_step: "1", qcap: String(10 * winners), qmin: "1", quantity_step: "1",
    start_time: iso(start), end_time: iso(endMs),
  });
  for (let i = 0; i < winners; i += 1) {
    const offer = await submitOffer(actor(), offerBody(opportunityId, String(10 - i), "10"), at(start + 60_000 + i));
    assert.equal((offer.body as { status?: string }).status, "accepted", JSON.stringify(offer.body));
  }
  return opportunityId;
}
const end = async (opportunityId: string, clock: ClockFn) => runCompetitionEnd(await lease(END_JOB, opportunityId), "w1", clock);

type Numbered = { invoice_id: string; allocation_id: string; liable_side: string; year: number; seq: string; text: string; issued_at: Date };
const numbersOf = (opportunityId?: string) =>
  query<Numbered>(
    `SELECT invoice_id, allocation_id, liable_side, number_year AS year, number_seq::text AS seq, invoice_number AS text, issued_at
       FROM invoice WHERE ($1::uuid IS NULL OR opportunity_id = $1) ORDER BY number_year, number_seq`,
    [opportunityId ?? null],
  );
const range = (after: bigint, n: number) => Array.from({ length: n }, (_, i) => (after + BigInt(i + 1)).toString());
const code = (promise: Promise<unknown>) => promise.then(() => "ok", (e: DomainError) => e.code ?? String(e));

test("invoice number D-180: every invoice of an allocation is numbered in its issuing transaction, with the year of its own issuance time", async () => {
  await fresh();
  const before = await counterOf(1405);
  const opportunityId = await ready(IN_1405, 3);
  assert.equal(await counterOf(1405), before, "nothing is numbered before issuance");
  await end(opportunityId, at(IN_1405));

  const rows = await numbersOf(opportunityId);
  assert.equal(rows.length, 6); // three allocations, two liable parties each
  assert.deepEqual(rows.map((r) => r.seq), range(before, 6));
  for (const r of rows) {
    assert.equal(r.year, 1405);
    assert.equal(r.year, solarHijriYear(r.issued_at), "the year is that of issued_at");
    assert.equal(r.issued_at.getTime(), IN_1405, "issued_at is the one server reading of the transaction");
    assert.equal(r.text, formatInvoiceNumber(r.year, BigInt(r.seq)), "the database and the service write the number the same way");
    assert.match(r.text, /^INV-1405-\d{6,}$/);
  }
  // The two invoices of one allocation follow each other: the counter row stays locked until the transaction ends.
  for (let i = 0; i < rows.length; i += 2) {
    assert.equal(rows[i].allocation_id, rows[i + 1].allocation_id);
    assert.deepEqual([rows[i].liable_side, rows[i + 1].liable_side], ["organizer", "winning_participant"]);
  }
  assert.equal(await counterOf(1405), before + 6n);
  // The event carries the committed number, and nothing else identifies the invoice differently.
  const issued = await events("fee.invoice_issued");
  assert.deepEqual(issued.map((e) => e.invoice_number).sort(), rows.map((r) => r.text).sort());
  const byId = new Map(rows.map((r) => [r.invoice_id, r.text]));
  for (const e of issued) assert.equal(e.invoice_number, byId.get(e.invoice_id as string));

  // A repeated end request finds no job, issues nothing and takes no number.
  await assert.rejects(lease(END_JOB, opportunityId), /no pending/);
  assert.equal((await numbersOf(opportunityId)).length, 6);
  assert.equal(await counterOf(1405), before + 6n);
});

test("invoice number D-180: concurrent issuers on independent connection pools never share or skip a committed number", async () => {
  await fresh();
  const before = await counterOf(1405);
  const clock: Clock = await at(IN_1405)(undefined as never);
  // A second pool stands for a second service instance: its connections share nothing with the first but the database.
  const second = new Pool({ connectionString: process.env.DATABASE_URL, max: 8 });
  const viaSecond = async (): Promise<string> => {
    const db: PoolClient = await second.connect();
    try {
      await db.query("BEGIN");
      const n = await takeInvoiceNumber(db, clock);
      await db.query("SELECT pg_sleep(0.005)"); // keep the row locked for a moment so the others really wait
      await db.query("COMMIT");
      return n.seq.toString();
    } catch (e) {
      await db.query("ROLLBACK");
      throw e;
    } finally {
      db.release();
    }
  };
  const viaFirst = () => withTransaction(async (db) => (await takeInvoiceNumber(db, clock)).seq.toString());
  try {
    const taken = await Promise.all(Array.from({ length: 60 }, (_, i) => (i % 2 === 0 ? viaFirst() : viaSecond())));
    assert.equal(new Set(taken).size, 60, "no number is handed out twice");
    assert.deepEqual([...taken].sort((a, b) => Number(BigInt(a) - BigInt(b))), range(before, 60), "and none is skipped when every transaction commits");
    assert.equal(await counterOf(1405), before + 60n);
  } finally {
    await second.end();
  }

  // The same with the real issuing job: six competitions end at once.
  const ids: string[] = [];
  for (let i = 0; i < 6; i += 1) ids.push(await ready(IN_1405));
  const jobs = [];
  for (const id of ids) jobs.push(await lease(END_JOB, id));
  await Promise.all(jobs.map((job) => runCompetitionEnd(job, "w1", at(IN_1405))));
  const rows = await numbersOf();
  assert.equal(rows.length, 12);
  assert.deepEqual(rows.map((r) => r.seq), range(before + 60n, 12));
  for (let i = 0; i < rows.length; i += 2) assert.equal(rows[i].allocation_id, rows[i + 1].allocation_id, "a pair is never split by another issuer");
  assert.equal(await counterOf(1405), before + 72n);
});

test("invoice number D-180: a failed issuance takes no number, and an uncommitted number is visible to no one else", async () => {
  await fresh();
  const before = await counterOf(1405);
  const clock: Clock = await at(IN_1405)(undefined as never);
  let seen: bigint | null = null;
  await assert.rejects(
    withTransaction(async (db) => {
      const n = await takeInvoiceNumber(db, clock);
      assert.equal(n.seq, before + 1n);
      seen = await counterOf(1405); // another connection, while this transaction is open
      throw new Error("issuance failed after the number was taken");
    }),
    /issuance failed/,
  );
  assert.equal(seen, before, "the open transaction's number was not visible outside it");
  assert.equal(await counterOf(1405), before, "the rollback returned the number");

  // The same when the database refuses the invoice itself: the allocation does not exist.
  await assert.rejects(
    withTransaction(async (db) => {
      const n = await takeInvoiceNumber(db, clock);
      await db.query(
        `INSERT INTO invoice (invoice_id, allocation_id, liable_party_id, liable_side, opportunity_id, fee_basis_amount, fee_amount_irr,
                              fee_rate_percent, tariff_model, tariff_config_version_id, status, issued_at, updated_at, number_year, number_seq)
         VALUES (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'organizer', gen_random_uuid(), 1, 1, 1, 'fixed',
                 gen_random_uuid(), 'issued', $1, $1, $2, $3)`,
        [clock.iso, n.year, n.seq.toString()],
      );
    }),
    /foreign key/,
  );
  assert.equal(await counterOf(1405), before);
  assert.equal((await numbersOf()).length, 0);

  // After the restart the next issuance simply continues.
  const opportunityId = await ready(IN_1405);
  await end(opportunityId, at(IN_1405));
  assert.deepEqual((await numbersOf(opportunityId)).map((r) => r.seq), range(before, 2));
});

test("invoice number D-180: the database refuses to change, duplicate or invent a number, and to lower, reset or remove the counter", async () => {
  await fresh();
  const a = await ready(IN_1405);
  const b = await ready(IN_1405);
  await end(a, at(IN_1405));
  await end(b, at(IN_1405));
  const [a1] = await numbersOf(a);
  const [b1] = await numbersOf(b);
  const snapshot = async () => JSON.stringify(await numbersOf());
  const before = await snapshot();
  const counter = await counterOf(1405);

  // A committed number cannot be changed, directly or through its parts.
  await assert.rejects(query("UPDATE invoice SET number_seq = number_seq + 100 WHERE invoice_id = $1", [a1.invoice_id]), /cannot change/);
  await assert.rejects(query("UPDATE invoice SET number_year = 1404 WHERE invoice_id = $1", [a1.invoice_id]), /cannot change/);
  await assert.rejects(query("UPDATE invoice SET invoice_number = 'INV-1405-000999' WHERE invoice_id = $1", [a1.invoice_id]), /generated column|can only be updated to DEFAULT/);
  // An unrelated change of the row leaves it as it is.
  await query("UPDATE invoice SET updated_at = updated_at + interval '1 second' WHERE invoice_id = $1", [a1.invoice_id]);

  const copyOf = (invoiceId: string, year: unknown, seq: unknown) =>
    `INSERT INTO invoice (invoice_id, allocation_id, liable_party_id, liable_side, opportunity_id, fee_basis_amount, fee_amount_irr,
                          fee_rate_percent, tariff_model, tariff_config_version_id, status, issued_at, updated_at, number_year, number_seq)
     SELECT gen_random_uuid(), allocation_id, liable_party_id, liable_side, opportunity_id, fee_basis_amount, fee_amount_irr,
            fee_rate_percent, tariff_model, tariff_config_version_id, status, issued_at, updated_at, ${year}, ${seq}
       FROM invoice WHERE invoice_id = '${invoiceId}'`;
  // A number that was never taken from the counter, or no number at all, cannot be written.
  await assert.rejects(query(copyOf(a1.invoice_id, 1405, `${counter + 50n}`)), /was not taken from the counter/);
  await assert.rejects(query(copyOf(a1.invoice_id, 1390, 1)), /was not taken from the counter/);
  await assert.rejects(query(copyOf(a1.invoice_id, "NULL", "NULL")), /null value|was not taken from the counter/);
  await assert.rejects(query(copyOf(a1.invoice_id, 1405, 0)), /check constraint|was not taken/);
  // Another invoice cannot carry a number that is already committed. Its own row is taken out
  // first, in a transaction that ends in a rollback, so that only the number can collide.
  await withTransaction(async (db) => {
    const row = (await db.query("SELECT * FROM invoice WHERE invoice_id = $1", [b1.invoice_id])).rows[0];
    await db.query("DELETE FROM invoice WHERE invoice_id = $1", [b1.invoice_id]);
    await assert.rejects(
      db.query(
        `INSERT INTO invoice (invoice_id, allocation_id, liable_party_id, liable_side, opportunity_id, fee_basis_amount, fee_amount_irr,
                              fee_rate_percent, tariff_model, tariff_config_version_id, status, issued_at, updated_at, number_year, number_seq)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [row.invoice_id, row.allocation_id, row.liable_party_id, row.liable_side, row.opportunity_id, row.fee_basis_amount, row.fee_amount_irr,
          row.fee_rate_percent, row.tariff_model, row.tariff_config_version_id, row.status, row.issued_at, row.updated_at, a1.year, a1.seq],
      ),
      /invoice_number_parts_key|invoice_number_key/,
    );
  });

  // The counter only grows.
  await assert.rejects(query("UPDATE invoice_number_counter SET last_value = last_value - 1 WHERE solar_year = 1405"), /only increases/);
  await assert.rejects(query("UPDATE invoice_number_counter SET last_value = last_value WHERE solar_year = 1405"), /only increases/);
  await assert.rejects(query("UPDATE invoice_number_counter SET last_value = 1 WHERE solar_year = 1405"), /only increases|check constraint/);
  await assert.rejects(query("UPDATE invoice_number_counter SET solar_year = 1390, last_value = last_value + 1 WHERE solar_year = 1405"), /only increases/);
  await assert.rejects(query("DELETE FROM invoice_number_counter WHERE solar_year = 1405"), /cannot be removed/);
  await assert.rejects(query("TRUNCATE invoice_number_counter"), /cannot be removed/);
  await assert.rejects(query("INSERT INTO invoice_number_counter (solar_year, last_value) VALUES (1299, 1)"), /check constraint/);
  await assert.rejects(query("INSERT INTO invoice_number_counter (solar_year, last_value) VALUES (1777, 0)"), /check constraint/);

  assert.equal(await counterOf(1405), counter);
  const after = JSON.parse(await snapshot()) as Numbered[];
  assert.deepEqual(after.map((r) => [r.invoice_id, r.year, r.seq, r.text]), (JSON.parse(before) as Numbered[]).map((r) => [r.invoice_id, r.year, r.seq, r.text]));
  assert.equal(after.length, 4);

  // The schema the service writes to is the mandatory one of V10.
  const columns = await query<{ column_name: string; is_nullable: string; is_generated: string }>(
    `SELECT column_name, is_nullable, is_generated FROM information_schema.columns
      WHERE table_name = 'invoice' AND column_name IN ('number_year', 'number_seq', 'invoice_number') ORDER BY column_name`,
  );
  assert.deepEqual(columns.map((c) => [c.column_name, c.is_nullable, c.is_generated]), [
    ["invoice_number", "YES", "ALWAYS"], ["number_seq", "NO", "NEVER"], ["number_year", "NO", "NEVER"],
  ]);
  assert.equal((await query<{ n: string }>("SELECT count(*)::text AS n FROM invoice WHERE invoice_number IS NULL"))[0].n, "0");
});

test("invoice number D-180: the annual sequence restarts at 00:00 Tehran on 1 Farvardin; a transaction keeps the year of its one clock reading", async () => {
  await fresh();
  const lastOf1405 = await counterOf(1405);
  const lastOf1406 = await counterOf(1406);
  const beforeBoundary = await ready(START_OF_1406 - 1);
  const atBoundary = await ready(START_OF_1406);

  // The clock is read once per issuing transaction. However long the transaction then runs, and
  // even if it commits after midnight, issued_at and the numbering year come from that reading.
  let readings = 0;
  const lastMillisecond: ClockFn = async (db) => {
    readings += 1;
    return at(START_OF_1406 - 1)(db);
  };
  await end(beforeBoundary, lastMillisecond);
  assert.equal(readings, 1);
  const old = await numbersOf(beforeBoundary);
  assert.deepEqual(old.map((r) => [r.year, r.seq, r.issued_at.getTime()]), range(lastOf1405, 2).map((seq) => [1405, seq, START_OF_1406 - 1]));

  await end(atBoundary, at(START_OF_1406));
  const fresh1406 = await numbersOf(atBoundary);
  assert.deepEqual(fresh1406.map((r) => [r.year, r.seq]), range(lastOf1406, 2).map((seq) => [1406, seq]));
  if (lastOf1406 === 0n) assert.deepEqual(fresh1406.map((r) => r.text), ["INV-1406-000001", "INV-1406-000002"]);
  // The two years count independently.
  assert.equal(await counterOf(1405), lastOf1405 + 2n);
  assert.equal(await counterOf(1406), lastOf1406 + 2n);

  // Leap year 1408: its 366th day (30 Esfand) still belongs to 1408; 1409 starts at the next Tehran midnight.
  const leapDay = Date.parse("2030-03-20T10:00:00.000Z");
  const startOf1409 = Date.parse("2030-03-20T20:30:00.000Z");
  const inLeap = await ready(leapDay);
  const after = await ready(startOf1409);
  await end(inLeap, at(leapDay));
  await end(after, at(startOf1409));
  assert.deepEqual((await numbersOf(inLeap)).map((r) => r.year), [1408, 1408]);
  assert.deepEqual((await numbersOf(after)).map((r) => r.year), [1409, 1409]);
});

test("invoice number D-180: beyond 999999 the number is written in full, never cut", async () => {
  await fresh();
  const endMs = Date.parse("2040-06-01T10:00:00.000Z");
  const year = solarHijriYear(new Date(endMs));
  assert.equal(year, 1419);
  // Test fixture: the counter of a far year is moved forward, which the database allows (it only refuses going back).
  const current = await counterOf(year);
  assert.ok(current <= 999_998n, "this test runs once per database");
  if (current === 0n) await query("INSERT INTO invoice_number_counter (solar_year, last_value) VALUES ($1, 999998)", [year]);
  else if (current < 999_998n) await query("UPDATE invoice_number_counter SET last_value = 999998 WHERE solar_year = $1", [year]);
  const opportunityId = await ready(endMs, 2);
  await end(opportunityId, at(endMs));
  const rows = await numbersOf(opportunityId);
  assert.deepEqual(rows.map((r) => r.text), ["INV-1419-999999", "INV-1419-1000000", "INV-1419-1000001", "INV-1419-1000002"]);
  assert.deepEqual(rows.map((r) => r.seq), ["999999", "1000000", "1000001", "1000002"]);
  // BIGINT capacity: a value far beyond 32 bits is stored and written exactly.
  const big = (await query<{ text: string }>(
    `SELECT 'INV-' || 1419::text || '-' || CASE WHEN v < 1000000 THEN lpad(v::text, 6, '0') ELSE v::text END AS text
       FROM (SELECT 9007199254740993::bigint AS v) s`,
  ))[0].text;
  assert.equal(big, formatInvoiceNumber(1419, 9_007_199_254_740_993n));
});

test("invoice number D-180: without a verified calendar nothing is issued and no number is taken", async () => {
  await fresh();
  const before = await counterOf(1405);
  const clock: Clock = await at(IN_1405)(undefined as never);
  const gregorian = (instant: Date) => String(instant.getUTCFullYear());
  assert.equal(await code(withTransaction((db) => takeInvoiceNumber(db, clock, gregorian))), "INVOICE_NUMBER_CALENDAR_UNAVAILABLE");
  assert.equal(await code(withTransaction((db) => takeInvoiceNumber(db, clock, () => ""))), "INVOICE_NUMBER_CALENDAR_UNAVAILABLE");
  assert.equal(await code(withTransaction((db) => takeInvoiceNumber(db, { ms: 0n, iso: "not a time" }))), "INVOICE_NUMBER_CALENDAR_UNAVAILABLE");
  assert.equal(await counterOf(1405), before);
  assert.equal((await numbersOf()).length, 0);
});
