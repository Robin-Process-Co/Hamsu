import "reflect-metadata";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "crypto";
import type { AddressInfo } from "net";
import { Module, ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { deadLetterReplay, resetAdminSigningKeys, type ReplayRule } from "@hamsu/shared";
import { InternalDeadLettersController } from "../../src/http/dead-letters-internal.controller";
import { brokerAccess } from "../../src/infra/amqp";
import { getPool, query } from "../../src/infra/db";
import type { Envelope } from "../../src/infra/outbox";
import { INBOX, listDeadLetters } from "../../src/opportunity/dead-letter-replay";
import { runActivation } from "../../src/opportunity/lifecycle";
import { approveOpportunity } from "../../src/opportunity/review";
import { ACTIVATE_JOB } from "../../src/opportunity/store";
import { test } from "../harness";
import { actor, count, DEFAULT_CONFIG, envelope, forceEndNow, lease, pendingOpportunity, resetDb, setConfig, shiftSchedule, state } from "./helpers";

const { adminRealm } = require("../../../../packages/shared/test/admin-tokens.cjs");
const realm = adminRealm({ audience: "hamsu-market-command", clientId: "market-command" });
const DLQ = `${INBOX}.dlq`;
const REASON = "Synthetic reason for a replay";

@Module({ controllers: [InternalDeadLettersController] })
class OnlyDeadLetters {}

/** An opportunity whose end has come; competition-service then says how it went. */
async function ended(): Promise<string> {
  const id = await pendingOpportunity(actor());
  await approveOpportunity(id, "approver-1", null);
  await shiftSchedule(id, -1000, 3_600_000);
  await runActivation(await lease(ACTIVATE_JOB, id), "w1");
  await forceEndNow(id);
  return id;
}

/** The broker of the tests with the dead-letter queue of this service, empty at the start and gone at the end. */
async function withQueue(run: (queue: {
  put: (...bodies: Array<Envelope | string>) => Promise<string[]>; size: () => Promise<number>; bodies: () => Promise<string[]>;
}) => Promise<void>): Promise<void> {
  // A check that cannot run is a failure, not a pass.
  assert.ok(process.env.RABBITMQ_URL, "RABBITMQ_URL is required: this test needs a real broker");
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const connection = await require("amqplib").connect(process.env.RABBITMQ_URL);
  connection.on("error", () => undefined);
  const channel = await connection.createConfirmChannel();
  channel.on("error", () => undefined);
  await channel.deleteQueue(DLQ);
  await channel.assertQueue(DLQ, { durable: true });
  const size = async () => (await channel.checkQueue(DLQ)).messageCount as number;
  try {
    await run({
      size,
      put: async (...bodies) => {
        const before = await size();
        const texts = bodies.map((body) => (typeof body === "string" ? body : JSON.stringify(body)));
        for (const text of texts) channel.sendToQueue(DLQ, Buffer.from(text), { persistent: true });
        await channel.waitForConfirms();
        for (let i = 0; i < 100 && (await size()) < before + texts.length; i++) await new Promise((resolve) => setTimeout(resolve, 50));
        return texts.map((text) => createHash("sha256").update(text).digest("hex"));
      },
      bodies: async () => {
        const found: string[] = [];
        const reader = await connection.createChannel();
        for (let message = await reader.get(DLQ, { noAck: false }); message; message = await reader.get(DLQ, { noAck: false })) found.push(message.content.toString());
        reader.nackAll(true);
        await reader.checkQueue(DLQ);
        await reader.close();
        return found;
      },
    });
  } finally {
    await channel.deleteQueue(DLQ).catch(() => undefined);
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

test("dead letters, over HTTP with a real broker: the Super Admin only; a request with a reason and its confirmation apply one event once and remove only its message; everything else is refused and stays", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const [first, second] = [await ended(), await ended()];
  Object.assign(process.env, realm.environment, { MARKET_COMMAND_CLIENT_ID: "market-command", MARKET_COMMAND_AUDIENCE: "hamsu-market-command" });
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
  try {
    await withQueue(async (queue) => {
      const good = envelope("competition.closed_no_winner", { opportunity_id: first, reason: "content-not-shown" });
      const early = envelope("competition.allocation_started", { opportunity_id: second });
      const others: Array<[Envelope | string, string]> = [
        [envelope("payment.confirmed", { opportunity_id: first, note: "content-not-shown" }), "DEAD_LETTER_FINANCIAL"],
        [envelope("allocation.established", { opportunity_id: first }), "DEAD_LETTER_FINANCIAL"],
        [envelope("competition.remainder_requested", { opportunity_id: first, remaining_quantity: "1" }), "DEAD_LETTER_NOT_ALLOWED"],
        [envelope("something.unknown", { opportunity_id: first }), "DEAD_LETTER_NOT_ALLOWED"],
        [{ ...envelope("competition.closed_allocated", { opportunity_id: second }), aggregate_id: first }, "DEAD_LETTER_UNREADABLE"],
      ];
      const hashes = await queue.put(others[0][0], good, good, early, ...others.slice(1).map(([body]) => body), "not an event");
      const bodies = await queue.bodies();
      const input = { eventId: good.event_id, sha256: hashes[1], reason: REASON };

      // ---- closed: nothing is read or recorded, whatever is asked ----
      for (const closed of [{ DEAD_LETTER_REPLAY_ENABLED: "false" }, { HAMSU_APP_ENV: "production" }, { EVENT_DEDUP_TTL_SECONDS: "" }]) {
        await withSettings({ ...ON, ...closed }, async () => {
          for (const answer of [await send(""), await send("/commands", input), await send(`/commands/${randomUUID()}/confirm`, {})]) {
            assert.deepEqual(codeOf(answer), [409, "DEAD_LETTER_REPLAY_CLOSED"], JSON.stringify(closed));
          }
          assert.deepEqual((await send("/commands")).body, { open: false, commands: [] });
        });
      }

      await withSettings(ON, async () => {
        // ---- who ----
        for (const [permission, claims] of [["super_admin", {}], ["opportunity:review", SUPER], ["", SUPER]] as const) {
          for (const answer of [await send("", undefined, permission, claims), await send("/commands", undefined, permission, claims),
            await send("/commands", input, permission, claims), await send(`/commands/${randomUUID()}/confirm`, {}, permission, claims)]) {
            assert.deepEqual(codeOf(answer), [403, "SUPER_ADMIN_ONLY"]);
          }
        }

        // ---- the list: in order, an equal copy once, each with its reason, never the content ----
        const listed = await send("");
        assert.equal(listed.status, 200);
        assert.equal(JSON.stringify(listed.body).includes("content-not-shown"), false);
        assert.deepEqual(listed.body.letters.map((l: { sha256: string; copies: number; refusal: string | null }) => [l.sha256, l.copies, l.refusal]), [
          [hashes[0], 1, others[0][1]], [hashes[1], 2, null], [hashes[3], 1, null],
          ...others.slice(1).map(([, refusal], i) => [hashes[i + 4], 1, refusal]), [hashes[8], 1, "DEAD_LETTER_UNREADABLE"],
        ]);

        // ---- the request ----
        for (const wrong of [{ reason: "short" }, { reason: undefined }, { eventId: "x" }, { sha256: "x" }, { extra: 1 }]) assert.equal((await send("/commands", { ...input, ...wrong })).status, 400, JSON.stringify(wrong));
        assert.deepEqual(codeOf(await send("/commands", { ...input, reason: `a${" ".repeat(12)}` })), [400, "REASON_REQUIRED"]);
        for (const gone of [{ eventId: randomUUID() }, { sha256: "0".repeat(64) }]) assert.deepEqual(codeOf(await send("/commands", { ...input, ...gone })), [409, "DEAD_LETTER_CHANGED"]);
        for (const [i, [body, refusal]] of others.entries()) {
          assert.deepEqual(codeOf(await send("/commands", { eventId: (body as Envelope).event_id, sha256: hashes[i === 0 ? 0 : i + 3], reason: REASON })), [409, refusal]);
        }
        assert.equal(await count("dead_letter_command"), 0);
        const asked = await send("/commands", input);
        assert.deepEqual([asked.status, asked.body.state, asked.body.eventType, asked.body.aggregateId, asked.body.requestedBy], [200, "requested", good.event_type, first, "operator-7"]);
        assert.deepEqual([await state(first), await queue.size()], ["Active", 9], "a request applies nothing");

        // ---- the confirmation ----
        const confirm = (id: string, claims: Record<string, unknown> = SUPER) => send(`/commands/${id}/confirm`, {}, "super_admin", claims);
        assert.deepEqual(codeOf(await confirm(randomUUID())), [404, "DEAD_LETTER_COMMAND_NOT_FOUND"]);
        assert.deepEqual(codeOf(await confirm(asked.body.commandId, { ...SUPER, sub: "operator-8" })), [409, "DEAD_LETTER_COMMAND_OF_ANOTHER"]);
        const both = await Promise.all([confirm(asked.body.commandId), confirm(asked.body.commandId)]);
        const done = both.find((answer) => answer.status === 200)!;
        const lost = both.find((answer) => answer !== done)!;
        assert.deepEqual([done.body.state, done.body.removed], ["applied", true]);
        assert.ok(lost.status === 409 && ["DEAD_LETTERS_BUSY", "DEAD_LETTER_COMMAND_USED", "DEAD_LETTER_CHANGED"].includes(lost.body.code), JSON.stringify(lost.body));
        assert.deepEqual(codeOf(await confirm(asked.body.commandId)), [409, "DEAD_LETTER_COMMAND_USED"]);
        assert.equal(await state(first), "Closed, no winner");
        for (let i = 0; i < 100 && (await queue.size()) < 7; i++) await new Promise((resolve) => setTimeout(resolve, 50));
        assert.deepEqual(await queue.bodies(), bodies.filter((body) => body !== JSON.stringify(good)), "only its two copies are gone, and the order is the same");

        // ---- an event that says what is true already: accepted, and recorded as without effect ----
        const repeat = envelope("competition.closed_no_winner", { opportunity_id: first, reason: "another" });
        const [repeatHash] = await queue.put(repeat);
        const asRepeat = await send("/commands", { eventId: repeat.event_id, sha256: repeatHash, reason: REASON });
        const without = await confirm(asRepeat.body.commandId);
        assert.deepEqual([without.status, without.body.state, without.body.removed, await state(first)], [200, "no_effect", true, "Closed, no winner"]);

        // ---- an event that was applied before: nothing is applied again, its message goes ----
        for (let i = 0; i < 100 && (await queue.size()) < 7; i++) await new Promise((resolve) => setTimeout(resolve, 50));
        await queue.put(good);
        const again = await send("/commands", input);
        const repeated = await confirm(again.body.commandId);
        assert.deepEqual([repeated.status, repeated.body.state, repeated.body.removed], [200, "already_applied", true]);

        // ---- too late ----
        await query(
          `INSERT INTO dead_letter_command (command_id, queue, event_id, event_type, aggregate_id, event_time, message_sha256, reason, requested_by, requested_at)
           VALUES (gen_random_uuid(), $1, $2, $3, $4, clock_timestamp(), $5, $6, 'operator-7', clock_timestamp() - interval '16 minutes')`,
          [DLQ, early.event_id, early.event_type, second, hashes[3], REASON]);
        const [{ command_id: old }] = await query<{ command_id: string }>("SELECT command_id FROM dead_letter_command ORDER BY requested_at LIMIT 1");
        assert.deepEqual(codeOf(await confirm(old)), [409, "DEAD_LETTER_COMMAND_EXPIRED"]);
        assert.equal(await state(second), "Active");

        // ---- a handler that waits longer than the limit and commits later: a second command changes nothing twice ----
        const holder = await getPool().connect();
        try {
          await holder.query("BEGIN");
          await holder.query("SELECT 1 FROM opportunity WHERE opportunity_id = $1 FOR UPDATE", [second]);
          const waits = await send("/commands", { eventId: early.event_id, sha256: hashes[3], reason: REASON });
          assert.deepEqual(codeOf(await confirm(waits.body.commandId)), [503, "DEAD_LETTER_OUTCOME_UNKNOWN"]);
          assert.equal(await state(second), "Active");
          const next = await send("/commands", { eventId: early.event_id, sha256: hashes[3], reason: REASON });
          assert.equal(next.status, 200, "the lock and the message are free again");
          await holder.query("COMMIT");
          for (let i = 0; i < 100 && (await state(second)) !== "Allocating"; i++) await new Promise((resolve) => setTimeout(resolve, 50));
          const version = async () => (await query<{ v: string }>("SELECT row_version::text AS v FROM opportunity WHERE opportunity_id = $1", [second]))[0].v;
          const before = await version();
          const late = await confirm(next.body.commandId);
          // Whether the first one has written its marker by now is open; that the event works once is not.
          assert.ok(late.status === 200 && ["no_effect", "already_applied"].includes(late.body.state) && late.body.removed, JSON.stringify(late.body));
          assert.deepEqual([await state(second), await version()], ["Allocating", before]);
        } finally {
          await holder.query("ROLLBACK").catch(() => undefined);
          holder.release();
        }

        const { body: record } = await send("/commands");
        assert.deepEqual([record.open, record.commands.slice(1).map((c: { state: string }) => c.state)], [true, ["unknown", "already_applied", "no_effect", "applied", "expired"]]);
        // The record can only grow, and it holds no content.
        for (const table of ["dead_letter_command", "dead_letter_command_step"]) {
          for (const change of [`UPDATE ${table} SET command_id = command_id`, `DELETE FROM ${table}`]) await assert.rejects(query(change), /./);
        }
        assert.equal(await count("dead_letter_command c WHERE to_jsonb(c)::text LIKE '%content-not-shown%'"), 0);
      });
    });
  } finally {
    await app.close();
    resetAdminSigningKeys();
  }
});

test("dead letters, real broker: a refusing handler leaves the message, a failure that does not say is recorded as unknown, a stop after the start stays visible, a lost marker does not hide that the event was applied, and a second reading waits for the first", async () => {
  await resetDb();
  await withQueue(async (queue) => {
    const allowed: ReplayRule = () => null;
    let handler: () => Promise<void> = async () => undefined;
    let once = async (_: string, event: Envelope, run: (event: Envelope) => Promise<void>) => { await run(event); return true; };
    let busy = false;
    let version = 0;
    let look = async (): Promise<string | null> => String(version);
    const logged: Array<[string, Record<string, string | null>]> = [];
    let rule: () => ReturnType<ReplayRule> = () => null;
    const replay = deadLetterReplay<Envelope>({
      queue: INBOX, access: brokerAccess, rules: { "test.replayed": () => rule(), "test.unhandled": allowed }, handlers: { "test.replayed": () => handler() },
      once: (...given) => once(...given), query: (sql, params) => query(sql, params) as Promise<never[]>,
      alone: async (work) => (busy ? null : { value: await work() }),
      stateOf: () => look(), log: (event, detail) => { logged.push([event, detail]); }, applyMs: 500,
    });
    const code = (work: Promise<unknown>) => work.then(() => "ok", (err: { code?: string; message: string }) => err.code ?? err.message);
    const asked = async () => {
      const event = envelope("test.replayed", { opportunity_id: randomUUID() });
      const [sha256] = await queue.put(event);
      return (await replay.request("sa", { eventId: event.event_id, sha256, reason: REASON })).commandId;
    };
    const outcome = async (id: string) => {
      const found = (await replay.commands()).find((command) => command.commandId === id)!;
      return [found.state, found.removed];
    };
    const settled = async (n: number) => {
      for (let i = 0; i < 100 && (await queue.size()) !== n; i++) await new Promise((resolve) => setTimeout(resolve, 50));
      assert.equal(await queue.size(), n);
    };

    handler = async () => { throw new Error("content-not-shown"); };
    const refused = await asked();
    assert.deepEqual([await code(replay.confirm("sa", refused)), await outcome(refused)], ["DEAD_LETTER_NOT_APPLIED", ["refused", false]]);
    await settled(1);

    handler = async () => { throw Object.assign(new Error("lost"), { code: "08006" }); };
    const unclear = await asked();
    assert.deepEqual([await code(replay.confirm("sa", unclear)), await outcome(unclear)], ["DEAD_LETTER_OUTCOME_UNKNOWN", ["unknown", false]]);
    await settled(2);

    assert.deepEqual(logged.map(([event, detail]) => [event, detail.outcome, detail.cause]), [
      ["dead_letter_replay_failed", "refused", "Error"], ["dead_letter_replay_failed", "unknown", "08006"],
    ], "a cause as a code");
    assert.equal(JSON.stringify(logged).includes("content-not-shown"), false);

    // A process that ended in between leaves only the start.
    handler = async () => { version++; };
    const cut = await asked();
    await query("INSERT INTO dead_letter_command_step (command_id, step, recorded_by, recorded_at) VALUES ($1, 'started', 'sa', clock_timestamp())", [cut]);
    assert.deepEqual([await code(replay.confirm("sa", cut)), await outcome(cut)], ["DEAD_LETTER_COMMAND_USED", ["unknown", false]]);
    await settled(3);

    // The look after the handler fails: the event was applied, so the record does not say that it was refused.
    const usual = look;
    handler = async () => { version++; look = async () => { throw new Error("no answer"); }; };
    const unseen = await asked();
    assert.deepEqual([await code(replay.confirm("sa", unseen)), await outcome(unseen)], ["DEAD_LETTER_OUTCOME_UNKNOWN", ["unknown", false]]);
    look = usual;
    handler = async () => { version++; };
    await settled(4);

    once = async (_, event, run) => { await run(event); throw new Error("redis timeout"); };
    const marked = await asked();
    assert.deepEqual([await code(replay.confirm("sa", marked)), await outcome(marked)], ["ok", ["applied", true]]);
    await settled(4);

    const unhandled = envelope("test.unhandled", { opportunity_id: randomUUID() });
    const [sha256] = await queue.put(unhandled);
    const none = await replay.request("sa", { eventId: unhandled.event_id, sha256, reason: REASON });
    assert.deepEqual([await code(replay.confirm("sa", none.commandId)), await outcome(none.commandId)], ["DEAD_LETTER_NOT_ALLOWED", ["requested", false]]);
    await settled(5);

    // A rule may read a database: its answer is waited for, asked again at the confirmation, and its failure begins nothing.
    const ruled = await asked();
    rule = async () => "DEAD_LETTER_TOO_LATE";
    assert.deepEqual([await code(replay.confirm("sa", ruled)), await outcome(ruled)], ["DEAD_LETTER_TOO_LATE", ["requested", false]]);
    assert.equal((await replay.list()).letters.filter((letter) => letter.refusal === "DEAD_LETTER_TOO_LATE").length, 5);
    rule = async () => { throw new Error("database"); };
    assert.deepEqual([await code(replay.confirm("sa", ruled)), await outcome(ruled)], ["DEAD_LETTER_NOT_CHECKED", ["requested", false]]);
    assert.equal((await replay.list()).letters.find((letter) => letter.eventType === "test.unhandled")!.refusal, null, "a failing rule holds back its own letters only");
    rule = async () => null;
    // A handler that does not come back is not waited for: nothing says what it did, and the queue is free again.
    const normal = handler;
    handler = () => new Promise(() => undefined);
    const slow = await asked();
    assert.deepEqual([await code(replay.confirm("sa", slow)), await outcome(slow), logged[logged.length - 1][1].cause], ["DEAD_LETTER_OUTCOME_UNKNOWN", ["unknown", false], "TIMEOUT"]);
    await settled(7);
    handler = normal;
    assert.deepEqual([await code(replay.confirm("sa", ruled)), await outcome(ruled)], ["ok", ["applied", true]]);
    await settled(6);

    busy = true;
    assert.equal(await code(replay.list()), "DEAD_LETTERS_BUSY");
    busy = false;
    assert.equal((await replay.list()).letters.length, 6);
  });
  // Without the queue nothing is created by a reading.
  const replay = deadLetterReplay<Envelope>({
    queue: `${INBOX}.absent-${randomUUID()}`, access: brokerAccess, rules: {}, handlers: {}, once: async () => true,
    query: async () => [], alone: async (work) => ({ value: await work() }), stateOf: async () => null, log: () => undefined,
  });
  await assert.rejects(replay.list(), { code: "DEAD_LETTER_QUEUE_ABSENT" });
  await assert.rejects(replay.list(), { code: "DEAD_LETTER_QUEUE_ABSENT" });
});

test("dead letters: the lock of the service lets one reading run at a time and is given back", async () => {
  await resetDb();
  await withQueue(async () => {
    await withSettings(ON, async () => {
      const holder = await getPool().connect();
      try {
        await holder.query("SELECT pg_advisory_lock(hashtext('dead_letter_replay'))");
        await assert.rejects(listDeadLetters(), { code: "DEAD_LETTERS_BUSY" });
        await holder.query("SELECT pg_advisory_unlock(hashtext('dead_letter_replay'))");
      } finally {
        holder.release();
      }
      assert.deepEqual((await listDeadLetters()).letters, []);
      assert.deepEqual((await listDeadLetters()).letters, []);
    });
  });
});
