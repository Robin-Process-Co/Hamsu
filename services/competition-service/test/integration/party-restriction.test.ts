import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { mkdtempSync, writeFileSync } from "fs";
import { createServer, type IncomingMessage, type ServerResponse } from "http";
import type { AddressInfo } from "net";
import { tmpdir } from "os";
import { join } from "path";
import {
  applyPartyRestrictionEvent, comparePartyRestrictions, markUnreadableEvent, PARTY_RESTRICTION_CHANGED, partyRestrictionState, readPartyRestriction, recordPartyRestrictions, type PartyRestriction, type PartyRestrictionSnapshot,
} from "../../src/competition/party-restriction";
import { startPartyRestrictionWorkers } from "../../src/competition/party-restriction-worker";
import { createPublisher } from "../../src/infra/amqp";
import { query } from "../../src/infra/db";
import type { Envelope } from "../../src/infra/outbox";
import { fetchPartyRestrictionSnapshot } from "../../src/infra/party-restriction-source";
import { forgetServiceToken } from "../../src/infra/service-token";
import { test } from "../harness";

/**
 * The copy of identity's party restrictions (`identity.party_restriction_changed` and its snapshot).
 * PostgreSQL is the real one. Identity is a function or a local server here: SIMULATED. The broker
 * and the real identity route are NOT TESTED here. Nothing in this file pauses or freezes anything:
 * the copy has no consequence yet.
 */
// Fixed instants well before any run: a revision made after a snapshot is rightly not expected in it.
const T0 = "2026-11-30T08:00:00.000Z";
const T1 = "2026-11-30T09:30:00.250Z";
const T2 = "2026-11-30T10:00:00.000Z";
const expired = (since = T0) => ({ cause: "passport_expired", since });
const revoked = (since = T1) => ({ cause: "verification_revoked", since });
const state = (partyId: string, revision: number, causes: Array<{ cause: string; since: string }>, occurredAt = T2): PartyRestriction =>
  ({ party_id: partyId, restricted: causes.length > 0, causes, revision, occurred_at: occurredAt });
const snapshotOf = (parties: PartyRestriction[], at = new Date().toISOString()) => async (): Promise<PartyRestrictionSnapshot> => ({ snapshotAt: at, parties });
const stored = (partyId: string) =>
  query<{ revision: string; causes: unknown }>("SELECT revision, causes FROM party_restriction WHERE party_id = $1", [partyId]).then((rows) => rows[0] ?? null);
const sync = () => query<{ compared: boolean; last_error: string | null }>("SELECT compared_at IS NOT NULL AS compared, last_error FROM party_restriction_sync").then((rows) => rows[0]);
async function reset(): Promise<void> {
  await query("TRUNCATE party_restriction");
  await query("UPDATE party_restriction_sync SET compared_at = NULL, last_attempt_at = NULL, last_error = NULL, unreadable_event_at = NULL");
}

