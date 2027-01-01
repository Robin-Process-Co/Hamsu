/**
 * Fee-debt read model (D-289) on an isolated database, with a synthetic publisher over real HTTP and, when
 * RABBITMQ_URL is set (always in CI), a real broker. Needs DATABASE_URL. No amount or person is involved.
 */
import { strict as assert } from "assert";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { createServer } from "http";
import type { AddressInfo } from "net";
import { tmpdir } from "os";
import { join } from "path";
import { v4 as uuidv4 } from "uuid";
import { query, withTransaction } from "../db";
import { closePool, resetIdentitySchemaForTests } from "../otp/otp-test-harness";
import { compareFeeDebts, FEE_DEBT_POLICY, feeDebtReason, readFeeDebt, recordFeeDebts } from "./fee-debt";
import { FeeDebtWorker, fetchFeeDebtSnapshot, startFeeDebtWorkers } from "./fee-debt.worker";
import { decideResolution, proposeResolution } from "./identity-resolution";
import { ParticipationContextService } from "./participation-context.service";
import { createParty } from "./trading-party";

const HOUR = 3_600_000;
const at = (ms: number) => new Date(Date.now() + ms).toISOString();
const row = (debt: string, party: string, more: Record<string, unknown> = {}) => ({
  debt_id: debt, party_id: party, side: "participant", revision: 1, due_at: at(-HOUR), restriction_paused: false,
  closed_as: null, closed_at: null, occurred_at: at(-2 * HOUR), ...more,
});
const post = (value: unknown) => recordFeeDebts([readFeeDebt(value, "posted")]);
const close = (debt: string, party: string, revision: number, closedAs = "settled") =>
  recordFeeDebts([readFeeDebt({ debt_id: debt, party_id: party, revision, closed_as: closedAs, closed_at: at(-1000) }, "closed")]);
const compared = (age: number) => query(`UPDATE fee_debt_sync SET compared_at = clock_timestamp() - make_interval(secs => $1::float8)`, [age]);
const sync = async () => (await query<{ compared_at: Date | null; last_error: string | null }>(`SELECT compared_at, last_error FROM fee_debt_sync`)).rows[0];
const stored = async (debt: string) =>
  (await query<{ revision: string; closed_as: string | null }>(`SELECT revision, closed_as FROM fee_debt WHERE debt_id = $1`, [debt])).rows[0];

