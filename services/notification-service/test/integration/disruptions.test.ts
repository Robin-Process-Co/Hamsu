/** SIMULATED: synthetic records and a fake publisher. */
import { strict as assert } from "assert";
import { randomUUID } from "crypto";
import { test } from "../harness";
import { query } from "../../src/infra/db";
import { createPublisher, publishPending, warnOverdueEvents, type Envelope } from "../../src/infra/outbox";
import { decideDisruption, DISRUPTION_VALIDATED, listDisruptions, reportDisruption } from "../../src/disruptions/disruptions";

const code = (expected: string) => (err: { code?: string }) => err.code === expected;
const report = (over: Record<string, unknown> = {}) => ({
  scope: "sms", startedAt: "2026-03-02T10:00:00Z", endedAt: "2026-03-02T11:00:00+00:00", evidence: "synthetic", reason: "synthetic cause", clientKey: randomUUID(), ...over,
});

test("disruptions: a delegated operator needs another one, the Super Admin may confirm alone, a decision is final", async () => {
  await query("TRUNCATE confirmation_disruption, outbox_message");
  const one = { operatorId: randomUUID() };
  for (const bad of [{ scope: "other" }, { startedAt: "2026-03-02T10:00:00" }, { endedAt: "2026-03-02T09:00:00Z" },
    { endedAt: new Date(Date.now() + 60_000).toISOString() }, { evidence: " " }, { reason: "" }]) {
    await assert.rejects(reportDisruption(one, report(bad)), code("VALIDATION_FAILED"));
  }
  const input = report();
  const { disruptionId } = await reportDisruption(one, input);
  assert.equal((await reportDisruption(one, input)).disruptionId, disruptionId);
  await assert.rejects(reportDisruption(one, { ...input, reason: "another cause" }), code("CLIENT_KEY_REUSED"));
  await assert.rejects(decideDisruption(one, disruptionId, "validated", { reason: "r" }), code("SECOND_OPERATOR_REQUIRED"));
  await decideDisruption({ operatorId: randomUUID() }, disruptionId, "validated", { reason: "r" });
  await assert.rejects(decideDisruption({ operatorId: randomUUID() }, disruptionId, "rejected", { reason: "r" }), code("DISRUPTION_ALREADY_DECIDED"));
  await assert.rejects(query("UPDATE confirmation_disruption SET scope = 'platform' WHERE disruption_id = $1", [disruptionId]));

  const admin = { operatorId: randomUUID(), superAdmin: true };
  const own = await reportDisruption(admin, report({ scope: "platform" }));
  await decideDisruption(admin, own.disruptionId, "validated", { reason: "r" });
  const refused = await reportDisruption(one, report());
  await decideDisruption(one, refused.disruptionId, "rejected", { reason: "r" });
  assert.equal((await listDisruptions("reported")).length, 0);

  await assert.rejects(publishPending(async () => { throw new Error("no broker"); }));
  const sent: Envelope[] = [];
  assert.equal(await publishPending(async (e) => { sent.push(e); }), 2);
  assert.equal(await publishPending(async (e) => { sent.push(e); }), 0);
  assert.deepEqual(sent.map((e) => [e.event_type, e.schema_version]), [[DISRUPTION_VALIDATED, 1], [DISRUPTION_VALIDATED, 1]]);
  assert.deepEqual(Object.keys(sent[0].payload).sort(), ["disruption_id", "ended_at", "scope", "started_at", "validated_at"]);
  assert.equal(sent[0].payload.started_at, "2026-03-02T10:00:00.000Z");
});

test("disruptions: an event no queue is bound for stays pending and is sent once one is", async () => {
  await query("TRUNCATE confirmation_disruption, outbox_message");
  const admin = { operatorId: randomUUID(), superAdmin: true };
  const { disruptionId } = await reportDisruption(admin, report());
  await decideDisruption(admin, disruptionId, "validated", { reason: "r" });
  await query("UPDATE outbox_message SET created_at = clock_timestamp() - interval '10 minutes'");
  const url = process.env.RABBITMQ_URL!;
  const publisher = await createPublisher(url);
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const connection = await require("amqplib").connect(url);
  try {
    await assert.rejects(publishPending(publisher.publish));
    assert.equal(await warnOverdueEvents(), 1);
    const channel = await connection.createChannel();
    const { queue } = await channel.assertQueue("", { exclusive: true });
    await channel.bindQueue(queue, "hamsu.domain", DISRUPTION_VALIDATED);
    assert.equal(await publishPending(publisher.publish), 1);
    assert.equal(await warnOverdueEvents(), 0);
  } finally {
    await publisher.close();
    await connection.close();
  }
});

test("disruptions: the same client key sent at the same time records one report", async () => {
  await query("TRUNCATE confirmation_disruption, outbox_message");
  const one = { operatorId: randomUUID() };
  const input = report();
  const ids = await Promise.all([reportDisruption(one, input), reportDisruption(one, input), reportDisruption(one, input)]);
  assert.equal(new Set(ids.map((r) => r.disruptionId)).size, 1);
  assert.equal((await listDisruptions("reported")).length, 1);
});
