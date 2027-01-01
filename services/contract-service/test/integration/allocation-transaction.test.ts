import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { mkdtempSync, writeFileSync } from "fs";
import { createServer, type IncomingMessage, type ServerResponse } from "http";
import type { AddressInfo } from "net";
import { tmpdir } from "os";
import { join } from "path";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { CounterpartyController } from "../../src/http/counterparty.controller";
import { query, withTransaction } from "../../src/infra/db";
import { httpDisclosurePort, setDisclosurePort, type CounterpartyFields, type Disclosure } from "../../src/infra/disclosure-port";
import type { DomainError } from "../../src/infra/errors";
import { setIdentityPort } from "../../src/infra/identity";
import type { Envelope } from "../../src/infra/outbox";
import { recordEstablished, transactionOf } from "../../src/transaction/allocation-transaction";
import { startAllocationRecordConsumer } from "../../src/transaction/consumer";
import { readCounterparty } from "../../src/transaction/counterparty-read";
import { test } from "../harness";

/**
 * The transaction record and the counterparty read of Decision D-291. PostgreSQL is the real one.
 * Identity and competition-service are doubles (SIMULATED); no broker is used, so the handler is
 * called as the consumer calls it and the queue itself is NOT TESTED here.
 */
const code = (attempt: Promise<unknown>) => attempt.then(() => "ok", (e: DomainError) => e.code ?? String((e as Error).message));
const count = async (table: string) => Number((await query<{ n: string }>(`SELECT count(*)::text AS n FROM ${table}`))[0].n);
async function fresh(): Promise<void> {
  // The record refuses TRUNCATE. Only the test database is emptied, by its superuser.
  await withTransaction(async (db) => {
    await db.query("SET LOCAL session_replication_role = replica");
    await db.query("TRUNCATE allocation_transaction, outbox_message");
  });
}
const ESTABLISHED = "2027-03-10T08:30:00.000Z";
type Fact = { allocation_id: string; opportunity_id: string; organizer_party_id: string; participant_party_id: string; established_at: string };
const fact = (extra: Partial<Fact> = {}): Fact => ({
  allocation_id: randomUUID(), opportunity_id: randomUUID(), organizer_party_id: randomUUID(), participant_party_id: randomUUID(), established_at: ESTABLISHED, ...extra,
});
const event = (payload: Record<string, unknown>, eventId = randomUUID()): Envelope => ({
  event_id: eventId, event_type: "allocation.established", timestamp: ESTABLISHED, aggregate_id: String(payload.opportunity_id ?? ""),
  actor_id: "system", anonymous_alias: null, correlation_id: null, schema_version: 1, payload,
});

test("D-291 transaction record: one row per established allocation, written once; a repeat changes nothing and other facts are refused", async () => {
  await fresh();
  const first = fact();
  const envelope = event(first);
  assert.equal(await recordEstablished(envelope), "recorded");
  assert.deepEqual(await transactionOf(first.allocation_id), {
    allocationId: first.allocation_id, opportunityId: first.opportunity_id, organizerPartyId: first.organizer_party_id,
    participantPartyId: first.participant_party_id, establishedAt: ESTABLISHED,
  });
  // The same event again, and the same fact under a new event id: the first record stays.
  assert.equal(await recordEstablished(envelope), "already_recorded");
  assert.equal(await recordEstablished(event(first)), "already_recorded");
  const source = async () => (await query<{ id: string }>("SELECT source_event_id AS id FROM allocation_transaction WHERE allocation_id = $1", [first.allocation_id]))[0].id;
  assert.deepEqual([await count("allocation_transaction"), await source()], [1, envelope.event_id]);

  // Other facts for the same allocation, and the same event id for another allocation: refused, nothing written over.
  for (const other of [{ participant_party_id: randomUUID() }, { organizer_party_id: randomUUID() }, { opportunity_id: randomUUID() }, { established_at: "2027-03-10T08:30:00.001Z" }]) {
    await assert.rejects(recordEstablished(event({ ...first, ...other })), /other facts/);
  }
  await assert.rejects(recordEstablished(event(fact(), envelope.event_id)), /other facts/);
  // What is not a fact of the contract is refused before anything is written.
  const same = randomUUID();
  for (const bad of [
    { ...fact(), allocation_id: "x" }, { ...fact(), participant_party_id: null }, { ...fact(), established_at: "soon" }, { ...fact(), established_at: 5 },
    { ...fact(), organizer_party_id: same, participant_party_id: same }, {},
  ]) {
    await assert.rejects(recordEstablished(event(bad as Record<string, unknown>)), /allocation\.established: /);
  }
  assert.deepEqual([await count("allocation_transaction"), await source()], [1, envelope.event_id]);
  assert.equal(await transactionOf("not-an-id"), null);
  // The record states nothing further: no event of this service follows from it.
  assert.equal(await count("outbox_message"), 0);
});

