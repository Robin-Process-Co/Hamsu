import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { END_JOB, runCompetitionEnd } from "../../src/competition/closure";
import { eventHandlers, heldPaymentEvents, PAYMENT_EVENT_KEYS } from "../../src/competition/events";
import { readInvoiceFacts } from "../../src/competition/invoice-facts";
import { listMyInvoices } from "../../src/competition/invoice-reads";
import { submitOffer } from "../../src/competition/offers";
import { reconcilePaymentRecords, setPaymentRecordSource } from "../../src/competition/payment-reconciliation";
import { getParticipantConfirmation } from "../../src/competition/result-confirmation";
import * as competitionAmqp from "../../src/infra/amqp";
import { getPool, query } from "../../src/infra/db";
import type { DomainError } from "../../src/infra/errors";
import { publishPending as publishCompetition } from "../../src/infra/outbox";
import { setPartyTestStandingPort } from "../../src/infra/party-test-standing-port";
import * as contractAmqp from "../../../contract-service/src/infra/amqp";
import * as contractDb from "../../../contract-service/src/infra/db";
import { publishPending as publishContract } from "../../../contract-service/src/infra/outbox";
import { setPartyTestStandingPort as setContractTestStandingPort } from "../../../contract-service/src/infra/party-test-standing-port";
import { confirmPayment, setInvoiceReadPort } from "../../../contract-service/src/payment/payment-confirmation";
import { invoicePaymentState, listPaymentRecords, resendPaymentEvents } from "../../../contract-service/src/payment/payment-records";
import { startAllocationRecordConsumer } from "../../../contract-service/src/transaction/consumer";
import * as opportunityAmqp from "../../../opportunity-service/src/infra/amqp";
import * as opportunityDb from "../../../opportunity-service/src/infra/db";
import { publishPending as publishOpportunity } from "../../../opportunity-service/src/infra/outbox";
import { EVENT_HANDLERS as OPPORTUNITY_HANDLERS, runActivation } from "../../../opportunity-service/src/opportunity/lifecycle";
import { approveOpportunity } from "../../../opportunity-service/src/opportunity/review";
import { ACTIVATE_JOB } from "../../../opportunity-service/src/opportunity/store";
import * as opportunityTest from "../../../opportunity-service/test/integration/helpers";
import { test } from "../harness";
import {
  actor, at, confirmAsWinner, confirmSetAsOrganizer, count, DEFAULT_CONFIG, lapseUnconfirmed, lease, offerBody, resetDb, setConfig,
} from "./helpers";

/**
 * The primary journey, steps 3 to 16, as one connected run: the real code of opportunity-service,
 * competition-service and contract-service, each on its own database, joined only by the real broker
 * through their own outboxes and consumers. Every switch is set inside this process only.
 *
 * What is real and what is not, step by step, is said where it happens. In short:
 * - REAL: the three services' commands, jobs, outboxes, consumers, tables and guards, and RabbitMQ.
 * - SIMULATED: everything identity answers (the standing of a party, the listing as a test account, the
 *   confirmation code), the operator behind an approval or a payment confirmation, the
 *   published configuration, and the transport of the two service-to-service reads (invoice facts,
 *   payment records), which are direct function calls here and HTTP with service tokens in a deployment.
 * - NOT TESTED: sessions, and what is decided at the HTTP boundary before a command: whether identity admits
 *   an account, and that only a listed test account may act (D-362).
 * - THE CLOCK is not supplied. opportunity-service reads the database clock, and competition-service
 *   refuses a payment confirmation dated after its own clock (D-174), so a connected run on a supplied
 *   clock is not possible. The competition here is a real one of one minute, and the test waits for it.
 *   What follows the missing confirmation runs on supplied times: the end of that confirmation window, 24 hours
 *   after the selection, and an hour later the reserve's confirmations, the second establishment with its debts
 *   and invoices, and the closing.
 * - DONE BY THE TEST, where a deployment has a worker: it runs the jobs itself (activation, end of the
 *   competition, end of a confirmation window) and makes the passes of the three outbox senders itself. The
 *   consumers are the services' own and run by themselves.
 * - Invoice issuance is switched on by the reset of these tests. On a server it is off until the Super Admin
 *   command switches it on (D-205).
 *
 * The same steps, each alone and in more cases, in the tests that do not need the other services:
 * - steps 7 and 8 (offers, the end, the selection): offers.test.ts, allocation.test.ts
 * - steps 9 and 10 (the two confirmations, the missing one, the reserve): result-confirmation.test.ts
 * - step 11 (the transaction record): contract-service allocation-transaction.test.ts
 * - step 12 (fee debts): fee-debt.test.ts
 * - step 13 (invoices, the test mark): invoice-issuance.test.ts
 * - steps 14 to 16 (payment, settlement, reconciliation, the reads): contract-service
 *   payment-confirmation.test.ts, and here volume-ledger.test.ts and zz-http.test.ts
 */
