/** Identity restrictions of a party (D-221, D-222, D-229, D-239) on an isolated database. Synthetic records only. */
import { strict as assert } from "assert";
import { v4 as uuidv4 } from "uuid";
import { query, withTransaction } from "../db";
import { closePool, resetIdentitySchemaForTests } from "../otp/otp-test-harness";
import { ParticipationContextService } from "./participation-context.service";
import {
  applyPassportExpiry, PARTY_RESTRICTION_CHANGED, type PartyRestriction, partyRestrictionSnapshot, passportState, recordRestriction, type RestrictionCause,
} from "./party-restriction";
import { PartyRestrictionWorker, publishRestrictions, startPartyRestrictionWorker } from "./party-restriction.worker";
import { PartyStandingService } from "./party-standing";
import { addVerifiedIdentifier, createParty, type VerifiedIdentifier } from "./trading-party";

const contexts = new ParticipationContextService();
const standings = new PartyStandingService(contexts);
const standing = async (party: string) => (await standings.forParty(party)).reasons;
const record = (party: string, cause: RestrictionCause, holds: boolean) => withTransaction((c) => recordRestriction(c, party, cause, holds));
const names = (r: PartyRestriction | null | undefined) => r?.causes.map((c) => c.cause);
const listed = async () => new Map((await partyRestrictionSnapshot(undefined)).parties.map((p) => [p.party_id, p]));

let seq = 0;
const passportNumber = () => `P${String((seq += 1)).padStart(7, "0")}`;
/** The day in Tehran, `days` from today. */
const day = async (days: number) =>
  (await query<{ d: string }>(`SELECT ((clock_timestamp() AT TIME ZONE 'Asia/Tehran')::date + $1::int)::text AS d`, [days])).rows[0].d;

async function person(category: "iranian_individual" | "non_iranian_individual", evidence: VerifiedIdentifier[]) {
  const user = uuidv4();
  const caseId = uuidv4();
  await query(
    `INSERT INTO user_account (user_account_id, account_category, email, email_verified_at, password_set_at, password_hash,
       registration_lifecycle, status, is_foreign, created_at, updated_at)
     VALUES ($1,$2,$3,NOW(),NOW(),'x','active','active',$4,NOW(),NOW())`,
    [user, category, `restricted${(seq += 1)}@example.test`, category === "non_iranian_individual"]);
  await query(
    `INSERT INTO verification_case (verification_case_id, party_type, party_id, user_account_id, case_kind, status, created_at, updated_at)
     VALUES ($1,'natural_person',$2,$2,$3,'approved',NOW(),NOW())`,
    [caseId, user, category === "iranian_individual" ? "iranian_individual_kyc" : "non_iranian_identity"]);
  const party = await withTransaction((c) => createParty(c, "natural_person", caseId, evidence));
  await query(`UPDATE user_account SET trading_party_id = $2 WHERE user_account_id = $1`, [user, party]);
  const add = async (item: Partial<VerifiedIdentifier>) =>
    withTransaction((c) => addVerifiedIdentifier(c, party, caseId, { scheme: "passport", issuingCountry: "DE", value: passportNumber(), ...item }));
  return { user, party, add };
}
const holder = (expiresOn?: string) => person("non_iranian_individual", [{ scheme: "passport", issuingCountry: "DE", value: passportNumber(), expiresOn }]);
const passportOf = async (party: string) =>
  (await query<{ id: string }>(`SELECT trading_party_identifier_id AS id FROM trading_party_identifier WHERE trading_party_id = $1`, [party])).rows[0].id;

