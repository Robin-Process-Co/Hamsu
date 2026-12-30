import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { query, withTransaction } from "../../src/infra/db";
import { AUDIT_RECORDED, recordAudit, type Envelope } from "../../src/record/audit-record";
import { AUDIT_QUEUE, failureText, startAuditRecordConsumer } from "../../src/record/consumer";
import { test } from "../harness";

/** The central audit record with a real PostgreSQL and a real broker. Every person and record is invented. */
type Payload = Record<string, unknown>;
const payload = (extra: Payload = {}): Payload => ({
  occurred_at: "2026-12-30T08:00:00.123456Z", actor_id: "00000000-0000-4000-8000-0000000000a1", role: "operator", action: "verification.case.decided",
  target_resource_id: "00000000-0000-4000-8000-000000000301", ip_address: null, status: "success", justification: "evidence_unreadable",
  correction_of_audit_id: null, config_version_id: null, correlation_event_id: null, snapshot: { service: "identity-service", state: "approved" }, ...extra,
});
const event = (p: Payload = payload(), id: string = randomUUID()): Envelope => ({ event_id: id, event_type: AUDIT_RECORDED, payload: p });
const rows = () => query<Record<string, unknown>>(`SELECT *, to_char("timestamp" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') AS at FROM audit_record`);
async function fresh(): Promise<void> {
  // The table refuses TRUNCATE. Only the test database is emptied, by its superuser.
  await withTransaction(async (db) => {
    await db.query("SET LOCAL session_replication_role = replica");
    await db.query("TRUNCATE audit_record");
  });
}

test("audit record: written once with what the event states; a repeat changes nothing and other facts are refused", async () => {
  await fresh();
  const first = event();
  assert.equal(await recordAudit(first), "recorded");
  // The same facts, with the fields left out that have no value and the snapshot in another order.
  const { ip_address: _ip, correction_of_audit_id: _c, ...short } = payload({ snapshot: { state: "approved", service: "identity-service" }, occurred_at: "2026-12-30T11:30:00.123456+03:30" });
  assert.equal(await recordAudit(event(short, first.event_id)), "already_recorded");
  const [row] = await rows();
  assert.deepEqual(
    [row.audit_id, row.at, row.actor_id, row.role, row.action, row.target_resource_id, row.ip_address, row.status, row.justification, row.frozen_snapshot, row.archived, row.archived_at],
    [first.event_id, "2026-12-30T08:00:00.123456", payload().actor_id, "operator", "verification.case.decided", payload().target_resource_id, null, "success", "evidence_unreadable",
      { service: "identity-service", state: "approved" }, false, null],
  );
  for (const other of [
    { occurred_at: "2026-12-30T08:00:00.123457Z" }, { actor_id: randomUUID() }, { role: null }, { action: "verification.case.returned" }, { target_resource_id: null },
    { ip_address: "192.0.2.10" }, { status: "denied" }, { justification: "another" }, { config_version_id: randomUUID() }, { correlation_event_id: randomUUID() }, { snapshot: { service: "identity-service", state: "rejected" } },
  ]) {
    await assert.rejects(recordAudit(event(payload(other), first.event_id)), /other facts/, JSON.stringify(other));
  }
  assert.equal((await rows()).length, 1);
});

test("audit record: what is outside the contract is refused by field, without its value", async () => {
  await fresh();
  for (const bad of [
    {}, payload({ occurred_at: "2026-12-30T08:00:00" }), payload({ occurred_at: "2026-13-45T08:00:00Z" }), payload({ occurred_at: 5 }), payload({ actor_id: " " }),
    payload({ action: "canary-value" }), payload({ action: "Canary.Value" }), payload({ status: null }), payload({ role: "" }), payload({ target_resource_id: 7 }),
    payload({ correction_of_audit_id: "canary-value" }), payload({ snapshot: null }), payload({ snapshot: ["canary-value"] }), payload({ "canary-value": "canary-value" }),
    // Nothing that could be a name, a number or a contact of a person is stored.
    payload({ actor_id: "canary@example.com" }), payload({ actor_id: "09120000001" }), payload({ role: "canary" }), payload({ status: "Canary value" }),
    payload({ target_resource_id: "1234567891" }), payload({ target_resource_id: "canary@example.com" }), payload({ ip_address: "canary" }),
    payload({ justification: "canary value" }), payload({ justification: "\u0645\u062a\u0646" }),
    ...[
      {}, { state: "approved" }, { service: "canary" }, { service: "identity-service", name: "canary" }, { service: "identity-service", state: "Canary value" },
      { service: "identity-service", state: { name: "canary" } }, { service: "identity-service", amount: 5 }, { service: "identity-service", amount: "0012345678" },
      { service: "identity-service", party_id: "1234567891" }, { service: "identity-service", toString: "canary" },
      { service: "identity-service", reason_recorded: true }, { service: "identity-service", reason_recorded: true, reason_table: "retention_hold", reason_row_id: randomUUID() },
    ].map((snapshot) => payload({ snapshot })),
  ]) {
    await assert.rejects(recordAudit(event(bad)), (err: Error) => /^audit\.recorded: /.test(err.message) && !/canary/i.test(err.message), JSON.stringify(bad));
  }
  await assert.rejects(recordAudit(event(payload(), "not-an-id")), /event_id is not an id/);
  assert.equal((await rows()).length, 0);
});

