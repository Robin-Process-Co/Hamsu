import "reflect-metadata";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "crypto";
import type { AddressInfo } from "net";
import { Module, ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { resetAdminSigningKeys } from "@hamsu/shared";
import { INBOX, REPLAY_RULES } from "../../src/competition/dead-letter-replay";
import { onOpportunityActivated } from "../../src/competition/events";
import { InternalDeadLettersController } from "../../src/http/dead-letters-internal.controller";
import { query } from "../../src/infra/db";
import type { Envelope } from "../../src/infra/outbox";
import { test } from "../harness";
import { count, DEFAULT_CONFIG, publish, publishedEvent, resetDb, setConfig } from "./helpers";

const { adminRealm } = require("../../../../packages/shared/test/admin-tokens.cjs");
const realm = adminRealm({ audience: "hamsu-market-command", clientId: "market-command" });
const DLQ = `${INBOX}.dlq`;
const HELD = `${INBOX}.payment-held`;
const REASON = "Synthetic reason for a replay";
const HOUR = 3_600_000;

@Module({ controllers: [InternalDeadLettersController] })
class OnlyDeadLetters {}

const envelope = (eventType: string, opportunityId: string, payload: Record<string, unknown> = {}, timestamp = new Date().toISOString()): Envelope => ({
  event_id: randomUUID(), event_type: eventType, timestamp, aggregate_id: opportunityId, actor_id: "system",
  anonymous_alias: null, correlation_id: null, schema_version: 1, payload: { opportunity_id: opportunityId, ...payload },
});
const hashOf = (body: Envelope | string) => createHash("sha256").update(typeof body === "string" ? body : JSON.stringify(body)).digest("hex");
const soon = () => ({ start_time: new Date(Date.now() - HOUR).toISOString(), end_time: new Date(Date.now() + HOUR).toISOString() });
const phaseOf = async (opportunityId: string) =>
  (await query<{ phase: string; activated: boolean }>("SELECT phase, activated_at IS NOT NULL AS activated FROM competition_opportunity WHERE opportunity_id = $1", [opportunityId]))
    .map((r) => [r.phase, r.activated])[0] ?? null;

/** The broker of the tests with the dead-letter queue of this service, empty at the start and gone at the end. */
async function withQueue(run: (queue: { put: (...bodies: Array<Envelope | string>) => Promise<void>; size: (name?: string) => Promise<number>; settle: (size: number) => Promise<void> }) => Promise<void>): Promise<void> {
  // A check that cannot run is a failure, not a pass.
  assert.ok(process.env.RABBITMQ_URL, "RABBITMQ_URL is required: this test needs a real broker");
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const connection = await require("amqplib").connect(process.env.RABBITMQ_URL);
  connection.on("error", () => undefined);
  const channel = await connection.createConfirmChannel();
  channel.on("error", () => undefined);
  for (const name of [DLQ, HELD]) {
    await channel.deleteQueue(name);
    await channel.assertQueue(name, { durable: true });
  }
  const size = async (name = DLQ) => (await channel.checkQueue(name)).messageCount as number;
  const settle = async (wanted: number) => {
    for (let i = 0; i < 100 && (await size()) !== wanted; i++) await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(await size(), wanted);
  };
  try {
    // A held payment event stands in its own queue. This command never reads it.
    channel.sendToQueue(HELD, Buffer.from(JSON.stringify(envelope("payment.confirmed", randomUUID()))), { persistent: true });
    await channel.waitForConfirms();
    await run({
      size, settle,
      put: async (...bodies) => {
        const before = await size();
        for (const body of bodies) channel.sendToQueue(DLQ, Buffer.from(typeof body === "string" ? body : JSON.stringify(body)), { persistent: true });
        await channel.waitForConfirms();
        await settle(before + bodies.length);
      },
    });
    for (let i = 0; i < 40 && (await size(HELD)) !== 1; i++) await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(await size(HELD), 1, "the held payment event is where it was");
  } finally {
    for (const name of [DLQ, HELD]) await channel.deleteQueue(name).catch(() => undefined);
    await connection.close().catch(() => undefined);
  }
}

async function withSettings(values: Record<string, string>, run: () => Promise<void>): Promise<void> {
  const saved = Object.fromEntries(Object.keys(values).map((name) => [name, process.env[name]]));
  Object.assign(process.env, values);
  try {
    await run();
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

const ON = { HAMSU_APP_ENV: "stage", DEAD_LETTER_REPLAY_ENABLED: "true", EVENT_DEDUP_TTL_SECONDS: "600" };

test("dead letters of competition-service, over HTTP with a real broker: the Super Admin only; the four listed events are replayed one at a time under their rules; every other event is refused and stays; the held payment events are not touched", async () => {
  assert.deepEqual(Object.keys(REPLAY_RULES).sort(), ["opportunity.activated", "opportunity.cancelled", "opportunity.participant_compliance_changed", "opportunity.published"]);
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const access = { ...realm.environment, MARKET_COMMAND_CLIENT_ID: "market-command", MARKET_COMMAND_AUDIENCE: "hamsu-market-command" };
  await withSettings(access, async () => {
    // The process keeps the key set it read first. This realm is of this file alone, so its keys go before and after.
    resetAdminSigningKeys();
    const app = await NestFactory.create(OnlyDeadLetters, { logger: false });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }));
    await app.listen(0, "127.0.0.1");
    const url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/internal/marketplace/dead-letters`;
    const SUPER = { realm_access: { roles: ["super_admin"] } };
    const send = async (path: string, body?: unknown, permission = "super_admin", claims: Record<string, unknown> = SUPER) => {
      const res = await fetch(url + path, {
        method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body),
        headers: { ...realm.headers(permission, claims), ...(body === undefined ? {} : { "content-type": "application/json" }) },
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return { status: res.status, body: (await res.json()) as any };
    };
    const codeOf = (answer: { status: number; body: { code?: string } }) => [answer.status, answer.body.code];
    const ask = (event: Envelope) => send("/commands", { eventId: event.event_id, sha256: hashOf(event), reason: REASON });
    /** Both steps for one event: what the confirmation answered. */
    const replay = async (event: Envelope) => {
      const asked = await ask(event);
      assert.equal(asked.status, 200, JSON.stringify(asked.body));
      const done = await send(`/commands/${asked.body.commandId}/confirm`, {});
      return [done.status, done.body.state, done.body.removed];
    };
    try {
      await withQueue(async (queue) => {
        // Known competitions: open and not yet activated, and a cancelled one.
        const open = await publish(soon(), false);
        const cancelled = await publish(soon(), false);
        await query("UPDATE competition_opportunity SET phase = 'cancelled', closed_at = clock_timestamp() WHERE opportunity_id = $1", [cancelled.opportunityId]);
        const [unknown, overtaken, late] = [randomUUID(), randomUUID(), randomUUID()];
        const party = randomUUID();
        const activatedAt = new Date(Date.now() - 60_000).toISOString();

        const cancellation = envelope("opportunity.cancelled", overtaken, { cancelled_at: new Date().toISOString() });
        const publication = publishedEvent(overtaken, randomUUID(), soon()) as Envelope;
        const activation = envelope("opportunity.activated", open.opportunityId, { rule_version: "competition-v1", activated_at: activatedAt });
        const answer = envelope("opportunity.participant_compliance_changed", open.opportunityId, { party_id: party, complete: true, note: "content-not-shown" });
        const refusedOnes: Array<[Envelope | string, string]> = [
          [envelope("payment.confirmed", open.opportunityId, { note: "content-not-shown" }), "DEAD_LETTER_FINANCIAL"],
          [envelope("payment.confirmation_withdrawn", open.opportunityId), "DEAD_LETTER_FINANCIAL"],
          [envelope("allocation.established", open.opportunityId), "DEAD_LETTER_FINANCIAL"],
          [envelope("fee.debt_posted", open.opportunityId), "DEAD_LETTER_FINANCIAL"],
          [envelope("config.published", open.opportunityId), "DEAD_LETTER_NOT_ALLOWED"],
          [envelope("something.unknown", open.opportunityId), "DEAD_LETTER_NOT_ALLOWED"],
          [publishedEvent(late, randomUUID(), { start_time: new Date(Date.now() - 2 * HOUR).toISOString(), end_time: new Date(Date.now() - HOUR).toISOString() }) as Envelope, "DEAD_LETTER_TOO_LATE"],
          [publishedEvent(late, randomUUID(), { ...soon(), end_time: "no time" }) as Envelope, "DEAD_LETTER_UNREADABLE"],
          [envelope("opportunity.activated", unknown, { rule_version: "competition-v1", activated_at: activatedAt }), "DEAD_LETTER_ORDER"],
          [envelope("opportunity.activated", cancelled.opportunityId, { rule_version: "competition-v1", activated_at: activatedAt }), "DEAD_LETTER_TOO_LATE"],
          [envelope("opportunity.participant_compliance_changed", open.opportunityId, { complete: true }), "DEAD_LETTER_UNREADABLE"],
          [{ ...envelope("opportunity.cancelled", open.opportunityId), aggregate_id: unknown }, "DEAD_LETTER_UNREADABLE"],
          ["not an event", "DEAD_LETTER_UNREADABLE"],
        ];
        // The publication stands before its cancellation, as it can after both were dead-lettered.
        await queue.put(publication, cancellation, activation, answer, ...refusedOnes.map(([body]) => body));
        const total = 4 + refusedOnes.length;

        // ---- closed: nothing is read or recorded, whatever is asked ----
        for (const closed of [{ DEAD_LETTER_REPLAY_ENABLED: "false" }, { HAMSU_APP_ENV: "production" }, { HAMSU_APP_ENV: "development" }, { EVENT_DEDUP_TTL_SECONDS: "" }]) {
          await withSettings({ ...ON, ...closed }, async () => {
            for (const refused of [await send(""), await ask(cancellation), await send(`/commands/${randomUUID()}/confirm`, {})]) {
              assert.deepEqual(codeOf(refused), [409, "DEAD_LETTER_REPLAY_CLOSED"], JSON.stringify(closed));
            }
            assert.deepEqual((await send("/commands")).body, { open: false, commands: [] });
          });
        }

        await withSettings(ON, async () => {
          // ---- who: the role in the operator's own token and what the Admin backend states, both ----
          for (const [permission, claims] of [["super_admin", {}], ["competition:view", SUPER], ["", SUPER]] as const) {
            for (const refused of [await send("", undefined, permission, claims), await send("/commands", undefined, permission, claims),
              await send("/commands", { eventId: cancellation.event_id, sha256: hashOf(cancellation), reason: REASON }, permission, claims),
              await send(`/commands/${randomUUID()}/confirm`, {}, permission, claims)]) {
              assert.deepEqual(codeOf(refused), [403, "SUPER_ADMIN_ONLY"]);
            }
          }

          // ---- the list: each message with its refusal, never its content ----
          const listed = await send("");
          assert.equal(listed.status, 200, JSON.stringify(listed.body));
          assert.equal(JSON.stringify(listed.body).includes("content-not-shown"), false);
          assert.deepEqual(listed.body.letters.map((l: { sha256: string; refusal: string | null }) => [l.sha256, l.refusal]), [
            [hashOf(publication), "DEAD_LETTER_ORDER"], [hashOf(cancellation), null], [hashOf(activation), null], [hashOf(answer), null],
            ...refusedOnes.map(([body, refusal]) => [hashOf(body), refusal]),
          ]);

          // ---- every refusal, asked for by name: nothing is recorded, nothing leaves ----
          for (const [body, refusal] of refusedOnes.slice(0, -1)) assert.deepEqual(codeOf(await ask(body as Envelope)), [409, refusal]);
          assert.deepEqual(codeOf(await ask(publication)), [409, "DEAD_LETTER_ORDER"]);
          assert.deepEqual([await count("dead_letter_command"), await queue.size()], [0, total]);

          // ---- the cancellation of a competition that is not known is kept; its publication then creates it cancelled ----
          assert.deepEqual(await replay(cancellation), [200, "applied", true]);
          assert.equal(await count("opportunity_cancellation_ahead WHERE opportunity_id = $1 AND applied_at IS NULL", [overtaken]), 1);
          await queue.settle(total - 1);
          assert.deepEqual(await replay(publication), [200, "applied", true]);
          assert.deepEqual(await phaseOf(overtaken), ["cancelled", false]);
          assert.equal(await count("scheduled_job WHERE aggregate_id = $1", [overtaken]), 0);

          // ---- the activation of a known, open competition ----
          assert.deepEqual(await phaseOf(open.opportunityId), ["open", false]);
          assert.deepEqual(await replay(activation), [200, "applied", true]);
          assert.deepEqual(await phaseOf(open.opportunityId), ["open", true]);
          // One that says what is true already is accepted and changes nothing.
          await queue.settle(total - 3);
          const second = envelope("opportunity.activated", open.opportunityId, { rule_version: "competition-v1", activated_at: activatedAt });
          await queue.put(second);
          assert.deepEqual(await replay(second), [200, "no_effect", true]);

          // ---- the compliance answer, and an older one that comes after it ----
          assert.deepEqual(await replay(answer), [200, "applied", true]);
          const stored = () => query<{ complete: boolean }>("SELECT complete FROM participant_compliance WHERE opportunity_id = $1 AND party_id = $2", [open.opportunityId, party]);
          assert.deepEqual(await stored(), [{ complete: true }]);
          await queue.settle(total - 4);
          const older = envelope("opportunity.participant_compliance_changed", open.opportunityId, { party_id: party, complete: false }, new Date(Date.now() - HOUR).toISOString());
          await queue.put(older);
          assert.deepEqual(await replay(older), [200, "no_effect", true]);
          assert.deepEqual(await stored(), [{ complete: true }]);

          // ---- an event that was applied before: nothing is applied again, its message goes ----
          await queue.settle(total - 4);
          await queue.put(answer);
          assert.deepEqual(await replay(answer), [200, "already_applied", true]);

          // ---- what was refused is all still there, and the record holds no content ----
          await queue.settle(refusedOnes.length);
          const left = await send("");
          assert.deepEqual(left.body.letters.map((l: { sha256: string; refusal: string | null }) => [l.sha256, l.refusal]), refusedOnes.map(([body, refusal]) => [hashOf(body), refusal]));
          const { body: record } = await send("/commands");
          assert.deepEqual([record.open, record.commands.map((c: { state: string }) => c.state)], [true, ["already_applied", "no_effect", "applied", "no_effect", "applied", "applied", "applied"]]);
          for (const table of ["dead_letter_command", "dead_letter_command_step"]) {
            for (const change of [`UPDATE ${table} SET command_id = command_id`, `DELETE FROM ${table}`]) await assert.rejects(query(change), /./);
          }
          assert.equal(await count("dead_letter_command c WHERE to_jsonb(c)::text LIKE '%content-not-shown%'"), 0);

          // ---- an activation whose cancellation stands in the same queue: the cancellation first, then it is too late ----
          const stopped = await publish(soon(), false);
          const itsActivation = envelope("opportunity.activated", stopped.opportunityId, { rule_version: "competition-v1", activated_at: activatedAt });
          const itsCancellation = envelope("opportunity.cancelled", stopped.opportunityId, { cancelled_at: new Date().toISOString() });
          await queue.put(itsActivation, itsCancellation);
          assert.deepEqual(codeOf(await ask(itsActivation)), [409, "DEAD_LETTER_ORDER"]);
          assert.deepEqual(await phaseOf(stopped.opportunityId), ["open", false]);
          assert.deepEqual(await replay(itsCancellation), [200, "applied", true]);
          assert.deepEqual(codeOf(await ask(itsActivation)), [409, "DEAD_LETTER_TOO_LATE"]);
          assert.deepEqual(await phaseOf(stopped.opportunityId), ["cancelled", false]);

          // ---- the queue changes between the request and its confirmation: the rule is asked again, and nothing is applied ----
          const raced = await publish(soon(), false);
          const newcomer = randomUUID();
          const lateActivation = envelope("opportunity.activated", raced.opportunityId, { rule_version: "competition-v1", activated_at: activatedAt });
          const latePublication = publishedEvent(newcomer, randomUUID(), soon()) as Envelope;
          await queue.put(lateActivation, latePublication);
          const requests = [await ask(lateActivation), await ask(latePublication)];
          assert.deepEqual(requests.map((r) => [r.status, r.body.state]), [[200, "requested"], [200, "requested"]]);
          const before = await queue.size();
          await queue.put(envelope("opportunity.cancelled", raced.opportunityId), envelope("opportunity.cancelled", newcomer));
          for (const request of requests) assert.deepEqual(codeOf(await send(`/commands/${request.body.commandId}/confirm`, {})), [409, "DEAD_LETTER_ORDER"]);
          assert.deepEqual([await phaseOf(raced.opportunityId), await phaseOf(newcomer), await queue.size()], [["open", false], null, before + 2]);
          assert.equal(await count("dead_letter_command_step WHERE command_id = ANY($1::uuid[]) AND step IN ('applied', 'no_effect', 'already_applied', 'removed')", [requests.map((r) => r.body.commandId)]), 0);

          // ---- a late commit: the handler committed and the process ended before any end was recorded ----
          // The command shows as unknown and cannot be used again; the message is still there; a new request
          // applies the same event to what it already did, changes nothing, and takes the message out.
          const cut = await publish(soon(), false);
          const cutActivation = envelope("opportunity.activated", cut.opportunityId, { rule_version: "competition-v1", activated_at: activatedAt });
          await queue.put(cutActivation);
          const begun = await ask(cutActivation);
          assert.equal(begun.status, 200, JSON.stringify(begun.body));
          await onOpportunityActivated(cutActivation);
          await query("INSERT INTO dead_letter_command_step (command_id, step, recorded_by, recorded_at) VALUES ($1, 'started', $2, clock_timestamp())", [begun.body.commandId, begun.body.requestedBy]);
          const held = await queue.size();
          assert.deepEqual(codeOf(await send(`/commands/${begun.body.commandId}/confirm`, {})), [409, "DEAD_LETTER_COMMAND_USED"]);
          const shown = (await send("/commands")).body.commands.find((c: { commandId: string }) => c.commandId === begun.body.commandId);
          assert.deepEqual([shown.state, shown.removed, await queue.size(), await phaseOf(cut.opportunityId)], ["unknown", false, held, ["open", true]]);
          assert.deepEqual(await replay(cutActivation), [200, "no_effect", true]);
          assert.deepEqual(await phaseOf(cut.opportunityId), ["open", true]);
          await queue.settle(held - 1);
          // No payment was applied by any of this.
          assert.equal(await count("invoice_settlement"), 0);
        });
      });
    } finally {
      await app.close();
      resetAdminSigningKeys();
    }
  });
});