async function expiry() {
  const yesterday = await day(-1);
  const today = await day(0);
  const later = await day(400);
  const expired = await holder(yesterday);
  const lastDay = await holder(today);
  await holder(); // no last day recorded

  // The answer about one party does not wait for the check.
  assert.deepEqual(await standing(expired.party), ["IDENTITY_EXPIRED"]);
  assert.deepEqual(await standing(lastDay.party), [], "the last day is still valid");
  const context = await contexts.forAccount(expired.user);
  assert.equal(context.partyId, expired.party);
  for (const role of [context.organizer, context.participant]) assert.equal(role.reasons[0], "IDENTITY_EXPIRED");

  // Several checks at once record one change.
  const outcomes = await Promise.all([1, 2, 3].map(() => applyPassportExpiry()));
  assert.equal(outcomes.reduce((n, o) => n + o.changed, 0), 1);
  assert.equal(outcomes[0].undecided, 1, "a passport without a last day");
  assert.deepEqual(await applyPassportExpiry(), { changed: 0, undecided: 1 });
  const first = (await listed()).get(expired.party)!;
  assert.deepEqual([first.restricted, names(first), first.revision, first.causes[0].since], [true, ["passport_expired"], 1, first.occurred_at]);
  assert.equal((await listed()).size, 1, "a party that was never restricted is not listed");

  // Another passport is no renewal: some valid and some not is undecided, so the restriction stays (OD-108).
  await expired.add({ expiresOn: later });
  assert.deepEqual(await applyPassportExpiry(), { changed: 0, undecided: 2 });
  assert.deepEqual(await standing(expired.party), ["IDENTITY_EXPIRED"]);
  // The same mix on a party that is not restricted does not restrict it either.
  await lastDay.add({ expiresOn: yesterday });
  assert.deepEqual(await applyPassportExpiry(), { changed: 0, undecided: 3 });
  assert.equal((await listed()).has(lastDay.party), false);

  // A renewed passport takes the place of the old one.
  const renewed = await holder(yesterday);
  assert.equal((await applyPassportExpiry()).changed, 1);
  await renewed.add({ expiresOn: later, replaces: await passportOf(renewed.party) });
  assert.deepEqual(await standing(renewed.party), ["IDENTITY_EXPIRED"], "until the check has seen it");
  assert.equal((await applyPassportExpiry()).changed, 1);
  const cleared = (await listed()).get(renewed.party)!;
  assert.deepEqual([cleared.restricted, cleared.causes, cleared.revision], [false, [], 2]);
  assert.deepEqual(await standing(renewed.party), []);

  // An Iranian person is identified by the national number, whatever a further passport says.
  const iranian = await person("iranian_individual", [{ scheme: "ir_person_national_id", issuingCountry: "IR", value: "0000000019" }]);
  await iranian.add({ expiresOn: yesterday });
  assert.deepEqual(await applyPassportExpiry(), { changed: 0, undecided: 3 });
  assert.deepEqual(await standing(iranian.party), []);
  return iranian.party;
}

async function causes(party: string) {
  const revoked = (await record(party, "verification_revoked", true))!;
  assert.deepEqual([revoked.revision, names(revoked)], [1, ["verification_revoked"]]);
  assert.equal(await record(party, "verification_revoked", true), null, "nothing changed, no revision");
  assert.equal(await record(party, "passport_expired", false), null);
  assert.deepEqual(await standing(party), ["IDENTITY_REVOKED"]);

  // Each cause keeps its own beginning while the other one comes and goes.
  await new Promise((r) => setTimeout(r, 5));
  const both = (await record(party, "passport_expired", true))!;
  assert.deepEqual(names(both), ["passport_expired", "verification_revoked"]);
  assert.equal(both.causes[1].since, revoked.occurred_at);
  assert.equal(both.causes[0].since, both.occurred_at);
  assert.ok(both.occurred_at > revoked.occurred_at);
  assert.deepEqual(await standing(party), ["IDENTITY_EXPIRED", "IDENTITY_REVOKED"]);
  const one = (await record(party, "passport_expired", false))!;
  assert.deepEqual(one.causes, revoked.causes);
  const none = (await record(party, "verification_revoked", false))!;
  assert.deepEqual([none.restricted, none.causes, none.revision], [false, [], 4]);
  const again = (await record(party, "verification_revoked", true))!;
  assert.equal(again.causes[0].since, again.occurred_at, "a cause that returns begins anew");

  // The event holds exactly the state, and a refused transaction leaves neither.
  const events = async () => (await query<{ payload: PartyRestriction; event_type: string }>(
    `SELECT payload, event_type FROM outbox_message WHERE aggregate_id = $1 ORDER BY created_at`, [party])).rows;
  const sent = await events();
  assert.deepEqual(sent.map((e) => e.payload), [revoked, both, one, none, again]);
  assert.ok(sent.every((e) => e.event_type === PARTY_RESTRICTION_CHANGED));
  assert.deepEqual(Object.keys(sent[0].payload).sort(), ["causes", "occurred_at", "party_id", "restricted", "revision"]);
  await assert.rejects(withTransaction(async (c) => {
    await recordRestriction(c, party, "verification_revoked", false);
    throw new Error("later step failed");
  }), /later step failed/);
  assert.equal((await events()).length, 5);
  assert.equal((await listed()).get(party)!.revision, 5);

  // Parallel changes of one party get one revision each.
  const parallel = await Promise.all([record(party, "passport_expired", true), record(party, "passport_expired", true), record(party, "verification_revoked", false)]);
  assert.deepEqual(parallel.filter(Boolean).map((r) => r!.revision).sort(), [6, 7]);

  for (const sql of [`UPDATE party_restriction_revision SET occurred_at = NOW()`, `DELETE FROM party_restriction_revision`]) {
    await assert.rejects(query(sql), /permanent/);
  }
  await assert.rejects(record(uuidv4(), "verification_revoked", true), /foreign key/);
}