const code = (promise: Promise<unknown>) => promise.then(() => "ok", (e: DomainError) => e.code ?? String((e as Error).message ?? e));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const now = () => at(Date.now());
/** A job is finished only by the worker that holds its lease: the same name takes it and runs it. */
const WORKER = "journey";
/** How an offer was answered: `accepted`, or the reason it was refused for. A refusal is an answer, not an error. */
const answer = async (response: Promise<{ body: unknown }>) => {
  const body = (await response).body as { status?: string; reason?: string };
  return body.reason ?? body.status;
};

test("connected journey, steps 3 to 16 (PostgreSQL x3 and RabbitMQ): create, approve, publish, admit, offer, several winners, confirmations with one missing, a reserve invited in its place, transaction, fee debts, test invoices, a synthetic payment for an unknown invoice, then posted twice, reconciliation, balances", async () => {
  // A check that cannot run is a failure, not a pass.
  for (const name of ["RABBITMQ_URL", "CONTRACT_DATABASE_URL", "OPPORTUNITY_DATABASE_URL", "REDIS_URL"]) assert.ok(process.env[name], `${name} is required: this test needs the real thing`);
  const SAVED = ["DATABASE_URL", "HAMSU_APP_ENV", "EVENT_DEDUP_TTL_SECONDS", "FINANCIAL_PAYMENT_EVENTS_ENABLED", "FINANCIAL_PAYMENT_REQUIRED_QUEUES", "ALLOCATION_RECORD_CONSUMER_ENABLED"]
    .map((name) => [name, process.env[name]] as const);
  const ownUrl = process.env.DATABASE_URL;

  try {
    // Each service keeps its pool on its own database.
    getPool();
    process.env.DATABASE_URL = process.env.CONTRACT_DATABASE_URL;
    const contractPool = contractDb.getPool();
    process.env.DATABASE_URL = process.env.OPPORTUNITY_DATABASE_URL;
    const opportunityPool = opportunityDb.getPool();
    process.env.DATABASE_URL = ownUrl;
    const databases = await Promise.all([getPool(), contractPool, opportunityPool].map(async (pool) => (await pool.query("SELECT current_database() AS d")).rows[0].d as string));
    assert.equal(new Set(databases).size, 3, `three databases, not ${databases.join(", ")}`);

    // Where only test accounts may act (D-362): the invoices of this run are test invoices.
    process.env.HAMSU_APP_ENV = "stage";
    process.env.EVENT_DEDUP_TTL_SECONDS = "600";
    process.env.FINANCIAL_PAYMENT_EVENTS_ENABLED = "true";
    process.env.ALLOCATION_RECORD_CONSUMER_ENABLED = "true";

    await resetDb();
    await setConfig(DEFAULT_CONFIG);
    await opportunityTest.resetDb();
    // A competition of one minute that starts at once: the published lead time and shortest duration allow it.
    await opportunityTest.setConfig({ ...opportunityTest.DEFAULT_CONFIG, "publishing.min_start_lead_hours": 0, "policy.min_duration_minutes": 1 });
    {
      // The payment tables refuse TRUNCATE (V4). Only the test database is emptied, by its superuser.
      const db = await contractPool.connect();
      try {
        await db.query("BEGIN");
        await db.query("SET LOCAL session_replication_role = replica");
        await db.query("TRUNCATE payment_confirmation_withdrawal, payment_confirmation, allocation_transaction, outbox_message");
        await db.query("COMMIT");
      } finally {
        db.release();
      }
    }
    // SIMULATED: identity's listing of test accounts. Everybody of this run is listed.
    setPartyTestStandingPort({ isTestParty: async () => true });
    setContractTestStandingPort({ isTestParty: async () => true });
    // SIMULATED transport: the two reads between the services are their real functions, called directly.
    setInvoiceReadPort({
      invoice: async (id) => {
        const row = await readInvoiceFacts(id);
        return row ? {
          invoiceId: row.invoice_id, allocationId: row.allocation_id, liablePartyId: row.liable_party_id, amount: row.amount, currency: row.currency,
          status: row.status, invoiceNumber: row.invoice_number, syntheticTest: row.synthetic_test, dueAt: row.due_at?.toISOString() ?? null, restrictionPaused: row.restriction_paused,
        } : null;
      },
    });
    setPaymentRecordSource({ page: (input) => listPaymentRecords(input) });

    const run = randomUUID();
    const competitionInbox = `competition-service.inbox.journey-${run}`;
    const opportunityInbox = `opportunity-service.inbox.journey-${run}`;
    const everything = `journey.everything-${run}`;
    const parking = heldPaymentEvents(competitionInbox).queue;
    process.env.FINANCIAL_PAYMENT_REQUIRED_QUEUES = `${competitionInbox}, ${parking}`;
    const failures: unknown[] = [];
    const seen: string[] = [];
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const connection = await require("amqplib").connect(process.env.RABBITMQ_URL);
    const admin = await connection.createChannel();
    // A channel the broker closes says so here and in the step that used it, not as an unhandled error of the process.
    admin.on("error", () => undefined);
    const stops: Array<() => Promise<unknown>> = [];
    const senders: Array<{ close: () => Promise<void> }> = [];
    try {
      // The consumers as each service starts them, on queues of this run, before anything is published.
      const handlers = eventHandlers();
      stops.push(await competitionAmqp.startConsumer({
        queue: competitionInbox, bindings: Object.keys(handlers), handlers, held: heldPaymentEvents(competitionInbox), appliedByOwnRecord: PAYMENT_EVENT_KEYS, maxDeliveries: 20,
        onFailure: (failure) => failures.push({ service: "competition", ...failure }),
      }));
      stops.push(await opportunityAmqp.startConsumer({
        queue: opportunityInbox, bindings: Object.keys(OPPORTUNITY_HANDLERS), handlers: OPPORTUNITY_HANDLERS, maxDeliveries: 20,
        onFailure: (failure) => failures.push({ service: "opportunity", ...failure }),
      }));
      stops.push(startAllocationRecordConsumer());
      // Every event of the three services must find a queue, as it does on a server where the families are
      // bound for notification and audit. This queue takes them all and keeps the order they arrived in.
      // It proves no binding of a consumer: each of those is proved below by the effect of its event in the
      // consumer's own database, and a missing one ends in a timeout there.
      await admin.assertQueue(everything, { exclusive: true, autoDelete: true });
      await admin.bindQueue(everything, "hamsu.domain", "#");
      await admin.consume(everything, (message: { content: Buffer } | null) => {
        if (message) seen.push(String(JSON.parse(message.content.toString("utf8")).event_type));
      }, { noAck: true });

      const opportunitySender = await opportunityAmqp.createPublisher();
      const competitionSender = await competitionAmqp.createPublisher();
      const contractSender = await contractAmqp.createPublisher();
      senders.push(opportunitySender, competitionSender, contractSender);
      /** One pass of each service's outbox, as its own sender does it. */
      const send = async () => {
        await publishOpportunity(opportunitySender.publish);
        await publishCompetition(competitionSender.publish);
        await publishContract(contractSender.publish);
      };
      const until = async (what: string, check: () => Promise<boolean>, seconds = 60) => {
        for (let i = 0; i < seconds * 10; i++) {
          await send();
          if (await check()) return;
          await sleep(100);
        }
        assert.fail(`timed out waiting for: ${what}; delivery failures: ${JSON.stringify(failures).slice(0, 1500)}`);
      };
      const opportunityState = async (id: string) => (await opportunityPool.query("SELECT state FROM opportunity WHERE opportunity_id = $1", [id])).rows[0]?.state as string | undefined;

      // Step 3, create. REAL command; SIMULATED: the organizer's session.
      const organizer = opportunityTest.actor();
      // Room for creation, approval, delivery of the publication and one refused offer on a slow runner.
      const start = Date.now() + 15_000;
      const end = start + 60_000;
      const opportunityId = await opportunityTest.pendingOpportunity(organizer, { startTime: new Date(start).toISOString(), endTime: new Date(end).toISOString() });
      assert.equal(await opportunityState(opportunityId), "Pending approval");
      assert.equal(await count("competition_opportunity"), 0, "nothing is known to the competition before the approval");

      // Step 4, approve. REAL command; SIMULATED: the operator is a name, no Admin token.
      await approveOpportunity(opportunityId, "approver-journey", null);
      assert.equal(await opportunityState(opportunityId), "Published");

      // Step 5, publish: the event leaves opportunity-service's outbox and competition-service applies it.
      await until("the publication reaches competition-service", async () => (await count("competition_opportunity WHERE opportunity_id = $1", [opportunityId])) === 1);
      const [known] = await query<{ organizer_party_id: string; start_time: Date; end_time: Date; phase: string; activated_at: Date | null }>(
        "SELECT organizer_party_id, start_time, end_time, phase, activated_at FROM competition_opportunity WHERE opportunity_id = $1", [opportunityId]);
      assert.deepEqual([known.organizer_party_id, known.start_time.getTime(), known.end_time.getTime(), known.phase, known.activated_at], [organizer.partyId, start, end, "open", null]);

      // Step 6, admit. Nobody is admitted before opportunity-service states the activation. NOT TESTED here:
      // identity's decision about an account, which is taken at the HTTP boundary before this command.
      const [first, second, third] = [actor(), actor(), actor()];
      assert.equal(await answer(submitOffer(first, offerBody(opportunityId, "1300", "60"), now())), "WINDOW_NOT_OPEN");
      await sleep(Math.max(0, start - Date.now()) + 300);
      await runActivation(await opportunityTest.lease(ACTIVATE_JOB, opportunityId, WORKER), WORKER);
      assert.equal(await opportunityState(opportunityId), "Active");
      await until("the activation reaches competition-service", async () => (await count("competition_opportunity WHERE opportunity_id = $1 AND activated_at IS NOT NULL", [opportunityId])) === 1);
      assert.equal(await count("offer_version"), 0);

      // Step 7, offers. Three admitted participants; the third is outbid for the whole quantity.
      assert.equal(await answer(submitOffer(first, offerBody(opportunityId, "1300", "60"), now())), "accepted");
      assert.equal(await answer(submitOffer(second, offerBody(opportunityId, "1250", "40"), now())), "accepted");
      assert.equal(await answer(submitOffer(third, offerBody(opportunityId, "1200", "40"), now())), "accepted");
      assert.equal(await count("offer_version"), 3);

      // Step 8, winners. The competition ends at its real end; two winners share the quantity.
      await sleep(Math.max(0, end - Date.now()) + 300);
      assert.equal(await answer(submitOffer(third, offerBody(opportunityId, "1350", "40"), now())), "WINDOW_CLOSED");
      await runCompetitionEnd(await lease(END_JOB, opportunityId, WORKER), WORKER);
      const winners = await query<{ allocation_id: string; participant_party_id: string; accepted_quantity: string; status: string }>(
        "SELECT allocation_id, participant_party_id, accepted_quantity::text, status FROM allocation WHERE opportunity_id = $1 ORDER BY rank_at_selection", [opportunityId]);
      assert.deepEqual(winners.map((w) => [w.participant_party_id, Number(w.accepted_quantity), w.status]), [[first.partyId, 60, "provisional"], [second.partyId, 40, "provisional"]]);
      await until("opportunity-service follows the end", async () => (await opportunityState(opportunityId)) === "Allocating");
      assert.deepEqual([await count("fee_debt"), await count("invoice")], [0, 0], "no fee record before a transaction is established");

      // Steps 9 and 10, the two confirmations. The first winner and the organizer confirm; the second winner
      // stays silent. SIMULATED: the code and its check (identity), by the double of the other tests.
      const [won, silent] = winners;
      // What each selected participant reads about its own allocation, through the function behind its route.
      const reads = async (who: { partyId: string }, allocationId: string, clock = now()) => (await getParticipantConfirmation(who.partyId, opportunityId, allocationId, clock)).state;
      assert.deepEqual([await reads(first, won.allocation_id), await reads(second, silent.allocation_id)], ["announced", "announced"]);
      await confirmAsWinner(first, opportunityId, won.allocation_id, Date.now());
      assert.deepEqual([await count("fee_debt"), await count("invoice")], [0, 0], "one confirmation establishes nothing");
      assert.deepEqual([await reads(first, won.allocation_id), await reads(second, silent.allocation_id)], ["awaiting_other_side", "announced"]);
      await confirmSetAsOrganizer(opportunityId, Date.now());
      assert.deepEqual([await reads(first, won.allocation_id), await reads(second, silent.allocation_id)], ["established", "awaiting_you"]);
      const statuses = async () => (await query<{ status: string }>("SELECT status FROM allocation WHERE opportunity_id = $1 ORDER BY rank_at_selection", [opportunityId])).map((r) => r.status);
      assert.deepEqual(await statuses(), ["finalized", "provisional"]);

      // Step 11, the transaction: established once, announced once, recorded by contract-service from the event.
      await until("contract-service records the transaction", async () => Number((await contractPool.query("SELECT count(*)::int AS n FROM allocation_transaction")).rows[0].n) === 1);
      const record = (await contractPool.query("SELECT allocation_id, opportunity_id, organizer_party_id, participant_party_id FROM allocation_transaction")).rows[0];
      assert.deepEqual([record.allocation_id, record.opportunity_id, record.organizer_party_id, record.participant_party_id], [won.allocation_id, opportunityId, organizer.partyId, first.partyId]);
      const [established] = await query<{ payload: Record<string, unknown> }>("SELECT payload FROM outbox_message WHERE event_type = 'allocation.established'");
      assert.deepEqual([established.payload.allocation_id, established.payload.synthetic_test], [won.allocation_id, true]);

      // Step 12, the fee debts: one per liable side of the established transaction, none for the other allocation.
      const debts = await query<{ allocation_id: string; liable_party_id: string; closed: boolean }>(
        "SELECT allocation_id, liable_party_id, closed_as IS NOT NULL AS closed FROM fee_debt ORDER BY liable_side");
      assert.deepEqual(debts.map((d) => [d.allocation_id, d.closed]), [[won.allocation_id, false], [won.allocation_id, false]]);
      assert.deepEqual(debts.map((d) => d.liable_party_id).sort(), [organizer.partyId, first.partyId].sort());

      // Step 13, the test invoices: 1 % of 1300 x 60 for each side, marked as test, announced as test.
      const invoices = await query<{ invoice_id: string; liable_party_id: string; amount: string; status: string; synthetic_test: boolean }>(
        "SELECT invoice_id, liable_party_id, fee_amount_irr::text AS amount, status, synthetic_test FROM invoice ORDER BY liable_side");
      assert.deepEqual(invoices.map((i) => [Number(i.amount), i.synthetic_test, i.status]), [[780, true, "issued"], [780, true, "issued"]]);
      const issued = await query<{ payload: Record<string, unknown> }>("SELECT payload FROM outbox_message WHERE event_type = 'fee.invoice_issued'");
      assert.deepEqual(issued.map((e) => e.payload.synthetic_test), [true, true]);
      const payerInvoice = invoices.find((i) => i.liable_party_id === first.partyId)!;
      const organizerInvoice = invoices.find((i) => i.liable_party_id === organizer.partyId)!;

      // Step 14, a synthetic payment. Posted for an invoice that does not exist, the one form of "early" this
      // command has (before issuance there is no invoice to name): refused, nothing written.
      const paidAt = new Date().toISOString();
      assert.equal(await code(confirmPayment({ requestId: randomUUID(), invoiceId: randomUUID(), paidAt, actorId: "operator-journey", evidenceReference: "JOURNEY-0" })), "NOT_FOUND");
      assert.equal(Number((await contractPool.query("SELECT count(*)::int AS n FROM payment_confirmation")).rows[0].n), 0);
      // SIMULATED: the operator. REAL: the command, its record, its event, the broker, the consumer, the settlement.
      const requestId = randomUUID();
      const command = { requestId, invoiceId: payerInvoice.invoice_id, paidAt, actorId: "operator-journey", evidenceReference: "JOURNEY-1" };
      const confirmed = await confirmPayment(command);
      assert.equal(confirmed.replayed, false);
      const settled = async (invoiceId: string) => (await query<{ status: string }>("SELECT status FROM invoice WHERE invoice_id = $1", [invoiceId]))[0].status;
      await until("the payment settles the invoice at its owner", async () => (await settled(payerInvoice.invoice_id)) === "settled");
      // Posted again: the same answer, nothing more recorded, and the event delivered a second time is applied once.
      const again = await confirmPayment(command);
      assert.deepEqual([again.replayed, again.paymentConfirmationId], [true, confirmed.paymentConfirmationId]);
      const sent = (await contractPool.query("SELECT event_id, status FROM outbox_message WHERE event_type = 'payment.confirmed'")).rows as Array<{ event_id: string; status: string }>;
      assert.deepEqual(sent.map((e) => e.status), ["published"]);
      const deliveredBefore = seen.filter((type) => type === "payment.confirmed").length;
      assert.equal(await resendPaymentEvents([sent[0].event_id]), 1);
      await until("the same payment event is delivered a second time", async () => seen.filter((type) => type === "payment.confirmed").length === deliveredBefore + 1);
      // Seen on the test's own queue is not yet applied by the consumer: its queue has to be empty, and the
      // message it holds meanwhile gets time to be answered.
      await until("competition-service's inbox is empty", async () => (await admin.checkQueue(competitionInbox)).messageCount === 0);
      await sleep(3000);
      assert.deepEqual(
        [Number((await contractPool.query("SELECT count(*)::int AS n FROM payment_confirmation")).rows[0].n), await count("invoice_settlement"), await count("outbox_message WHERE event_type = 'fee.invoice_settlement_changed'")],
        [1, 1, 1], "one confirmation, one settlement, one change, whatever was repeated");

      // Step 15, reconciliation, from both sides.
      const state = await invoicePaymentState(payerInvoice.invoice_id);
      assert.deepEqual([state.state, state.confirmationInForce, state.invoice.status, state.invoice.syntheticTest, state.confirmations.length], ["consistent", true, "settled", true, 1]);
      const open = await invoicePaymentState(organizerInvoice.invoice_id);
      assert.deepEqual([open.state, open.confirmationInForce, open.confirmations.length], ["consistent", false, 0]);
      const compared = await reconcilePaymentRecords(getPool(), { from: new Date(Date.now() - 3_600_000).toISOString(), before: new Date(Date.now() + 3_600_000).toISOString() });
      assert.deepEqual(
        [compared.consistent, compared.sourceConfirmations, compared.confirmationsNotApplied.length, compared.differing.length, compared.unknownToSource.length],
        [true, 1, 0, 0, 0]);

      // Step 16, balances: the payer owes nothing, the organizer still owes its own fee, and each reads only its own.
      const after = await query<{ liable_party_id: string; closed: boolean }>("SELECT liable_party_id, closed_as IS NOT NULL AS closed FROM fee_debt");
      assert.deepEqual(after.map((d) => [d.liable_party_id, d.closed]).sort(), [[first.partyId, true], [organizer.partyId, false]].sort());
      const mine = await listMyInvoices(first.partyId, { limit: undefined, cursor: undefined });
      assert.deepEqual(mine.items.map((i) => [i.invoiceId, i.status, i.syntheticTest, i.outstandingAmount]), [[payerInvoice.invoice_id, "settled", true, "0"]]);
      const theirs = await listMyInvoices(organizer.partyId, { limit: undefined, cursor: undefined });
      assert.deepEqual(theirs.items.map((i) => [i.invoiceId, i.status, i.syntheticTest, Number(i.outstandingAmount)]), [[organizerInvoice.invoice_id, "issued", true, 780]]);
      assert.deepEqual((await listMyInvoices(second.partyId, { limit: undefined, cursor: undefined })).items, []);

      // The missing confirmation, on a supplied time (as everything after it is): the second winner's window ends
      // 24 hours after the selection; the allocation is released without a debt or an invoice.
      const [{ ends }] = await query<{ ends: Date }>("SELECT reservation_expires_at AS ends FROM allocation WHERE allocation_id = $1", [silent.allocation_id]);
      await lapseUnconfirmed(opportunityId, silent.allocation_id);
      const [released] = await query<{ status: string; release_reason: string }>("SELECT status, release_reason FROM allocation WHERE allocation_id = $1", [silent.allocation_id]);
      assert.deepEqual([released.status, released.release_reason], ["released", "response_deadline_expired"]);
      assert.equal(await reads(second, silent.allocation_id, at(ends.getTime())), "lapsed");
      assert.deepEqual([await count("fee_debt WHERE allocation_id = $1", [silent.allocation_id]), await count("invoice WHERE allocation_id = $1", [silent.allocation_id])], [0, 0]);

      // The reserve, in the same transaction as the release: the third participant is invited for the quantity
      // that became free, with a confirmation window of its own. Nothing is closed and nothing is owed yet.
      const [reserve] = await query<{ allocation_id: string; participant_party_id: string; accepted_quantity: string; status: string; is_reserve_invitation: boolean }>(
        "SELECT allocation_id, participant_party_id, accepted_quantity::text, status, is_reserve_invitation FROM allocation WHERE opportunity_id = $1 AND allocation_id <> ALL($2::uuid[])",
        [opportunityId, [won.allocation_id, silent.allocation_id]]);
      assert.deepEqual([reserve.participant_party_id, Number(reserve.accepted_quantity), reserve.status, reserve.is_reserve_invitation], [third.partyId, 40, "provisional", true]);
      assert.equal(await reads(third, reserve.allocation_id, at(ends.getTime())), "announced");
      assert.equal(await count("fee_debt WHERE allocation_id = $1", [reserve.allocation_id]), 0);
      // What the release sent has left the outbox and been answered before this is read: a closing event sent by
      // mistake would show here.
      await until("the release has been sent", async () => (await count("outbox_message WHERE status = 'pending'")) === 0 && seen.includes("reserve.invited"));
      await until("opportunity-service's inbox is empty", async () => (await admin.checkQueue(opportunityInbox)).messageCount === 0);
      await sleep(1500);
      assert.deepEqual([seen.filter((type) => type.startsWith("competition.closed")), await opportunityState(opportunityId)], [[], "Allocating"]);

      // The reserve and the organizer confirm, on the supplied time of that window (an hour into it): the second
      // transaction, its two debts and its two test invoices of 1 % of 1200 x 40.
      const later = ends.getTime() + 3_600_000;
      await confirmAsWinner(third, opportunityId, reserve.allocation_id, later);
      assert.equal(await reads(third, reserve.allocation_id, at(later)), "awaiting_other_side");
      await confirmSetAsOrganizer(opportunityId, later);
      assert.equal(await reads(third, reserve.allocation_id, at(later)), "established");
      assert.deepEqual(await statuses(), ["finalized", "released", "finalized"]);
      await until("contract-service records the second transaction", async () => Number((await contractPool.query("SELECT count(*)::int AS n FROM allocation_transaction")).rows[0].n) === 2);
      const secondRecord = (await contractPool.query("SELECT opportunity_id, organizer_party_id, participant_party_id FROM allocation_transaction WHERE allocation_id = $1", [reserve.allocation_id])).rows;
      assert.deepEqual(secondRecord, [{ opportunity_id: opportunityId, organizer_party_id: organizer.partyId, participant_party_id: third.partyId }]);
      const secondEvent = await query<{ mark: unknown }>("SELECT payload->'synthetic_test' AS mark FROM outbox_message WHERE event_type = 'allocation.established' AND payload->>'allocation_id' = $1", [reserve.allocation_id]);
      assert.deepEqual(secondEvent, [{ mark: true }]);
      assert.equal(await count("fee_debt WHERE allocation_id = $1 AND closed_as IS NULL", [reserve.allocation_id]), 2);
      const more = await query<{ amount: string; status: string; synthetic_test: boolean }>(
        "SELECT fee_amount_irr::text AS amount, status, synthetic_test FROM invoice WHERE allocation_id = $1 ORDER BY liable_side", [reserve.allocation_id]);
      assert.deepEqual(more.map((i) => [Number(i.amount), i.synthetic_test, i.status]), [[480, true, "issued"], [480, true, "issued"]]);

      // The end of the journey: the whole quantity is with established transactions, so the competition closes as
      // allocated and opportunity-service follows from the event.
      assert.deepEqual(await query("SELECT outcome FROM competition_opportunity WHERE opportunity_id = $1", [opportunityId]), [{ outcome: "closed_allocated" }]);
      await until("opportunity-service closes the opportunity", async () => (await opportunityState(opportunityId)) === "Closed, allocated");
      // What the release sent must have left the three outboxes and be answered by the consumers before the
      // failures are counted, or a late one would pass.
      const pending = async () => {
        const own = await count("outbox_message WHERE status = 'pending'");
        const others = await Promise.all([contractPool, opportunityPool].map(async (pool) => Number((await pool.query("SELECT count(*)::int AS n FROM outbox_message WHERE status = 'pending'")).rows[0].n)));
        return own + others[0] + others[1];
      };
      await until("the three outboxes are empty", async () => (await pending()) === 0);
      await until("the two inboxes are empty", async () =>
        (await admin.checkQueue(competitionInbox)).messageCount === 0 && (await admin.checkQueue(opportunityInbox)).messageCount === 0);
      await sleep(3000);

      // The events of the run, in the order the broker delivered them: each step after the one it follows.
      const order = (a: string, b: string) => assert.ok(seen.indexOf(a) >= 0 && seen.indexOf(a) < seen.indexOf(b), `${a} before ${b}; seen: ${[...new Set(seen)].join(", ")}`);
      order("opportunity.published", "opportunity.activated");
      order("opportunity.activated", "allocation.established");
      order("allocation.established", "payment.confirmed");
      order("payment.confirmed", "fee.invoice_settlement_changed");
      order("allocation.released", "competition.closed_allocated");
      order("reserve.invited", "competition.closed_allocated");
      for (const type of ["fee.debt_posted", "fee.invoice_issued", "fee.debt_closed"]) assert.ok(seen.includes(type), `${type} was published; seen: ${[...new Set(seen)].join(", ")}`);
      assert.deepEqual(failures, [], "no delivery of this run failed");
      // contract-service's consumer reports a failure only in its log: what it gave up on is in its dead-letter queue.
      // A queue that does not exist closes the channel that asked, so each look has a channel of its own.
      for (const queue of [`${competitionInbox}.dlq`, `${opportunityInbox}.dlq`, "contract.allocations.dlq"]) {
        const look = await connection.createChannel();
        look.on("error", () => undefined);
        const found = await look.checkQueue(queue).then((q: { messageCount: number }) => q.messageCount, () => 0);
        await look.close().catch(() => undefined);
        assert.equal(found, 0, `${queue} holds no message`);
      }
    } finally {
      for (const stop of stops) await stop().catch(() => undefined);
      for (const sender of senders) await sender.close().catch(() => undefined);
      for (const queue of [competitionInbox, `${competitionInbox}.dlq`, parking, opportunityInbox, `${opportunityInbox}.dlq`, "contract.allocations", "contract.allocations.dlq", everything]) {
        await admin.deleteQueue(queue).catch(() => undefined);
      }
      await connection.close().catch(() => undefined);
    }
  } finally {
    setPartyTestStandingPort(null);
    setContractTestStandingPort(null);
    setInvoiceReadPort(null);
    setPaymentRecordSource(null);
    for (const [name, value] of SAVED) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});