test("audit record: every fact of the contract is taken, a reason by its reference", async () => {
  await fresh();
  const snapshot = {
    service: "contract-service", permission: "legal_hold:manage", state: "held", previous_state: "open", party_id: randomUUID(), version_id: randomUUID(),
    amount: "1250000.50", rate: "0.0125", quantity: "-3", currency: "IRR", unit: "barrel", effective_at: "2026-12-30T08:00:00Z",
    reason_recorded: true, reason_table: "retention_hold", reason_row_id: randomUUID(),
  };
  assert.equal(await recordAudit(event(payload({ snapshot, justification: null, target_resource_id: "fee.policy", ip_address: "2001:db8::1" }))), "recorded");
  assert.deepEqual((await rows())[0].frozen_snapshot, snapshot);
});

test("audit consumer: a failure is logged in words that repeat no value", async () => {
  await fresh();
  const error = await query("SELECT 'canary-value'::uuid").then(() => null, (err: Error) => err);
  assert.match(String(error?.message), /canary-value/, "the database repeats it");
  assert.equal(failureText(error), "not recorded (22P02)");
  assert.equal(failureText(new Error("canary-value")), "not recorded (no code)");
  const refused = await recordAudit(event(payload({ status: null }))).then(() => null, (err: Error) => err);
  assert.equal(failureText(refused), "audit.recorded: status is not a code");
  assert.equal((await rows()).length, 0);
});

test("audit record: a correction is a new row that names an existing one", async () => {
  await fresh();
  const original = event();
  const correction = event(payload({ correction_of_audit_id: original.event_id, justification: "entered_twice" }));
  await assert.rejects(recordAudit(correction), /foreign key/, "nothing to correct yet");
  await recordAudit(original);
  assert.equal(await recordAudit(correction), "recorded");
  const self = randomUUID();
  await assert.rejects(recordAudit(event(payload({ correction_of_audit_id: self }), self)), /audit_record_corrects_another/);
  assert.equal((await rows()).length, 2);
});

test("audit record: append-only in the database itself", async () => {
  await fresh();
  await recordAudit(event());
  for (const statement of ["UPDATE audit_record SET status = 'x'", "UPDATE audit_record SET archived = TRUE", "DELETE FROM audit_record", "TRUNCATE audit_record"]) {
    await assert.rejects(query(statement), /append-only/, statement);
  }
  assert.equal((await rows())[0].status, "success");
});

test("audit consumer: closed unless its switch says exactly true; closed it opens no connection", async () => {
  const url = process.env.RABBITMQ_URL;
  try {
    delete process.env.RABBITMQ_URL;
    for (const value of ["", "false", "TRUE", "1"]) {
      process.env.AUDIT_RECORD_CONSUMER_ENABLED = value;
      await startAuditRecordConsumer()();
    }
  } finally {
    delete process.env.AUDIT_RECORD_CONSUMER_ENABLED;
    if (url !== undefined) process.env.RABBITMQ_URL = url;
  }
});

test("audit consumer: a delivered event becomes one row, a refused one is kept in the dead-letter queue", async () => {
  assert.ok(process.env.RABBITMQ_URL, "RABBITMQ_URL is required: this test needs a real broker");
  await fresh();
  const saved = { ...process.env };
  Object.assign(process.env, { AUDIT_RECORD_CONSUMER_ENABLED: "true", EVENT_MAX_DELIVERIES: "2", EVENT_REDELIVERY_DELAY_MS: "0" });
  const connection = await require("amqplib").connect(process.env.RABBITMQ_URL);
  const stop = startAuditRecordConsumer();
  try {
    const channel = await connection.createConfirmChannel();
    const until = async (what: string, done: () => Promise<boolean>) => {
      for (let i = 0; i < 100; i += 1) {
        if (await done()) return;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      throw new Error(`timed out: ${what}`);
    };
    // Asked over connections of their own: a queue that does not exist closes the channel that asks.
    await until("the queue has its consumer", async () => {
      const probe = await connection.createChannel();
      probe.on("error", () => undefined);
      return probe.checkQueue(AUDIT_QUEUE).then(async (q: { consumerCount: number }) => { await probe.close(); return q.consumerCount === 1; }, () => false);
    });
    await channel.purgeQueue(`${AUDIT_QUEUE}.dlq`);
    const send = (message: Envelope) => channel.publish("hamsu.domain", message.event_type, Buffer.from(JSON.stringify(message)), { persistent: true });
    const good = event();
    const bad = event(payload({ snapshot: null }));
    const last = event();
    for (const message of [good, good, bad, last]) send(message);
    await channel.waitForConfirms();
    await until("both records", async () => (await rows()).length === 2);
    assert.deepEqual((await rows()).map((r) => r.audit_id).sort(), [good.event_id, last.event_id].sort());
    await until("the refused event is kept", async () => (await channel.checkQueue(`${AUDIT_QUEUE}.dlq`)).messageCount === 1);
    const kept = await channel.get(`${AUDIT_QUEUE}.dlq`, { noAck: true });
    assert.equal(JSON.parse(kept.content.toString()).event_id, bad.event_id);
  } finally {
    await stop();
    await connection.close();
    for (const name of ["AUDIT_RECORD_CONSUMER_ENABLED", "EVENT_MAX_DELIVERIES", "EVENT_REDELIVERY_DELAY_MS"]) {
      if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name];
    }
  }
});