async function snapshot(party: string) {
  const whole = await partyRestrictionSnapshot(undefined);
  assert.equal(whole.next_cursor, null);
  assert.ok(whole.parties.length >= 3);
  // Page by page, with a change between two pages: every page answers for the same instant.
  const pages = [await partyRestrictionSnapshot(undefined, 1)];
  await new Promise((r) => setTimeout(r, 5));
  await record(party, "verification_revoked", true);
  while (pages[pages.length - 1].next_cursor) pages.push(await partyRestrictionSnapshot(pages[pages.length - 1].next_cursor, 1));
  assert.deepEqual(pages.flatMap((p) => p.parties), whole.parties);
  assert.deepEqual([...new Set(pages.map((p) => p.snapshot_at))], [pages[0].snapshot_at]);
  assert.equal((await listed()).get(party)!.revision, whole.parties.find((p) => p.party_id === party)!.revision + 1);
  const at = Buffer.from(`${whole.snapshot_at}|x`, "utf8").toString("base64url");
  for (const cursor of ["", "x", at, ["a", "b"], "a".repeat(201)]) {
    await assert.rejects(partyRestrictionSnapshot(cursor), (err: { getStatus?: () => number }) => err.getStatus?.() === 400);
  }
}

const pending = async () => Number((await query<{ n: string }>(`SELECT count(*) AS n FROM outbox_message WHERE status = 'pending'`)).rows[0].n);

async function sending(party: string) {
  const waiting = await pending();
  assert.ok(waiting > 2);
  const seen: string[] = [];
  // A failure keeps the event and the later ones, and is the caller's to see.
  await assert.rejects(publishRestrictions({
    publish: async (envelope) => {
      if (seen.length === 2) throw new Error("EVENT_UNROUTABLE: test");
      seen.push(envelope.event_id);
    },
  }), /EVENT_UNROUTABLE/);
  assert.equal(await pending(), waiting - 2);

  if (!process.env.RABBITMQ_URL) {
    assert.ok(!process.env.CI, "RABBITMQ_URL is required in CI");
    return;
  }
  // Real broker: the worker sends what waited and what is recorded while it runs.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const connection = await require("amqplib").connect(process.env.RABBITMQ_URL);
  const channel = await connection.createChannel();
  await channel.assertExchange("hamsu.domain", "topic", { durable: true });
  const { queue } = await channel.assertQueue("", { exclusive: true });
  await channel.bindQueue(queue, "hamsu.domain", PARTY_RESTRICTION_CHANGED);
  const received: { event_id: string; aggregate_id: string; schema_version: number; actor_id: string; payload: PartyRestriction }[] = [];
  await channel.consume(queue, (m: { content: Buffer } | null) => m && received.push(JSON.parse(m.content.toString("utf8"))), { noAck: true });
  const stop = startPartyRestrictionWorker(true);
  try {
    const last = (await record(party, "verification_revoked", false))!;
    const until = Date.now() + 20_000;
    while (received.length < waiting - 1) {
      assert.ok(Date.now() < until, `received ${received.length} of ${waiting - 1}`);
      await new Promise((r) => setTimeout(r, 100));
    }
    const event = received[received.length - 1];
    assert.deepEqual([event.payload, event.aggregate_id, event.schema_version, event.actor_id], [last, party, 1, "system"]);
    assert.ok(received.every((e) => !seen.includes(e.event_id)), "what was sent is not sent again");
  } finally {
    await stop();
    await connection.close();
  }
  assert.equal(await pending(), 0);
}

/** The last day ends at midnight in Tehran, 20:30 UTC, also where the UTC day is another one. */
async function midnight() {
  const { party } = await holder("2099-01-01");
  const state = (at: string) => passportState(party, query, new Date(at));
  assert.equal(await state("2098-12-31T21:00:00Z"), "valid", "its last day has begun in Tehran");
  assert.equal(await state("2099-01-01T20:29:59.999Z"), "valid");
  assert.equal(await state("2099-01-01T20:30:00Z"), "expired");
}

