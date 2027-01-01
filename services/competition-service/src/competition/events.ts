import { knownRuleVersion } from "@hamsu/shared";
import type { PoolClient } from "pg";
import { parseDecimal } from "../domain/decimal";
import { paymentEventsEnabled } from "../infra/financial-switches";
import { query, withTransaction } from "../infra/db";
import { cancelPendingJobs, scheduleJob } from "../infra/jobs";
import type { EventHandler } from "../infra/amqp";
import { enqueueEvent, type Envelope } from "../infra/outbox";
import { AUTOBID_JOB, stopInstructions } from "./offers";
import { END_JOB } from "./closure";
import { freezeCompetitionsOf } from "./freeze";
import { partyRestrictionState, partyRestrictionSyncEnabled } from "./party-restriction";
import { bumpLock, lockCompetition, lockOrganizers } from "./store";
import { onPaymentConfirmationWithdrawn, onPaymentConfirmed } from "./volume-ledger";

function text(payload: Record<string, unknown>, key: string): string {
  const value = payload[key];
  if (typeof value !== "string" || !value) throw new Error(`Event payload field ${key} is missing`);
  return value;
}

/** Display-only text copied for labelling; absent or blank stays NULL and never blocks the event. */
function label(payload: Record<string, unknown>, key: string): string | null {
  const value = payload[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function decimal(payload: Record<string, unknown>, key: string, optional = false): string | null {
  const value = payload[key];
  if (value === null || value === undefined) {
    if (optional) return null;
    throw new Error(`Event payload field ${key} is missing`);
  }
  const parsed = parseDecimal(String(value));
  if (!parsed || !parsed.isPositive()) throw new Error(`Event payload field ${key} is not a positive decimal`);
  return parsed.toDecimal();
}

function boundFeeConditions(value: unknown): [string | null, string | null] {
  const conditions = value as { configVersionId?: unknown } | null;
  if (!conditions || typeof conditions !== "object" || typeof conditions.configVersionId !== "string") return [null, null];
  return [JSON.stringify(conditions), conditions.configVersionId];
}

/**
 * The publication and the cancellation of one opportunity never run at the same time, also when the
 * competition does not exist yet and so has no lock row: without this, a cancellation could find no
 * competition while the publication that creates it had not committed, and each would miss the other.
 */
async function lockPublicationOrder(db: PoolClient, opportunityId: string): Promise<void> {
  await query("SELECT pg_advisory_xact_lock(hashtext('opportunity_publication:' || $1))", [opportunityId], db);
}

/**
 * Builds the competition-local copy of a published opportunity (architecture.md §2.8).
 * competition-service never reads PG-opportunity (Decision D-061); everything it enforces
 * comes from this event. Repeated delivery changes nothing. When the cancellation of the opportunity
 * arrived first, the competition is created as cancelled (TD-006).
 */
export const onOpportunityPublished: EventHandler = async (envelope: Envelope) => {
  const p = envelope.payload;
  const opportunityId = text(p, "opportunity_id");
  // Rules this service does not know cannot be enforced by it: the event is refused and stays with the broker.
  if (!knownRuleVersion(text(p, "rule_version"))) throw new Error("The competition rule version is not known to this service");
  await withTransaction(async (db) => {
    await lockPublicationOrder(db, opportunityId);
    await query(
      `INSERT INTO competition_lock (opportunity_id, lock_version, updated_at)
       VALUES ($1, 0, clock_timestamp()) ON CONFLICT (opportunity_id) DO NOTHING`,
      [opportunityId],
      db,
    );
    const inserted = await query(
      `INSERT INTO competition_opportunity
         (opportunity_id, organizer_party_id, competition_mode, divisible, transaction_currency, base_price, price_step,
          max_price_step, qcap, qmin, quantity_step, price_weight, quantity_weight, min_allocation_quantity,
          min_total_allocation, max_winner_count, full_completion_required, automatic_extension_enabled, is_remainder,
          start_time, end_time, withdrawal_deadline, rule_version, phase, source_event_id, created_at, updated_at,
          title, price_unit, quantity_unit, participant_compliance_required, fee_conditions, fee_config_version_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23,
               'open', $24, clock_timestamp(), clock_timestamp(), $25, $26, $27, $28, $29::jsonb, $30::uuid)
       ON CONFLICT (opportunity_id) DO NOTHING
       RETURNING opportunity_id`,
      [
        opportunityId,
        text(p, "organizer_party_id"),
        text(p, "competition_mode"),
        p.divisible === true,
        text(p, "transaction_currency"),
        decimal(p, "base_price"),
        decimal(p, "price_step"),
        decimal(p, "max_price_step", true),
        decimal(p, "qcap"),
        decimal(p, "qmin"),
        decimal(p, "quantity_step"),
        decimal(p, "price_weight"),
        decimal(p, "quantity_weight"),
        decimal(p, "min_allocation_quantity", true),
        decimal(p, "min_total_allocation", true),
        p.max_winner_count ?? null,
        p.full_completion_required === true,
        p.automatic_extension_enabled === true,
        p.is_remainder === true,
        text(p, "start_time"),
        text(p, "end_time"),
        p.withdrawal_deadline ?? null,
        text(p, "rule_version"),
        envelope.event_id,
        label(p, "title"),
        label(p, "price_unit"),
        label(p, "quantity_unit"),
        // Absent on events published before Decision D-148: nothing is asked of participants.
        p.participant_compliance_required === true,
        // Decision D-155: bound at publication. An event without them leaves the allocation held.
        ...boundFeeConditions(p.fee_conditions),
      ],
      db,
    );
    if (inserted.length === 1) {
      // A cancellation that arrived first (TD-006): the competition exists from its first moment as cancelled.
      // No offer can exist, so nobody is named and no job is scheduled.
      const ahead = await query(
        "UPDATE opportunity_cancellation_ahead SET applied_at = clock_timestamp() WHERE opportunity_id = $1 AND applied_at IS NULL RETURNING opportunity_id",
        [opportunityId], db,
      );
      if (ahead.length === 1) {
        await query(
          "UPDATE competition_opportunity SET phase = 'cancelled', closed_at = clock_timestamp(), updated_at = clock_timestamp() WHERE opportunity_id = $1",
          [opportunityId], db,
        );
        await bumpLock(db, opportunityId);
        console.log(JSON.stringify({ service: "competition-service", event: "publication_applied_as_cancelled", opportunityId }));
        return;
      }
      // The scheduled end is the actual end (Decision D-025).
      await scheduleJob(db, { jobType: END_JOB, aggregateId: opportunityId, runAt: text(p, "end_time") });
    }
  });
};

/**
 * Activation binds the rule version in force at the start (Decision D-069) and opens admission
 * (TD-014): offers and automatic bids are taken only once this event has been applied. The parameters
 * themselves were fixed at publication and are not rewritten here.
 *
 * An activation dated at or after the end changes nothing. One dated before the end that arrives
 * after the end job has passed is applied and the end job is scheduled again, so the competition
 * closes in the ordinary way instead of staying open while opportunity-service holds it Active.
 * Repeated delivery changes nothing.
 */
export const onOpportunityActivated: EventHandler = async (envelope) => {
  const opportunityId = text(envelope.payload, "opportunity_id");
  const ruleVersion = text(envelope.payload, "rule_version");
  // Rules this service does not know cannot be applied by it: the event is refused and stays with the broker.
  if (!knownRuleVersion(ruleVersion)) throw new Error("The competition rule version is not known to this service");
  const activatedMs = Date.parse(text(envelope.payload, "activated_at"));
  if (!Number.isFinite(activatedMs)) throw new Error("Event payload field activated_at is not a time");
  await withTransaction(async (db) => {
    // While the copy of restrictions is kept, the organizer's lock comes before the competition's,
    // as it does where a restriction is recorded: the activation and a revocation of the same
    // organizer then run one after the other. The organizer of a competition never changes, so it is
    // read without a lock.
    if (partyRestrictionSyncEnabled()) {
      const known = await query<{ organizer_party_id: string }>(
        "SELECT organizer_party_id FROM competition_opportunity WHERE opportunity_id = $1", [opportunityId], db);
      if (known.length === 1) await lockOrganizers(db, [known[0].organizer_party_id]);
    }
    if (!(await lockCompetition(db, opportunityId))) throw new Error("Competition is not known yet");
    const activated = await query<{ end_time: Date }>(
      `UPDATE competition_opportunity SET rule_version = $2, activated_at = $3, updated_at = clock_timestamp()
        WHERE opportunity_id = $1 AND phase = 'open' AND activated_at IS NULL AND $3::timestamptz < end_time
        RETURNING end_time`,
      [opportunityId, ruleVersion, new Date(activatedMs).toISOString()],
      db,
    );
    if (activated.length === 0) {
      const state = (await query<{ phase: string; activated_at: Date | null }>(
        "SELECT phase, activated_at FROM competition_opportunity WHERE opportunity_id = $1", [opportunityId], db,
      ))[0];
      // Open and still unactivated here means the activation is dated at or after the end: it is not applied.
      if (state?.phase === "open" && !state.activated_at) {
        console.log(JSON.stringify({ service: "competition-service", event: "activation_not_before_end_ignored", opportunityId, activatedAt: new Date(activatedMs).toISOString() }));
      }
      return;
    }
    // The end job may have passed already without closing anything. One pending end job is enough.
    const pending = await query(
      "SELECT 1 FROM scheduled_job WHERE job_type = $1 AND aggregate_id = $2 AND status IN ('pending', 'leased') LIMIT 1", [END_JOB, opportunityId], db,
    );
    if (pending.length === 0) await scheduleJob(db, { jobType: END_JOB, aggregateId: opportunityId, runAt: activated[0].end_time });
    // A competition that becomes active while its organizer is known to be revoked is frozen from its
    // first moment (D-238 item 3). While the copy is unknown nothing is frozen on an old record: the
    // comparison that makes it known freezes what has to be frozen.
    if (partyRestrictionSyncEnabled()) {
      const organizer = (await query<{ organizer_party_id: string }>(
        "SELECT organizer_party_id FROM competition_opportunity WHERE opportunity_id = $1", [opportunityId], db,
      ))[0].organizer_party_id;
      if ((await partyRestrictionState(organizer, db)).state === "known") await freezeCompetitionsOf(db, [organizer]);
    }
  });
};

/** TD-036: the most parties one `competition.cancellation_recipients` event names. */
export const CANCELLATION_RECIPIENTS_PAGE = 500;

/**
 * Names the participants of a cancelled competition (D-024, TD-036): the parties that held an
 * effective offer when the cancellation was applied, in pages. A withdrawn or invalidated offer
 * names nobody, and a competition without offers produces no event. The organizer is not in
 * the list: `opportunity.cancelled` names that party already.
 */
export async function announceCancellationRecipients(
  db: PoolClient, opportunityId: string, cancelledAt: string, pageSize = CANCELLATION_RECIPIENTS_PAGE,
): Promise<number> {
  const parties = (await query<{ participant_party_id: string }>(
    "SELECT participant_party_id FROM offer WHERE opportunity_id = $1 AND status = 'active' ORDER BY participant_party_id",
    [opportunityId],
    db,
  )).map((row) => row.participant_party_id);
  const pageCount = Math.ceil(parties.length / pageSize);
  for (let page = 1; page <= pageCount; page += 1) {
    await enqueueEvent(db, {
      eventType: "competition.cancellation_recipients",
      aggregateId: opportunityId,
      actorId: "system",
      payload: {
        opportunity_id: opportunityId, cancelled_at: cancelledAt, page, page_count: pageCount,
        participant_party_ids: parties.slice((page - 1) * pageSize, page * pageSize),
      },
    });
  }
  return pageCount;
}

/** Cancellation stops the competition; offer history stays as evidence. */
export const onOpportunityCancelled: EventHandler = async (envelope) => {
  const opportunityId = text(envelope.payload, "opportunity_id");
  await withTransaction(async (db) => {
    await lockPublicationOrder(db, opportunityId);
    // opportunity-service cancels only what it has published, so an unknown competition means that the
    // publication has not been applied yet: it was dead-lettered, was sent before this queue existed, or was
    // overtaken. The cancellation is kept (TD-006) and acknowledged; the publication that arrives later creates
    // the competition as cancelled. Refusing it, as before, left nothing behind once it was dead-lettered, and a
    // publication replayed alone then opened a competition for a cancelled opportunity.
    if (!(await lockCompetition(db, opportunityId))) {
      const kept = await query(
        `INSERT INTO opportunity_cancellation_ahead (opportunity_id, source_event_id, event_time) VALUES ($1, $2, $3)
         ON CONFLICT (opportunity_id) DO NOTHING RETURNING opportunity_id`,
        [opportunityId, envelope.event_id, envelope.timestamp], db,
      );
      if (kept.length === 1) console.log(JSON.stringify({ service: "competition-service", event: "cancellation_kept_ahead_of_publication", opportunityId }));
      return;
    }
    const activated = await query<{ end_time: Date }>(
      `UPDATE competition_opportunity SET rule_version = $2, activated_at = $3, updated_at = clock_timestamp()
        WHERE opportunity_id = $1 AND phase = 'open' AND activated_at IS NULL AND $3::timestamptz < end_time
        RETURNING end_time`,
      [opportunityId, ruleVersion, new Date(activatedMs).toISOString()],
      db,
    );
    if (activated.length === 0) {
      const state = (await query<{ phase: string; activated_at: Date | null }>(
        "SELECT phase, activated_at FROM competition_opportunity WHERE opportunity_id = $1", [opportunityId], db,
      ))[0];
      // Open and still unactivated here means the activation is dated at or after the end: it is not applied.
      if (state?.phase === "open" && !state.activated_at) {
        console.log(JSON.stringify({ service: "competition-service", event: "activation_not_before_end_ignored", opportunityId, activatedAt: new Date(activatedMs).toISOString() }));
      }
      return;
    }
    // The end job may have passed already without closing anything. One pending end job is enough.
    const pending = await query(
      "SELECT 1 FROM scheduled_job WHERE job_type = $1 AND aggregate_id = $2 AND status IN ('pending', 'leased') LIMIT 1", [END_JOB, opportunityId], db,
    );
    if (pending.length === 0) await scheduleJob(db, { jobType: END_JOB, aggregateId: opportunityId, runAt: activated[0].end_time });
    // A competition that becomes active while its organizer is known to be revoked is frozen from its
    // first moment (D-238 item 3). While the copy is unknown nothing is frozen on an old record: the
    // comparison that makes it known freezes what has to be frozen.
    if (partyRestrictionSyncEnabled()) {
      const organizer = (await query<{ organizer_party_id: string }>(
        "SELECT organizer_party_id FROM competition_opportunity WHERE opportunity_id = $1", [opportunityId], db,
      ))[0].organizer_party_id;
      if ((await partyRestrictionState(organizer, db)).state === "known") await freezeCompetitionsOf(db, [organizer]);
    }
  });
};

/** TD-036: the most parties one `competition.cancellation_recipients` event names. */
export const CANCELLATION_RECIPIENTS_PAGE = 500;

/**
 * Names the participants of a cancelled competition (D-024, TD-036): the parties that held an
 * effective offer when the cancellation was applied, in pages. A withdrawn or invalidated offer
 * names nobody, and a competition without offers produces no event. The organizer is not in
 * the list: `opportunity.cancelled` names that party already.
 */
export async function announceCancellationRecipients(
  db: PoolClient, opportunityId: string, cancelledAt: string, pageSize = CANCELLATION_RECIPIENTS_PAGE,
): Promise<number> {
  const parties = (await query<{ participant_party_id: string }>(
    "SELECT participant_party_id FROM offer WHERE opportunity_id = $1 AND status = 'active' ORDER BY participant_party_id",
    [opportunityId],
    db,
  )).map((row) => row.participant_party_id);
  const pageCount = Math.ceil(parties.length / pageSize);
  for (let page = 1; page <= pageCount; page += 1) {
    await enqueueEvent(db, {
      eventType: "competition.cancellation_recipients",
      aggregateId: opportunityId,
      actorId: "system",
      payload: {
        opportunity_id: opportunityId, cancelled_at: cancelledAt, page, page_count: pageCount,
        participant_party_ids: parties.slice((page - 1) * pageSize, page * pageSize),
      },
    });
  }
  return pageCount;
}

/** Cancellation stops the competition; offer history stays as evidence. */
export const onOpportunityCancelled: EventHandler = async (envelope) => {
  const opportunityId = text(envelope.payload, "opportunity_id");
  await withTransaction(async (db) => {
    // opportunity-service cancels only what it has published, so an unknown competition means that the
    // publication has not been applied yet. Acknowledging the cancellation here would lose it, and the
    // publication would then open the competition. It is refused instead, like an early activation, and
    // after the delivery limit it is dead-lettered, not dropped. Redelivery does not bring the publication.
    // With one sender the outbox sends in order and the queue keeps order, so this happens when the
    // publication was itself dead-lettered, was sent before this queue existed, or, with two senders at
    // once, was overtaken. Limit: nothing stores the early cancellation, so a publication replayed
    // alone from the dead-letter queue would open a cancelled competition (operations-runbooks.md section 3.4).
    if (!(await lockCompetition(db, opportunityId))) throw new Error("Competition is not known yet");
    const changed = await query<{ closed_at: Date }>(
      `UPDATE competition_opportunity SET phase = 'cancelled', closed_at = clock_timestamp(), updated_at = clock_timestamp()
        WHERE opportunity_id = $1 AND phase = 'open' RETURNING closed_at`,
      [opportunityId],
      db,
    );
    if (changed.length === 0) return;
    // In the transaction of the cancellation, so a repeated delivery names nobody twice.
    await announceCancellationRecipients(db, opportunityId, changed[0].closed_at.toISOString());
    await stopInstructions(db, opportunityId, null, "stopped", "opportunity_cancelled");
    await cancelPendingJobs(db, END_JOB, opportunityId);
    await cancelPendingJobs(db, AUTOBID_JOB, opportunityId);
    await bumpLock(db, opportunityId);
  });
};

/**
 * Keeps the latest compliance answer of one participant (Decision D-148). Events may arrive
 * out of order or twice; only a newer event changes the row.
 */
export const onParticipantComplianceChanged: EventHandler = async (envelope) => {
  const p = envelope.payload;
  if (typeof p.complete !== "boolean") throw new Error("Event payload field complete is missing");
  await query(
    `INSERT INTO participant_compliance (opportunity_id, party_id, complete, event_time, source_event_id)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (opportunity_id, party_id) DO UPDATE
       SET complete = EXCLUDED.complete, event_time = EXCLUDED.event_time, source_event_id = EXCLUDED.source_event_id,
           updated_at = clock_timestamp()
     WHERE participant_compliance.event_time < EXCLUDED.event_time`,
    [text(p, "opportunity_id"), text(p, "party_id"), p.complete, envelope.timestamp, envelope.event_id],
  );
};

const MARKET_HANDLERS: Record<string, EventHandler> = {
  "opportunity.participant_compliance_changed": onParticipantComplianceChanged,
  "opportunity.published": onOpportunityPublished,
  "opportunity.activated": onOpportunityActivated,
  "opportunity.cancelled": onOpportunityCancelled,
};

/** Defence in depth: a payment handler taken while the switch was on does not apply an event after it went off. */
const whenEnabled = (handler: EventHandler): EventHandler => async (envelope) => {
  if (!paymentEventsEnabled()) throw new Error("Payment events are not enabled");
  await handler(envelope);
};
const PAYMENT_HANDLERS: Record<string, EventHandler> = {
  "payment.confirmed": whenEnabled(onPaymentConfirmed),
  "payment.confirmation_withdrawn": whenEnabled(onPaymentConfirmationWithdrawn),
};
/** The two events that are held in the parking queue, never applied and never dropped, while their switch is off. */
export const PAYMENT_EVENT_KEYS = Object.keys(PAYMENT_HANDLERS);

/**
 * The events this service applies now. The two payment events are in it only while their
 * switch is on (`financial-switches.ts`); while it is off the consumer holds them (`amqp.ts`).
 */
export function eventHandlers(): Record<string, EventHandler> {
  return paymentEventsEnabled() ? { ...MARKET_HANDLERS, ...PAYMENT_HANDLERS } : { ...MARKET_HANDLERS };
}

/** What the consumer is told about held events, read once per connection. */
export function heldPaymentEvents(inbox: string): { keys: string[]; queue: string; apply: boolean } {
  return { keys: PAYMENT_EVENT_KEYS, queue: `${inbox}.payment-held`, apply: paymentEventsEnabled() };
}