test("party restriction: only a state of the contract is read; a state that is refused is never read as clear", async () => {
  const partyId = randomUUID();
  const good = state(partyId, 2, [expired(), revoked()]);
  assert.deepEqual(readPartyRestriction({ ...good, party_id: partyId.toUpperCase(), extra: "ignored" }), good);
  assert.deepEqual(readPartyRestriction(state(partyId, 3, [])), state(partyId, 3, []));
  // A cause this service has no rule for is kept and counts as a restriction.
  const unknownCause = state(partyId, 4, [{ cause: "something_new", since: T0 }]);
  assert.deepEqual(readPartyRestriction(unknownCause), unknownCause);
  const refused: Array<[string, unknown]> = [
    ["party_id", { ...good, party_id: "x" }], ["party_id", { ...good, party_id: undefined }],
    ["revision", { ...good, revision: 0 }], ["revision", { ...good, revision: "2" }], ["revision", { ...good, revision: 1.5 }],
    ["occurred_at", { ...good, occurred_at: "2026-11-30 10:00:00" }], ["occurred_at", { ...good, occurred_at: "2026-11-30T10:00:00+03:30" }],
    ["causes", { ...good, causes: "passport_expired" }], ["causes", { ...good, causes: undefined }],
    // Not sorted, or a cause twice: one state has one form.
    ["causes", { ...good, causes: [revoked(), expired()] }], ["causes", { ...good, causes: [expired(), expired(T1)] }],
    ["causes.cause", { ...good, causes: ["passport_expired"] }], ["causes.cause", { ...good, causes: [{ cause: "Passport Expired", since: T0 }] }],
    ["causes.since", { ...good, causes: [{ cause: "passport_expired" }] }], ["causes.since", { ...good, causes: [{ cause: "passport_expired", since: "2026-12-01T00:00:00.000Z" }] }],
    // The flag and the causes contradict each other, either way.
    ["restricted", { ...good, restricted: false }], ["restricted", { ...state(partyId, 3, []), restricted: true }], ["restricted", { ...good, restricted: "true" }],
    ["party_id", null],
  ];
  for (const [field, value] of refused) {
    assert.throws(() => readPartyRestriction(value), new RegExp(`^Error: PARTY_RESTRICTION_INVALID: ${field.replace(".", "\\.")}$`), JSON.stringify(value));
  }
});

test("party restriction: the highest revision of a party wins, whatever the order and however often an event comes", async () => {
  await reset();
  const [a, b] = [randomUUID(), randomUUID()];
  assert.equal(await recordPartyRestrictions([state(a, 2, [expired(), revoked()])]), 1);
  // The earlier revision arrives late, the same one again, another party meanwhile.
  assert.equal(await recordPartyRestrictions([state(a, 1, [expired()], T0)]), 0);
  assert.equal(await recordPartyRestrictions([state(a, 2, [expired(), revoked()])]), 0);
  assert.equal(await recordPartyRestrictions([state(b, 1, [revoked()])]), 1);
  assert.deepEqual(await stored(a), { revision: "2", causes: [expired(), revoked()] });
  // Cleared: the row stays, with no cause. `since` of a cause that stays does not move.
  assert.equal(await recordPartyRestrictions([state(a, 3, [expired()]), state(b, 2, [])]), 2);
  assert.deepEqual([await stored(a), await stored(b)], [{ revision: "3", causes: [expired()] }, { revision: "2", causes: [] }]);
});

test("party restriction: the state is unknown until a complete, current snapshot was compared, and again when the last comparison is too old", async () => {
  await reset();
  const [a, b, never] = [randomUUID(), randomUUID(), randomUUID()];
  // An event alone does not make the state known: what was missed is not known.
  await recordPartyRestrictions([state(a, 1, [expired()], T0)]);
  assert.deepEqual(await partyRestrictionState(a), { state: "unknown" });

  assert.deepEqual(await comparePartyRestrictions(snapshotOf([state(a, 2, [expired(), revoked()]), state(b, 4, [])])), { ok: true, changed: 2 });
  assert.deepEqual(await partyRestrictionState(a), { state: "known", restricted: true, causes: [expired(), revoked()], revision: 2 });
  assert.deepEqual(await partyRestrictionState(b), { state: "known", restricted: false, causes: [], revision: 4 });
  // A party identity never listed was never restricted.
  assert.deepEqual(await partyRestrictionState(never), { state: "known", restricted: false, causes: [], revision: null });
  // The same snapshot again changes nothing.
  assert.deepEqual(await comparePartyRestrictions(snapshotOf([state(a, 2, [expired(), revoked()]), state(b, 4, [])])), { ok: true, changed: 0 });

  // Older than the limit: unknown again, also for the party that is on record as restricted.
  await query("UPDATE party_restriction_sync SET compared_at = clock_timestamp() - interval '901 seconds'");
  assert.deepEqual([await partyRestrictionState(a), await partyRestrictionState(never)], [{ state: "unknown" }, { state: "unknown" }]);
  await query("UPDATE party_restriction_sync SET compared_at = clock_timestamp() - interval '890 seconds'");
  assert.equal((await partyRestrictionState(a)).state, "known");
});