let seq = 0;
let evidence = "";
let holder = "";
async function party(): Promise<string> {
  return withTransaction((c) => createParty(c, "natural_person", evidence, [
    { scheme: "ir_person_national_id", issuingCountry: "IR", value: String((seq += 1)).padStart(10, "0") },
  ]));
}
async function waitFor(what: string, ready: () => Promise<boolean>) {
  for (let i = 0; i < 150; i += 1) {
    if (await ready()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`timed out: ${what}`);
}

function contractRefusals() {
  const d = uuidv4();
  const p = uuidv4();
  const refused = (value: unknown, kind: "posted" | "closed" | "snapshot", field: string) =>
    assert.throws(() => readFeeDebt(value, kind), new RegExp(`FEE_DEBT_INVALID: ${field}$`), `${kind} ${field}`);
  for (const [field, bad] of [
    ["debt_id", "x"], ["party_id", null], ["side", "buyer"], ["revision", 0], ["revision", 1.5], ["revision", "2"], ["restriction_paused", "false"],
    ["due_at", "tomorrow"], ["due_at", "2027-01-01T00:00:00+03:30"], ["due_at", undefined], ["due_at", null], ["occurred_at", undefined],
  ] as const) {
    for (const kind of ["posted", "snapshot"] as const) refused({ ...row(d, p), [field]: bad }, kind, field);
  }
  assert.equal(readFeeDebt(row(d, p, { due_at: null, restriction_paused: true }), "posted").due_at, null);
  const closing = { debt_id: d, party_id: p, revision: 2, closed_as: "cancelled", closed_at: at(0) };
  assert.equal(readFeeDebt(closing, "closed").closed_as, "cancelled");
  refused({ ...closing, closed_as: undefined }, "closed", "closed_as");
  refused({ ...closing, closed_at: null }, "closed", "closed_at");
  refused(row(d, p, { closed_as: "paid", closed_at: at(0) }), "snapshot", "closed_as");
  refused(null, "posted", "revision");
}

async function decisions() {
  const [a, b] = [await party(), await party()];
  assert.equal(await feeDebtReason(a), "FEE_DEBT_UNKNOWN", "nothing was compared yet");
  await compared(0);
  assert.equal(await feeDebtReason(a), null);

  const debt = uuidv4();
  await post(row(debt, a, { due_at: at(HOUR) }));
  assert.equal(await feeDebtReason(a), null, "inside the payment period nothing is barred");
  await post(row(debt, a, { revision: 3 }));
  assert.equal(await feeDebtReason(a), "FEE_DEBT_OVERDUE");
  assert.equal(await feeDebtReason(b), null, "only the party that owes");
  assert.equal(await post(row(debt, a, { revision: 2, due_at: at(HOUR) })), 0);
  assert.equal(await close(debt, a, 3), 0);
  assert.equal(await feeDebtReason(a), "FEE_DEBT_OVERDUE", "an equal or lower revision changes nothing");

  await post(row(debt, a, { revision: 4, restriction_paused: true }));
  assert.equal(await feeDebtReason(a), null, "paused");
  await post(row(debt, a, { revision: 5 }));
  const second = uuidv4();
  await post(row(second, a, { side: "organizer" }));
  await close(debt, a, 6);
  assert.equal(await feeDebtReason(a), "FEE_DEBT_OVERDUE", "every overdue debt has to be closed");
  await close(second, a, 2, "cancelled");
  assert.equal(await feeDebtReason(a), null);
  await post(row(debt, a, { revision: 7 }));
  assert.equal(await feeDebtReason(a), "FEE_DEBT_OVERDUE", "a withdrawn confirmation opens it again");

  // A closing event may come first; the older posting then changes nothing.
  const early = uuidv4();
  await close(early, b, 2);
  await post(row(early, b));
  assert.deepEqual(await stored(early), { revision: "2", closed_as: "settled" });
  await assert.rejects(post(row(uuidv4(), uuidv4())), /foreign key/, "a debt of nobody is refused");

  // The age limit, and unknown is never reported as overdue.
  await compared(FEE_DEBT_POLICY.unknownAfterSeconds - 30);
  assert.equal(await feeDebtReason(a), "FEE_DEBT_OVERDUE");
  await compared(FEE_DEBT_POLICY.unknownAfterSeconds);
  assert.deepEqual([await feeDebtReason(a), await feeDebtReason(b)], ["FEE_DEBT_UNKNOWN", "FEE_DEBT_UNKNOWN"]);

  // A debt follows the party it was joined to, also over two steps.
  await compared(0);
  const last = await party();
  const joinTo = async (from: string, to: string) => {
    const id = await withTransaction((c) => proposeResolution(c, {
      idempotencyKey: uuidv4(), signal: "unrelated_documents", subjects: [uuidv4()],
      outcome: { kind: "party_join", recordedId: from, canonicalPartyId: to }, evidenceCaseId: evidence, reason: "Reviewed", proposedBy: "maker",
    }));
    await withTransaction((c) => decideResolution(c, { proposalId: id, approved: true, reason: "Reviewed", decidedBy: "checker" }));
  };
  await joinTo(a, b);
  assert.equal(await feeDebtReason(b), "FEE_DEBT_OVERDUE");
  await joinTo(b, last);
  assert.equal(await feeDebtReason(last), "FEE_DEBT_OVERDUE");

  // The context names it for both roles, beside the reasons that apply to everyone.
  await query(`UPDATE user_account SET trading_party_id = $2 WHERE user_account_id = $1`, [holder, last]);
  const reasons = async () => {
    const context = await new ParticipationContextService().forAccount(holder);
    assert.deepEqual(context.organizer, context.participant);
    assert.equal(context.participant.allowed, false);
    return context.participant.reasons;
  };
  const everyone = ["ELIGIBILITY_CHECKS_INCOMPLETE", "PARTICIPATION_NOT_ACTIVATED"];
  assert.deepEqual(await reasons(), ["FEE_DEBT_OVERDUE", ...everyone]);
  await close(debt, last, 8);
  assert.deepEqual(await reasons(), everyone);
  await compared(FEE_DEBT_POLICY.unknownAfterSeconds + 1);
  assert.deepEqual(await reasons(), ["FEE_DEBT_UNKNOWN", ...everyone]);
}

async function comparison() {
  await query(`DELETE FROM fee_debt`);
  await query(`UPDATE fee_debt_sync SET compared_at = NULL`);
  const p = await party();
  const [one, two] = [uuidv4(), uuidv4()];
  const snapshotAt = at(0);
  let pages: Array<{ status?: number; body: unknown }> = [];
  const seen: Array<{ url: string; authorization?: string }> = [];
  let scope = "";
  const server = createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/token") {
      let form = "";
      req.on("data", (chunk) => (form += chunk));
      return void req.on("end", () => {
        scope = new URLSearchParams(form).get("scope") ?? "";
        res.end(JSON.stringify({ access_token: "synthetic", expires_in: 300 }));
      });
    }
    seen.push({ url: req.url!, authorization: req.headers.authorization });
    const cursor = Number(new URL(req.url!, "http://x").searchParams.get("cursor") ?? 0);
    const page = pages[cursor] ?? { status: 500, body: {} };
    res.statusCode = page.status ?? 200;
    res.end(JSON.stringify(page.body));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const credential = mkdtempSync(join(tmpdir(), "debt-"));
  writeFileSync(join(credential, "secret"), "synthetic");

  assert.deepEqual(await compareFeeDebts(fetchFeeDebtSnapshot), { ok: false, code: "FEE_DEBT_SOURCE_UNCONFIGURED" });
  Object.assign(process.env, {
    COMPETITION_INTERNAL_URL: base, SERVICE_TOKEN_URL: `${base}/token`, SERVICE_CLIENT_ID: "svc-identity-service", SERVICE_CLIENT_SECRET_FILE: join(credential, "secret"),
  });
  // Every page of this test shows the same instant, which the tolerance has to cover until the end.
  const page = (debts: unknown, next: unknown = null, snapshot_at: unknown = snapshotAt) => ({ body: { snapshot_at, debts, next_cursor: next } });
  const refused = async (code: string, given: typeof pages) => {
    pages = given;
    assert.deepEqual(await compareFeeDebts(fetchFeeDebtSnapshot), { ok: false, code });
    assert.deepEqual(await sync(), { compared_at: null, last_error: code });
    assert.equal((await query(`SELECT 1 FROM fee_debt`)).rowCount, 0, "no part of a refused snapshot is kept");
  };
  await refused("FEE_DEBT_SOURCE_REFUSED", [{ status: 403, body: {} }]);
  await refused("FEE_DEBT_SOURCE_REFUSED", [page([row(one, p)], "1")]);
  for (const bad of [
    [page([row(one, p), row(two, p, { due_at: null })])], [page([row(one, p)], "1"), page([row(one, p)])],
    [page([row(one, p)], "1"), page([], null, at(1000))], [{ body: { snapshot_at: snapshotAt, debts: [] } }], [page([row(one, p)], "0")], [page({})], [{ body: null }],
  ]) await refused("FEE_DEBT_SNAPSHOT_INVALID", bad);
  // Complete and valid, but not the state of now: from before the read, or from the future.
  const tolerance = FEE_DEBT_POLICY.clockToleranceSeconds * 1000;
  for (const wrong of [-FEE_DEBT_POLICY.unknownAfterSeconds * 1000, -tolerance - 5000, tolerance + 5000]) {
    await refused("FEE_DEBT_SNAPSHOT_NOT_CURRENT", [page([row(one, p)], null, at(wrong))]);
  }
  await refused("FEE_DEBT_COMPARISON_FAILED", [page([row(one, p), row(two, uuidv4())])]);

  seen.length = 0;
  pages = [page([row(one, p)], "1"), page([row(two, p, { revision: 2, closed_as: "settled", closed_at: at(-1000) })])];
  assert.deepEqual(await compareFeeDebts(fetchFeeDebtSnapshot), { ok: true, changed: 2 });
  assert.deepEqual(seen, [
    { url: "/internal/fee-debts/snapshot", authorization: "Bearer synthetic" },
    { url: "/internal/fee-debts/snapshot?cursor=1", authorization: "Bearer synthetic" },
  ]);
  assert.equal(scope, "hamsu-fee-debt-read");
  assert.equal(await feeDebtReason(p), "FEE_DEBT_OVERDUE");
  const first = (await sync()).compared_at!;
  assert.deepEqual(await compareFeeDebts(fetchFeeDebtSnapshot), { ok: true, changed: 0 });
  assert.ok((await sync()).compared_at! >= first);
  // Inside the tolerance the earlier of the two times counts, so the state is never taken as newer than it is.
  await query(`UPDATE fee_debt_sync SET compared_at = NULL`);
  const slower = at(-tolerance / 2);
  pages = [page([row(one, p), row(two, p, { revision: 2, closed_as: "settled", closed_at: at(-1000) })], null, slower)];
  assert.deepEqual(await compareFeeDebts(fetchFeeDebtSnapshot), { ok: true, changed: 0 });
  assert.equal((await sync()).compared_at!.toISOString(), slower);

  // A snapshot that forgets a debt, or knows an older state of it, is not the whole state.
  const good = (await sync()).compared_at;
  for (const given of [page([row(one, p)]), page([row(one, p), row(two, p)])]) {
    pages = [given];
    assert.deepEqual(await compareFeeDebts(fetchFeeDebtSnapshot), { ok: false, code: "FEE_DEBT_SNAPSHOT_INCOMPLETE" });
  }
  assert.deepEqual(await sync(), { compared_at: good, last_error: "FEE_DEBT_SNAPSHOT_INCOMPLETE" }, "a failure does not renew the age");
  // A debt that arose after the snapshot was taken may be missing from it.
  const later = uuidv4();
  await post(row(later, p, { occurred_at: at(HOUR) }));
  pages = [page([row(one, p), row(two, p, { revision: 2, closed_as: "settled", closed_at: at(-1000) })])];
  assert.deepEqual(await compareFeeDebts(fetchFeeDebtSnapshot), { ok: true, changed: 0 });
  assert.ok(await stored(later));

  if (process.env.RABBITMQ_URL) await broker(p, one);
  else assert.ok(!process.env.CI, "RABBITMQ_URL is required in CI");
  rmSync(credential, { recursive: true });
  await new Promise((r) => server.close(r));
}