test("D-291 transaction record: append-only in the database itself", async () => {
  await fresh();
  const one = fact();
  await recordEstablished(event(one));
  for (const statement of [
    "UPDATE allocation_transaction SET established_at = now()", "DELETE FROM allocation_transaction", "TRUNCATE allocation_transaction",
  ]) {
    await assert.rejects(query(statement), /append-only/, statement);
  }
  assert.equal((await transactionOf(one.allocation_id))?.establishedAt, ESTABLISHED);
});

test("D-291 record consumer: closed unless its switch says exactly true; closed it opens no connection", async () => {
  const saved = { sw: process.env.ALLOCATION_RECORD_CONSUMER_ENABLED, url: process.env.RABBITMQ_URL };
  try {
    delete process.env.RABBITMQ_URL;
    for (const value of [undefined, "", "false", "TRUE", "1"]) {
      if (value === undefined) delete process.env.ALLOCATION_RECORD_CONSUMER_ENABLED; else process.env.ALLOCATION_RECORD_CONSUMER_ENABLED = value;
      await startAllocationRecordConsumer()();
    }
  } finally {
    for (const [name, value] of [["ALLOCATION_RECORD_CONSUMER_ENABLED", saved.sw], ["RABBITMQ_URL", saved.url]] as const) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

/** Doubles of identity and of competition-service's disclosure read. */
const sessions = new Map<string, { accountId: string; partyId: string | null }>();
const disclosed = new Map<string, Disclosure>();
const asked: string[] = [];
let disclosureDown = false;
/** What the double of competition-service gives for the fields: a value, null, or no answer. */
let details: CounterpartyFields | null | "down" = null;
const fieldReads: Array<[string, string]> = [];
const PERSON: CounterpartyFields = { partyKind: "person", name: "Synthetic Person", companyName: null, representativeName: null, contactMobile: "+4915100000000", syntheticTest: true };
const COMPANY: CounterpartyFields = { partyKind: "company", name: null, companyName: "Synthetic Co", representativeName: "Synthetic Person", contactMobile: null, syntheticTest: false };
function install(): void {
  sessions.clear();
  disclosed.clear();
  asked.length = 0;
  disclosureDown = false;
  details = null;
  fieldReads.length = 0;
  setIdentityPort({
    async resolveSession(headers) {
      const found = sessions.get(/(?:^|;\s*)s=([a-z]+)/.exec(headers.cookie ?? "")?.[1] ?? "");
      if (!found) throw new (require("../../src/infra/errors").DomainError)("UNAUTHORIZED", "Session required", 401);
      return { userAccountId: found.accountId };
    },
    async actingParty(userAccountId) {
      for (const s of sessions.values()) if (s.accountId === userAccountId) return s.partyId;
      throw new Error("unknown account");
    },
    async acting(userAccountId) {
      return { partyId: await this.actingParty(userAccountId), syntheticTest: false };
    },
  });
  setDisclosurePort({
    async disclosure(allocationId) {
      asked.push(allocationId);
      if (disclosureDown) throw new Error("down");
      return disclosed.get(allocationId) ?? null;
    },
    async counterparty(allocationId, askingPartyId) {
      fieldReads.push([allocationId, askingPartyId]);
      if (details === "down") throw new Error("down");
      return details;
    },
  });
}
const signIn = (name: string, partyId: string | null = randomUUID()) => {
  sessions.set(name, { accountId: randomUUID(), partyId });
  return partyId;
};
async function withRead<T>(value: string | undefined, work: () => Promise<T>): Promise<T> {
  const saved = process.env.COUNTERPARTY_READ_ENABLED;
  if (value === undefined) delete process.env.COUNTERPARTY_READ_ENABLED; else process.env.COUNTERPARTY_READ_ENABLED = value;
  try {
    return await work();
  } finally {
    if (saved === undefined) delete process.env.COUNTERPARTY_READ_ENABLED; else process.env.COUNTERPARTY_READ_ENABLED = saved;
  }
}

test("D-291 counterparty read: only a party of an established allocation reads it; every other case is one refusal, and no party id or field leaves", async () => {
  install();
  const organizer = signIn("org") as string;
  const winner = signIn("win") as string;
  signIn("other");
  signIn("nobody", null);
  const allocationId = randomUUID();
  const waiting = randomUUID();
  disclosed.set(allocationId, { allocationId, organizerPartyId: organizer, participantPartyId: winner, establishedAt: ESTABLISHED });
  const read = (session: string | null, id: string) => readCounterparty(session ? { cookie: `s=${session}` } : {}, id);

  // Closed: nobody reads and nothing is asked, with or without a session.
  for (const value of [undefined, "false", "TRUE"]) {
    await withRead(value, async () => {
      assert.equal(await code(read("org", allocationId)), "COUNTERPARTY_READ_NOT_AVAILABLE");
      assert.equal(await code(read(null, allocationId)), "COUNTERPARTY_READ_NOT_AVAILABLE");
    });
  }
  assert.deepEqual(asked, []);

  await withRead("true", async () => {
    assert.equal(await code(read(null, allocationId)), "UNAUTHORIZED");
    assert.equal(await code(read("ghost", allocationId)), "UNAUTHORIZED");
    const asOrganizer = await read("org", allocationId.toUpperCase());
    assert.deepEqual(asOrganizer, { allocationId, establishedAt: ESTABLISHED, side: "organizer", counterparty: null });
    assert.deepEqual(await read("win", allocationId), { allocationId, establishedAt: ESTABLISHED, side: "participant", counterparty: null });
    for (const view of [asOrganizer, await read("win", allocationId)]) {
      const text = JSON.stringify(view);
      assert.equal(text.includes(organizer) || text.includes(winner), false);
    }
    // Another party, an account that acts for no party, an allocation that is not established, an unknown id, no id: the same refusal.
    const refusals: Array<[string, string]> = [["other", allocationId], ["nobody", allocationId], ["org", waiting], ["win", randomUUID()], ["org", "x"], ["org", "1 OR 1=1"]];
    for (const [session, id] of refusals) assert.equal(await code(read(session, id)), "COUNTERPARTY_NOT_DISCLOSED", `${session} ${id}`);
    // Neither a malformed id nor an account without a party reaches competition-service.
    assert.equal(asked.includes("x") || asked.includes("1 OR 1=1"), false);
    // The fields are asked only for a party of the allocation, with the party that identity gave for the session.
    assert.deepEqual(fieldReads, [[allocationId, organizer], [allocationId, winner], [allocationId, winner]]);

    // D-324: what competition-service carries from identity is passed on as it is, and nothing else.
    details = PERSON;
    assert.deepEqual(await read("org", allocationId), { allocationId, establishedAt: ESTABLISHED, side: "organizer", counterparty: PERSON });
    details = COMPANY;
    const asWinner = await read("win", allocationId);
    assert.deepEqual(asWinner, { allocationId, establishedAt: ESTABLISHED, side: "participant", counterparty: COMPANY });
    assert.equal(JSON.stringify(asWinner).includes(organizer) || JSON.stringify(asWinner).includes(winner), false);
    // The fields cannot be read now: neither "nothing to show" nor "not disclosed". A stranger still gets the one refusal.
    details = "down";
    assert.equal(await code(read("org", allocationId)), "COUNTERPARTY_DETAILS_UNAVAILABLE");
    fieldReads.length = 0;
    assert.equal(await code(read("other", allocationId)), "COUNTERPARTY_NOT_DISCLOSED");
    assert.deepEqual(fieldReads, []);

    // No answer is neither "disclosed" nor "not disclosed".
    disclosureDown = true;
    assert.equal(await code(read("org", allocationId)), "DISCLOSURE_UNAVAILABLE");
    assert.equal(await code(read("other", allocationId)), "DISCLOSURE_UNAVAILABLE");
    assert.deepEqual(fieldReads, []);
  });
  // A read: nothing was recorded by it.
  assert.equal(await count("outbox_message"), 0);
});

test("http D-291 counterparty read: the route needs a session, is never cached, and answers the stable codes", async () => {
  install();
  const organizer = signIn("org") as string;
  signIn("other");
  const allocationId = randomUUID();
  disclosed.set(allocationId, { allocationId, organizerPartyId: organizer, participantPartyId: randomUUID(), establishedAt: ESTABLISHED });
  @Module({ controllers: [CounterpartyController] })
  class TestModule {}
  const app = await NestFactory.create(TestModule, { logger: false });
  await app.listen(0, "127.0.0.1");
  const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  const call = async (id: string, session?: string) => {
    const res = await fetch(`${base}/api/v1/contracts/allocations/${id}/counterparty`, { headers: session ? { cookie: `s=${session}` } : {} });
    return { status: res.status, cache: res.headers.get("cache-control"), body: (await res.json()) as Record<string, unknown> };
  };
  try {
    const closed = await withRead(undefined, () => call(allocationId, "org"));
    assert.deepEqual([closed.status, closed.body.code], [503, "COUNTERPARTY_READ_NOT_AVAILABLE"]);
    await withRead("true", async () => {
      const none = await call(allocationId);
      assert.deepEqual([none.status, none.body.code], [401, "UNAUTHORIZED"]);
      const open = await call(allocationId, "org");
      assert.deepEqual([open.status, open.cache], [200, "no-store"]);
      assert.deepEqual(open.body, { allocationId, establishedAt: ESTABLISHED, side: "organizer", counterparty: null });
      for (const [id, session] of [[allocationId, "other"], [randomUUID(), "org"], ["x", "org"]]) {
        const refused = await call(id, session);
        assert.deepEqual([refused.status, refused.body.code, Object.keys(refused.body).sort()], [409, "COUNTERPARTY_NOT_DISCLOSED", ["code", "message"]], id);
      }
      details = COMPANY;
      const shown = await call(allocationId, "org");
      assert.deepEqual([shown.status, shown.cache, shown.body.counterparty], [200, "no-store", COMPANY]);
      details = "down";
      const noFields = await call(allocationId, "org");
      assert.deepEqual([noFields.status, noFields.body.code, Object.keys(noFields.body).sort()], [503, "COUNTERPARTY_DETAILS_UNAVAILABLE", ["code", "message"]]);
      disclosureDown = true;
      const down = await call(allocationId, "org");
      assert.deepEqual([down.status, down.body.code], [503, "DISCLOSURE_UNAVAILABLE"]);
    });
    // OpenAPI (agent.md §7): the route is documented with its answer and its three refusals, as the contract states them.
    const document = SwaggerModule.createDocument(app, new DocumentBuilder().build());
    const operation = document.paths["/api/v1/contracts/allocations/{allocationId}/counterparty"]?.get;
    assert.ok(operation, "the route is in the document");
    assert.deepEqual([operation.operationId, Object.keys(operation.responses).sort()], ["readCounterparty", ["200", "401", "409", "503"]]);
    const view = document.components?.schemas?.CounterpartyViewDto as { properties: Record<string, unknown>; required?: string[] };
    assert.deepEqual(Object.keys(view.properties).sort(), ["allocationId", "counterparty", "establishedAt", "side"]);
    // The disclosed fields are the five of D-324 and the test mark of D-362, and no other.
    const shownFields = document.components?.schemas?.CounterpartyFieldsDto as { properties: Record<string, unknown> };
    assert.deepEqual(Object.keys(shownFields.properties).sort(), ["companyName", "contactMobile", "name", "partyKind", "representativeName", "syntheticTest"]);
    assert.deepEqual(Object.keys(document.paths), ["/api/v1/contracts/allocations/{allocationId}/counterparty"]);
  } finally {
    await app.close();
  }
});

test("D-291 disclosure adapter: only an answer of the contract is read; 404 is 'not disclosed', everything else is no answer", async () => {
  const allocationId = randomUUID();
  const good = { allocation_id: allocationId, organizer_party_id: randomUUID(), participant_party_id: randomUUID(), established_at: ESTABLISHED };
  let answer: { status: number; body: unknown } = { status: 200, body: good };
  const seen: Array<string | undefined> = [];
  const urls: Array<string | undefined> = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/token") return void res.end(JSON.stringify({ access_token: "test-token", expires_in: 300 }));
    seen.push(req.headers.authorization);
    urls.push(req.url);
    res.statusCode = answer.status;
    res.end(typeof answer.body === "string" ? answer.body : JSON.stringify(answer.body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const secretFile = join(mkdtempSync(join(tmpdir(), "contract-test-")), "client-secret");
  writeFileSync(secretFile, "not-a-real-secret\n");
  const NAMES = ["COMPETITION_INTERNAL_URL", "SERVICE_TOKEN_URL", "SERVICE_CLIENT_ID", "SERVICE_CLIENT_SECRET_FILE"];
  const saved = NAMES.map((name) => [name, process.env[name]] as const);
  try {
    for (const name of NAMES) delete process.env[name];
    // Not configured: no answer, and no call.
    await assert.rejects(httpDisclosurePort.disclosure(allocationId));
    Object.assign(process.env, { COMPETITION_INTERNAL_URL: origin, SERVICE_TOKEN_URL: `${origin}/token`, SERVICE_CLIENT_ID: "svc-contract-service", SERVICE_CLIENT_SECRET_FILE: secretFile });
    const found = await httpDisclosurePort.disclosure(allocationId);
    assert.deepEqual(found, { allocationId, organizerPartyId: good.organizer_party_id, participantPartyId: good.participant_party_id, establishedAt: ESTABLISHED });
    assert.deepEqual(seen, ["Bearer test-token"]);
    answer = { status: 404, body: { code: "NOT_FOUND" } };
    assert.equal(await httpDisclosurePort.disclosure(allocationId), null);
    const noAnswers: Array<{ status: number; body: unknown }> = [
      { status: 500, body: good }, { status: 503, body: { code: "SERVICE_CALLER_UNCONFIGURED" } }, { status: 401, body: {} }, { status: 403, body: {} },
      { status: 200, body: { ...good, allocation_id: randomUUID() } }, { status: 200, body: { ...good, participant_party_id: "x" } },
      { status: 200, body: { ...good, established_at: "soon" } }, { status: 200, body: {} }, { status: 200, body: "not json" },
    ];
    for (const next of noAnswers) {
      answer = next;
      await assert.rejects(httpDisclosurePort.disclosure(allocationId), /cannot be read/, JSON.stringify(next));
    }

    // The fields of D-324: the five of the contract are taken, null is an answer, anything else is none.
    const asking = randomUUID();
    const person = { party_kind: "person", name: "Synthetic Person", company_name: null, representative_name: null, contact_mobile: "+4915100000000", synthetic_test: true };
    const company = { party_kind: "company", name: null, company_name: "Synthetic Co", representative_name: null, contact_mobile: null, synthetic_test: false };
    const wrap = (counterparty: unknown) => ({ status: 200, body: { allocation_id: allocationId, established_at: ESTABLISHED, side: "organizer", counterparty } });
    urls.length = 0;
    answer = wrap({ ...person, party_id: randomUUID(), national_id: "0000000000" });
    assert.deepEqual(await httpDisclosurePort.counterparty(allocationId, asking), PERSON);
    assert.deepEqual(urls, [`/internal/allocations/${allocationId}/counterparty?asking_party_id=${asking}`]);
    answer = wrap(company);
    assert.deepEqual(await httpDisclosurePort.counterparty(allocationId, asking), { ...COMPANY, representativeName: null });
    answer = wrap(null);
    assert.equal(await httpDisclosurePort.counterparty(allocationId, asking), null);
    const noFields: Array<{ status: number; body: unknown }> = [
      { status: 404, body: { code: "NOT_FOUND" } }, { status: 503, body: { code: "PARTY_DISCLOSURE_UNAVAILABLE" } }, { status: 500, body: wrap(person).body }, { status: 401, body: {} },
      { status: 200, body: { allocation_id: allocationId } }, { status: 200, body: { ...(wrap(person).body), allocation_id: randomUUID() } },
      wrap({ ...person, name: null }), wrap({ ...person, company_name: "Synthetic Co" }), wrap({ ...person, contact_mobile: "09120000000" }),
      wrap({ ...company, company_name: "" }), wrap({ ...company, representative_name: 7 }), wrap({ ...person, party_kind: "other" }), wrap("x"), wrap({}),
      // D-362: the test mark is never guessed.
      wrap({ ...person, synthetic_test: undefined }), wrap({ ...person, synthetic_test: "true" }), wrap({ ...company, synthetic_test: null }),
      { status: 200, body: "not json" },
    ];
    for (const next of noFields) {
      answer = next;
      await assert.rejects(httpDisclosurePort.counterparty(allocationId, asking), /cannot be read/, JSON.stringify(next));
    }
    // An id that is none is not sent.
    urls.length = 0;
    await assert.rejects(httpDisclosurePort.counterparty(allocationId, "x"), /cannot be read/);
    assert.deepEqual(urls, []);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});