test("party restriction: a snapshot that is old, from the future, incomplete or outside the contract applies nothing and leaves the last comparison as it was", async () => {
  await reset();
  const [a, b] = [randomUUID(), randomUUID()];
  await recordPartyRestrictions([state(a, 2, [revoked()], T1)]);
  const attempt = async (fetch: () => Promise<PartyRestrictionSnapshot>) => [await comparePartyRestrictions(fetch), await stored(b), await sync()];
  const newer = state(b, 1, [expired()]);
  const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();

  // Leaves out a party known here, or gives it with a lower revision: not identity's whole state.
  assert.deepEqual(await attempt(snapshotOf([newer])), [{ ok: false, code: "PARTY_RESTRICTION_SNAPSHOT_INCOMPLETE" }, null, { compared: false, last_error: "PARTY_RESTRICTION_SNAPSHOT_INCOMPLETE" }]);
  assert.deepEqual((await attempt(snapshotOf([newer, state(a, 1, [], T0)])))[0], { ok: false, code: "PARTY_RESTRICTION_SNAPSHOT_INCOMPLETE" });
  assert.deepEqual(await stored(b), null);
  // From before the read began, and from the future.
  const complete = [newer, state(a, 2, [revoked()], T1)];
  assert.deepEqual((await attempt(snapshotOf(complete, ago(120))))[0], { ok: false, code: "PARTY_RESTRICTION_SNAPSHOT_NOT_CURRENT" });
  assert.deepEqual((await attempt(snapshotOf(complete, ago(-120))))[0], { ok: false, code: "PARTY_RESTRICTION_SNAPSHOT_NOT_CURRENT" });
  // No answer, and an answer outside the contract.
  assert.deepEqual((await attempt(async () => { throw new Error("down"); }))[0], { ok: false, code: "PARTY_RESTRICTION_COMPARISON_FAILED" });
  assert.deepEqual((await attempt(async () => ({ snapshotAt: new Date().toISOString(), parties: [readPartyRestriction({ ...newer, restricted: false })] })))[0],
    { ok: false, code: "PARTY_RESTRICTION_SNAPSHOT_INVALID" });
  assert.deepEqual([await stored(b), (await partyRestrictionState(a)).state], [null, "unknown"]);

  // A good one after the failures: applied, and the error is gone. A later failure does not take the comparison back.
  assert.deepEqual(await attempt(snapshotOf(complete)), [{ ok: true, changed: 1 }, { revision: "1", causes: [expired()] }, { compared: true, last_error: null }]);
  assert.deepEqual((await attempt(snapshotOf([newer])))[2], { compared: true, last_error: "PARTY_RESTRICTION_SNAPSHOT_INCOMPLETE" });
  assert.equal((await partyRestrictionState(a)).state, "known");
});