/** Real broker: events reach the model, an invalid one ends in the dead-letter queue and holds nothing. */
async function broker(p: string, known: string) {
  Object.assign(process.env, { EVENT_REDELIVERY_DELAY_MS: "0", EVENT_MAX_DELIVERIES: "2" });
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const connection = await require("amqplib").connect(process.env.RABBITMQ_URL);
  const channel = await connection.createConfirmChannel();
  const inbox = "identity-service.inbox";
  await channel.deleteQueue(inbox);
  await channel.deleteQueue(`${inbox}.dlq`);
  const send = async (event_type: string, payload: unknown) => {
    channel.publish("hamsu.domain", event_type, Buffer.from(JSON.stringify({ event_id: uuidv4(), event_type, payload })), { persistent: true });
    await channel.waitForConfirms();
  };
  const queueExists = async () => {
    const probe = await connection.createChannel();
    probe.on("error", () => undefined);
    const found = await probe.checkQueue(inbox).then(() => true, () => false);
    await (async () => probe.close())().catch(() => undefined);
    return found;
  };
  for (const [setting, compares] of [["false", false], ["TRUE", false], ["comparison", true]] as const) {
    await query(`UPDATE fee_debt_sync SET compared_at = NULL`);
    process.env.FEE_DEBT_SYNC_ENABLED = setting;
    const worker = new FeeDebtWorker();
    worker.onApplicationBootstrap();
    try {
      if (compares) await waitFor("the comparison alone", async () => (await sync()).compared_at !== null);
      await new Promise((r) => setTimeout(r, 1500));
      assert.equal((await sync()).compared_at !== null, compares, setting);
      assert.equal(await queueExists(), false, `${setting} makes no queue`);
    } finally {
      await worker.onModuleDestroy();
    }
  }

  await query(`UPDATE fee_debt_sync SET compared_at = NULL`);
  const stop = startFeeDebtWorkers();
  try {
    await waitFor("the comparison at start", async () => (await sync()).compared_at !== null);
    await waitFor("the consumer", async () => {
      const probe = await connection.createChannel();
      probe.on("error", () => undefined);
      const consumers = await probe.checkQueue(inbox).then((q: { consumerCount: number }) => q.consumerCount, () => 0);
      // Asking for a queue that is not there closes the channel; closing it again throws.
      await (async () => probe.close())().catch(() => undefined);
      return consumers === 1;
    });
    const debt = uuidv4();
    await send("fee.debt_posted", row(uuidv4(), p, { due_at: null }));
    await send("fee.debt_posted", { ...row(debt, p), later_field: "ignored" });
    await send("fee.debt_closed", { debt_id: known, party_id: p, revision: 2, closed_as: "cancelled", closed_at: at(0) });
    await waitFor("both events", async () => (await stored(debt))?.revision === "1" && (await stored(known)).closed_as === "cancelled");
    await waitFor("the dead letter", async () => (await channel.checkQueue(`${inbox}.dlq`)).messageCount === 1);
    assert.equal((await channel.checkQueue(inbox)).messageCount, 0);
  } finally {
    await stop();
  }
  await connection.close();
}

async function run() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required for fee-debt.test.ts");
  contractRefusals();
  await resetIdentitySchemaForTests();
  holder = uuidv4();
  evidence = uuidv4();
  await query(
    `INSERT INTO user_account (user_account_id, account_category, email, email_verified_at, password_set_at, password_hash,
       registration_lifecycle, status, is_foreign, created_at, updated_at)
     VALUES ($1,'iranian_individual','debt@example.test',NOW(),NOW(),'x','active','active',FALSE,NOW(),NOW())`, [holder]);
  await query(
    `INSERT INTO verification_case (verification_case_id, party_type, party_id, user_account_id, case_kind, status, created_at, updated_at)
     VALUES ($1,'natural_person',$2,$2,'iranian_individual_kyc','approved',NOW(),NOW())`, [evidence, holder]);
  await decisions();
  await comparison();
  await closePool();
  console.log("fee-debt.test.ts: ok");
}

run().catch(async (err) => {
  console.error(err);
  await closePool().catch(() => undefined);
  process.exit(1);
});