/** One party that cannot be recorded: the others are, and neither the check nor a snapshot passes for complete. */
async function oneFails() {
  const yesterday = await day(-1);
  const [first, second] = [await holder(yesterday), await holder(yesterday)].map((p) => p.party).sort();
  await query(`CREATE FUNCTION refuse_one() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.trading_party_id = '${first}' THEN RAISE EXCEPTION 'synthetic refusal'; END IF; RETURN NEW; END $$`);
  await query(`CREATE TRIGGER refuse_one BEFORE INSERT ON party_restriction_revision FOR EACH ROW EXECUTE FUNCTION refuse_one()`);
  try {
    await assert.rejects(applyPassportExpiry(), /PASSPORT_CHECK_INCOMPLETE: 1 parties, first: synthetic refusal/);
    await assert.rejects(partyRestrictionSnapshot(undefined), /PASSPORT_CHECK_INCOMPLETE/);
    const { rows } = await query<{ id: string }>(`SELECT trading_party_id AS id FROM party_restriction_revision WHERE trading_party_id = ANY($1)`, [[first, second]]);
    assert.deepEqual(rows.map((r) => r.id), [second]);
  } finally {
    await query(`DROP TRIGGER refuse_one ON party_restriction_revision`);
    await query(`DROP FUNCTION refuse_one()`);
  }
  assert.equal((await applyPassportExpiry()).changed, 1);
}

/** The switch closes the sending only: a renewal ends the restriction, and its event waits. */
async function eventsOff() {
  const yesterday = await day(-1);
  const renewed = await holder(yesterday);
  assert.equal((await applyPassportExpiry()).changed, 1);
  await renewed.add({ expiresOn: await day(400), replaces: await passportOf(renewed.party) });
  const waiting = await pending();
  delete process.env.PARTY_RESTRICTION_EVENTS_ENABLED;
  const worker = new PartyRestrictionWorker();
  worker.onApplicationBootstrap();
  try {
    const until = Date.now() + 20_000;
    while ((await standing(renewed.party)).length > 0) {
      assert.ok(Date.now() < until, "the renewal was not seen");
      await new Promise((r) => setTimeout(r, 50));
    }
    // Longer than one turn of the sender.
    await new Promise((r) => setTimeout(r, 1500));
  } finally {
    await worker.onModuleDestroy();
  }
  assert.equal(await pending(), waiting + 1, "nothing is sent");
}

/** A record from before the clock stepped back lies ahead of it. The party stays in the snapshot, on every page. */
async function clockSteppedBack() {
  const { party } = await holder(await day(400));
  const ahead = new Date(Date.now() + 3_600_000).toISOString();
  await query(`INSERT INTO party_restriction_revision (trading_party_id, revision, verification_revoked_since, occurred_at) VALUES ($1,1,$2,$2)`, [party, ahead]);
  const whole = await partyRestrictionSnapshot(undefined);
  assert.equal(whole.snapshot_at, ahead);
  assert.deepEqual(names(whole.parties.find((p) => p.party_id === party)), ["verification_revoked"]);
  const next = (await record(party, "verification_revoked", false))!;
  assert.equal(next.occurred_at, ahead, "a later change is never before the earlier one");
  assert.equal((await listed()).get(party)!.revision, 2);
}

async function run() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required for party-restriction.test.ts");
  await resetIdentitySchemaForTests();
  // Stands in for the approved evidence policy, which does not exist.
  await query(`INSERT INTO identity_policy_version (policy_version, prepared_by) VALUES (1,'maker')`);
  await query(
    `INSERT INTO identity_evidence_rule (policy_version, party_type, identifier_scheme, issuing_country, value_pattern, can_establish_party)
     VALUES (1,'natural_person','passport','DE','[A-Z0-9]{8}',TRUE)`);
  await query(`UPDATE identity_policy_version SET status = 'approved', approved_by = 'checker', approval_reference = 'synthetic', approved_at = NOW()`);
  assert.deepEqual((await partyRestrictionSnapshot(undefined)).parties, []);
  const iranian = await expiry();
  await causes(iranian);
  await snapshot(iranian);
  await sending(iranian);
  await midnight();
  await oneFails();
  await eventsOff();
  await clockSteppedBack();
  await closePool();
  console.log("party-restriction.test.ts: ok");
}

run().catch(async (err) => {
  console.error(err);
  await closePool().catch(() => undefined);
  process.exit(1);
});