test("party restriction snapshot reader: every page or nothing; pages of one snapshot, each party once, and only an explicit null ends them", async () => {
  const [a, b] = [randomUUID(), randomUUID()].sort();
  const at = "2026-12-30T10:05:00.000Z";
  let pages: Record<string, { status?: number; body: unknown }> = {};
  const seen: Array<[string | undefined, string | undefined]> = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/token") return void res.end(JSON.stringify({ access_token: "test-token", expires_in: 300 }));
    seen.push([req.url, req.headers.authorization]);
    const page = pages[new URL(req.url ?? "", "http://x").searchParams.get("cursor") ?? ""] ?? { status: 404, body: {} };
    res.statusCode = page.status ?? 200;
    res.end(typeof page.body === "string" ? page.body : JSON.stringify(page.body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const secretFile = join(mkdtempSync(join(tmpdir(), "competition-test-")), "client-secret");
  writeFileSync(secretFile, "not-a-real-secret\n");
  const NAMES = ["IDENTITY_INTERNAL_URL", "CONFIG_READ_TOKEN_URL", "CONFIG_READ_CLIENT_ID", "CONFIG_READ_CLIENT_SECRET_FILE"];
  const saved = NAMES.map((name) => [name, process.env[name]] as const);
  const SCOPE = "hamsu-party-restriction-read";
  const code = (attempt: Promise<unknown>) => attempt.then(() => "ok", (e: Error & { partyRestrictionCode?: string }) => e.partyRestrictionCode ?? e.message);
  const first = state(a, 1, [expired()]);
  const second = state(b, 2, []);
  try {
    for (const name of NAMES) delete process.env[name];
    forgetServiceToken(SCOPE);
    assert.equal(await code(fetchPartyRestrictionSnapshot()), "PARTY_RESTRICTION_SOURCE_UNCONFIGURED");
    process.env.IDENTITY_INTERNAL_URL = `${origin}/`;
    assert.equal(await code(fetchPartyRestrictionSnapshot()), "PARTY_RESTRICTION_TOKEN_UNAVAILABLE");
    assert.equal(seen.length, 0);
    Object.assign(process.env, { CONFIG_READ_TOKEN_URL: `${origin}/token`, CONFIG_READ_CLIENT_ID: "svc-competition-service", CONFIG_READ_CLIENT_SECRET_FILE: secretFile });

    pages = { "": { body: { snapshot_at: at, parties: [first], next_cursor: "p 2" } }, "p 2": { body: { snapshot_at: at, parties: [second], next_cursor: null } } };
    assert.deepEqual(await fetchPartyRestrictionSnapshot(), { snapshotAt: at, parties: [first, second] });
    assert.deepEqual(seen, [
      ["/internal/identity/party-restrictions/snapshot", "Bearer test-token"], ["/internal/identity/party-restrictions/snapshot?cursor=p%202", "Bearer test-token"],
    ]);
    pages = { "": { body: { snapshot_at: at, parties: [], next_cursor: null } } };
    assert.deepEqual(await fetchPartyRestrictionSnapshot(), { snapshotAt: at, parties: [] });

    const page2 = (body: unknown, status?: number) => ({ "": { body: { snapshot_at: at, parties: [first], next_cursor: "2" } }, "2": { status, body } });
    const noSnapshots: Array<[string, Record<string, { status?: number; body: unknown }>]> = [
      ["PARTY_RESTRICTION_SOURCE_REFUSED", page2({}, 503)], ["PARTY_RESTRICTION_SOURCE_REFUSED", { "": { status: 403, body: {} } }],
      ["PARTY_RESTRICTION_INVALID: body", page2("not json")],
      // The second page is of another snapshot, repeats a party, or names itself as the next one.
      ["PARTY_RESTRICTION_INVALID: snapshot_at", page2({ snapshot_at: "2026-12-30T10:06:00.000Z", parties: [second], next_cursor: null })],
      ["PARTY_RESTRICTION_INVALID: party_id", page2({ snapshot_at: at, parties: [{ ...first, revision: 9 }], next_cursor: null })],
      ["PARTY_RESTRICTION_INVALID: next_cursor", page2({ snapshot_at: at, parties: [second], next_cursor: "2" })],
      // The end is not said, or the parties are not a list, or one of them is outside the contract.
      ["PARTY_RESTRICTION_INVALID: next_cursor", { "": { body: { snapshot_at: at, parties: [first] } } }],
      ["PARTY_RESTRICTION_INVALID: parties", { "": { body: { snapshot_at: at, next_cursor: null } } }],
      ["PARTY_RESTRICTION_INVALID: restricted", { "": { body: { snapshot_at: at, parties: [{ ...first, restricted: false }], next_cursor: null } } }],
      ["PARTY_RESTRICTION_INVALID: snapshot_at", { "": { body: { parties: [], next_cursor: null } } }],
    ];
    for (const [expected, next] of noSnapshots) {
      pages = next;
      assert.equal(await code(fetchPartyRestrictionSnapshot()), expected, JSON.stringify(next));
    }
    await new Promise((resolve) => server.close(resolve));
    assert.equal(await code(fetchPartyRestrictionSnapshot()), "PARTY_RESTRICTION_SOURCE_UNAVAILABLE");
  } finally {
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    forgetServiceToken(SCOPE);
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test("party restriction: closed unless switched on. Nothing is consumed and nothing compared, so every party stays unknown", async () => {
  await reset();
  const saved = [process.env.PARTY_RESTRICTION_SYNC_ENABLED, process.env.RABBITMQ_URL] as const;
  try {
    // No broker address either: a closed worker needs none and asks for none.
    delete process.env.RABBITMQ_URL;
    for (const value of [undefined, "false", "TRUE", "1", " true"]) {
      if (value === undefined) delete process.env.PARTY_RESTRICTION_SYNC_ENABLED; else process.env.PARTY_RESTRICTION_SYNC_ENABLED = value;
      await (startPartyRestrictionWorkers())();
    }
    assert.deepEqual(await sync(), { compared: false, last_error: null });
    assert.deepEqual(await partyRestrictionState(randomUUID()), { state: "unknown" });
  } finally {
    for (const [name, value] of [["PARTY_RESTRICTION_SYNC_ENABLED", saved[0]], ["RABBITMQ_URL", saved[1]]] as const) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test("party restriction: an event that cannot be read makes the copy unknown until a comparison that began afterwards, so an earlier clear does not go on standing", async () => {
  await reset();
  const partyId = randomUUID();
  const clear = state(partyId, 1, [], T0);
  const pause = () => new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(await comparePartyRestrictions(snapshotOf([clear])), { ok: true, changed: 1 });
  assert.deepEqual(await partyRestrictionState(partyId), { state: "known", restricted: false, causes: [], revision: 1 });

  // A readable event is applied; the copy stays known.
  await applyPartyRestrictionEvent(state(partyId, 2, [expired()], T1));
  assert.deepEqual(await partyRestrictionState(partyId), { state: "known", restricted: true, causes: [expired()], revision: 2 });

  // Revision 3 arrives in a form outside the contract: refused, nothing written, and nothing is known any more.
  await pause();
  await assert.rejects(applyPartyRestrictionEvent({ ...state(partyId, 3, []), restricted: true }), /PARTY_RESTRICTION_INVALID: restricted/);
  assert.deepEqual(await stored(partyId), { revision: "2", causes: [expired()] });
  assert.deepEqual([await partyRestrictionState(partyId), await partyRestrictionState(randomUUID())], [{ state: "unknown" }, { state: "unknown" }]);
  // A comparison that fails does not bring the state back.
  assert.equal((await comparePartyRestrictions(async () => { throw new Error("down"); })).ok, false);
  assert.equal((await partyRestrictionState(partyId)).state, "unknown");
  // One that began afterwards and succeeded does, with what identity says now.
  await pause();
  assert.deepEqual(await comparePartyRestrictions(snapshotOf([state(partyId, 3, [])])), { ok: true, changed: 1 });
  assert.deepEqual(await partyRestrictionState(partyId), { state: "known", restricted: false, causes: [], revision: 3 });
});

test("party restriction: a comparison that began before an unreadable event and finished after it does not make the copy known", async () => {
  await reset();
  const partyId = randomUUID();
  // The snapshot is read, and while its answer is on the way an event arrives that cannot be read.
  const outcome = await comparePartyRestrictions(async () => {
    const snapshot = { snapshotAt: new Date().toISOString(), parties: [state(partyId, 1, [], T0)] };
    await new Promise((resolve) => setTimeout(resolve, 20));
    await assert.rejects(applyPartyRestrictionEvent({ party_id: partyId }), /PARTY_RESTRICTION_INVALID/);
    return snapshot;
  });
  // The snapshot itself was good and is applied, but it says nothing about what the event meant.
  assert.deepEqual(outcome, { ok: true, changed: 1 });
  assert.deepEqual(await partyRestrictionState(partyId), { state: "unknown" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(await comparePartyRestrictions(snapshotOf([state(partyId, 1, [], T0)])), { ok: true, changed: 0 });
  assert.equal((await partyRestrictionState(partyId)).state, "known");
});

test("party restriction, real broker: switched on, the worker declares its queue, applies an event from the exchange, compares with the snapshot, and parks an event it cannot read", async () => {
  // A check that cannot run is a failure, not a pass.
  assert.ok(process.env.RABBITMQ_URL, "RABBITMQ_URL is required: this test needs a real broker");
  await reset();
  const run = randomUUID();
  const queue = `competition.party-restrictions.test-${run}`;
  const [fromSnapshot, fromEvent, unreadable] = [randomUUID(), randomUUID(), randomUUID()];
  const saved = process.env.PARTY_RESTRICTION_SYNC_ENABLED;
  process.env.PARTY_RESTRICTION_SYNC_ENABLED = "true";
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const connection = await require("amqplib").connect(process.env.RABBITMQ_URL);
  connection.on("error", () => undefined);
  const admin = await connection.createChannel();
  admin.on("error", () => undefined);
  const until = async (what: string, check: () => Promise<boolean> | boolean, tries = 300) => {
    for (let i = 0; i < tries; i++) {
      if (await check()) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.fail(`timed out waiting for: ${what}`);
  };
  const waiting = async (name: string): Promise<{ messages: number; consumers: number }> => {
    const look = await connection.createChannel();
    look.on("error", () => undefined);
    try {
      const found = await look.checkQueue(name);
      await look.close().catch(() => undefined);
      return { messages: found.messageCount as number, consumers: found.consumerCount as number };
    } catch (err) {
      if ((err as { code?: number }).code === 404) return { messages: 0, consumers: 0 };
      throw err;
    }
  };
  const envelope = (payload: Record<string, unknown>): Envelope => ({
    event_id: randomUUID(), event_type: PARTY_RESTRICTION_CHANGED, timestamp: new Date().toISOString(), aggregate_id: String(payload.party_id),
    actor_id: "system", anonymous_alias: null, correlation_id: null, schema_version: 1, payload,
  });
  // Identity's snapshot: what the test says it is at that moment, always complete.
  let listed: PartyRestriction[] = [state(fromSnapshot, 5, [revoked()])];
  let comparisons = 0;
  // The mark of the worker: the real one, which the test can make fail.
  let markFails = false;
  let markTries = 0;
  const stop = startPartyRestrictionWorkers({
    queue, compareMs: 200, maxDeliveries: 2,
    markUnreadable: async () => {
      markTries += 1;
      if (markFails) throw new Error("the mark cannot be written");
      await markUnreadableEvent();
    },
    fetchSnapshot: async () => {
      comparisons += 1;
      return { snapshotAt: new Date().toISOString(), parties: listed };
    },
  });
  const publisher = await createPublisher();
  try {
    await until("the consumer is on its queue", async () => (await waiting(queue)).consumers === 1);
    await until("the first comparison", async () => (await partyRestrictionState(fromSnapshot)).state === "known");
    assert.deepEqual(await partyRestrictionState(fromSnapshot), { state: "known", restricted: true, causes: [revoked()], revision: 5 });

    // An event from the exchange is applied without waiting for a comparison to bring it.
    const restricted = state(fromEvent, 1, [expired()], T1);
    listed = [...listed, restricted];
    await publisher.publish(envelope(restricted));
    await until("the event is applied", async () => (await stored(fromEvent)) !== null);
    assert.deepEqual(await stored(fromEvent), { revision: "1", causes: [expired()] });
    // The loop goes on comparing.
    const seen = comparisons;
    await until("another comparison", () => comparisons > seen + 1);

    // An event outside the contract: never applied, parked after the delivery limit, and it made the copy unknown at least once.
    await publisher.publish(envelope({ ...state(unreadable, 1, [expired()]), restricted: false }));
    await until("the unreadable event is parked", async () => (await waiting(`${queue}.dlq`)).messages === 1);
    assert.equal(await stored(unreadable), null);
    assert.equal((await query<{ marked: boolean }>("SELECT unreadable_event_at IS NOT NULL AS marked FROM party_restriction_sync"))[0].marked, true);
    // A comparison that began afterwards makes it known again.
    await until("known again after the unreadable event", async () => (await partyRestrictionState(fromEvent)).state === "known");

    // A message that is not an event at all never reaches the handler: it marks the copy all the same and is parked.
    const marked = async () => (await query<{ at: string | null }>("SELECT unreadable_event_at::text AS at FROM party_restriction_sync"))[0].at;
    const before = await marked();
    admin.publish("hamsu.domain", PARTY_RESTRICTION_CHANGED, Buffer.from("not json"), { persistent: true });
    await until("the message that is not JSON is parked", async () => (await waiting(`${queue}.dlq`)).messages === 2);
    assert.notEqual(await marked(), before);
    await until("known again after the message that is not JSON", async () => (await partyRestrictionState(fromEvent)).state === "known");

    // While the mark cannot be written the message stays: tried many more times than the delivery limit, it is not parked.
    markFails = true;
    let tries = markTries;
    admin.publish("hamsu.domain", PARTY_RESTRICTION_CHANGED, Buffer.from("not json either"), { persistent: true });
    await until("the mark was tried again and again", () => markTries >= tries + 6);
    assert.equal((await waiting(`${queue}.dlq`)).messages, 2);
    assert.equal((await partyRestrictionState(fromEvent)).state, "known");
    // The mark can be written again: the copy is unknown by the time the message is parked.
    let unmarked = await marked();
    markFails = false;
    await until("the kept message is parked", async () => (await waiting(`${queue}.dlq`)).messages === 3);
    assert.notEqual(await marked(), unmarked);
    await until("known again after the kept message", async () => (await partyRestrictionState(fromEvent)).state === "known");

    // An envelope of another type is acknowledged, not parked, and only once the mark is written.
    markFails = true;
    tries = markTries;
    unmarked = await marked();
    admin.sendToQueue(queue, Buffer.from(JSON.stringify({ ...envelope(state(unreadable, 2, [expired()])), event_type: "identity.something_else" })), { persistent: true });
    await until("the mark for the other type was tried again and again", () => markTries >= tries + 6);
    assert.deepEqual([await marked(), (await waiting(`${queue}.dlq`)).messages], [unmarked, 3]);
    markFails = false;
    await until("the other type is marked", async () => (await marked()) !== unmarked);
    await until("known again after the other type", async () => (await partyRestrictionState(fromEvent)).state === "known");
    assert.equal(await stored(unreadable), null);

    // A stop does not wait for the mark to work again: the message is left in its queue, unanswered.
    markFails = true;
    tries = markTries;
    admin.publish("hamsu.domain", PARTY_RESTRICTION_CHANGED, Buffer.from("not json at the stop"), { persistent: true });
    await until("the mark is being tried", () => markTries >= tries + 2);
    const stopBegan = Date.now();
    await stop();
    assert.ok(Date.now() - stopBegan < 10_000, "the stop waited for the mark");
    // Exactly that message: the envelope of the other type was acknowledged, and nothing more was parked.
    await until("the message is back in its queue", async () => (await waiting(queue)).messages === 1);
    assert.equal((await waiting(`${queue}.dlq`)).messages, 3);
  } finally {
    await stop().catch(() => undefined);
    await publisher.close();
    for (const name of [queue, `${queue}.dlq`]) await admin.deleteQueue(name).catch(() => undefined);
    await connection.close().catch(() => undefined);
    if (saved === undefined) delete process.env.PARTY_RESTRICTION_SYNC_ENABLED; else process.env.PARTY_RESTRICTION_SYNC_ENABLED = saved;
  }
});
