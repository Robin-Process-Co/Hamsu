import { randomUUID } from "crypto";
import { RESERVATION_JOB } from "../../src/competition/closure";
import { onOpportunityActivated, onOpportunityPublished } from "../../src/competition/events";
import { confirmAsOrganizer, confirmAsParticipant, requestOrganizerCode, requestParticipantCode, runReservationExpiry } from "../../src/competition/result-confirmation";
import type { Clock, ClockFn } from "../../src/competition/store";
import { query, withTransaction, type Db } from "../../src/infra/db";
import { badRequest, unavailable } from "../../src/infra/errors";
import { setPartyStandingPort } from "../../src/infra/party-standing-port";
import { setResultConfirmationPort, type ResultConfirmationPort, type Verified } from "../../src/infra/result-confirmation-port";
import { setIdentityPort, type Actor, type IdentityPort } from "../../src/infra/identity";
import type { Job } from "../../src/infra/jobs";

export const START = Date.parse("2027-01-01T10:00:00.000Z");
export const END = Date.parse("2027-01-01T11:00:00.000Z");

export const at = (ms: number): ClockFn => async (): Promise<Clock> => ({ ms: BigInt(ms), iso: new Date(ms).toISOString() });

/** Accounts created by `actor()`, and whether identity currently lets each one take part. */
const accounts = new Map<string, { partyId: string | null; allowed: boolean; verified: boolean; reason?: string }>();
export const actor = (partyId: string = randomUUID()): Actor => {
  const made: Actor = { accountId: randomUUID(), partyId, correlationId: null };
  accounts.set(made.accountId, { partyId, allowed: true, verified: true });
  return made;
};
/** Changes what the identity double answers for one account; `null` makes identity unreachable for it. */
export const setEligible = (who: Actor, allowed: boolean | null): void => {
  if (allowed === null) accounts.delete(who.accountId);
  else accounts.set(who.accountId, { partyId: who.partyId, allowed, verified: accounts.get(who.accountId)?.verified ?? true });
};
/** Whether identity answers this account as verified for its party (the hold of TD-049). */
/** The party identity answers this account as acting for (a replaced representative acts for another, or none). */
export const setActingParty = (who: Actor, partyId: string | null, reason?: string): void => {
  accounts.set(who.accountId, { partyId, reason, allowed: accounts.get(who.accountId)?.allowed ?? true, verified: accounts.get(who.accountId)?.verified ?? true });
};
export const setVerified = (who: Actor, verified: boolean): void => {
  accounts.set(who.accountId, { partyId: who.partyId, allowed: accounts.get(who.accountId)?.allowed ?? true, verified });
};
const directIdentity: IdentityPort = {
  async resolveSession() { throw new Error("no session in direct tests"); },
  async participationContext(userAccountId) {
    const found = accounts.get(userAccountId);
    if (!found) throw new Error("identity unavailable");
    const decision = { allowed: found.allowed, reasons: found.reason ? [found.reason] : [] };
    return { partyId: found.partyId, partyType: "legal_entity", verified: found.verified, organizer: decision, participant: decision };
  },
  async sessionCsrfToken() { throw new Error("no session in direct tests"); },
};

/**
 * Every test file is loaded before the first test runs, so a double installed at load time is
 * replaced by whichever file loads last. Each reset installs the direct double again; the HTTP
 * tests install their own after their reset.
 */
/** Identity's answer about a party itself: clear unless a reason is set; `null` makes it unreadable. */
const standings = new Map<string, string | string[] | null>();
export const setPartyStanding = (partyId: string, reason: string | string[] | null | undefined): void => {
  if (reason === undefined) standings.delete(partyId);
  else standings.set(partyId, reason);
};

/** The code the identity double accepts. */
export const TEST_CODE = "246810";
/**
 * Stands in for identity-service's code routes (trading-party-identity.md §4.4): one open code per
 * confirmation, one verification per confirmation for good, `close` ends the open code.
 */
export const confirmationDouble = {
  /** The time identity states as `verified_at`. */
  nowMs: null as number | null,
  down: false,
  /** The feature switch: closed means no code can be asked for and no window runs. */
  closed: false,
  verified: new Map<string, Verified>(),
  open: new Map<string, string>(),
  port: null as unknown as ResultConfirmationPort,
};
confirmationDouble.port = {
  enabled: () => !confirmationDouble.closed,
  async issue(input) {
    if (confirmationDouble.down) throw unavailable("CONFIRMATION_NOT_AVAILABLE", "down");
    const known = confirmationDouble.verified.get(input.confirmationId);
    if (known) return { kind: "verified", verified: known };
    const requestId = randomUUID();
    confirmationDouble.open.set(input.confirmationId, requestId);
    return { kind: "code", requestId, sendOutcome: "accepted", expiresAt: null, resendAvailableAt: null, attemptsLeft: 5 };
  },
  async check(input) {
    if (confirmationDouble.down) throw unavailable("CONFIRMATION_NOT_AVAILABLE", "down");
    const known = confirmationDouble.verified.get(input.confirmationId);
    if (known) return known;
    if (confirmationDouble.open.get(input.confirmationId) !== input.requestId || input.code !== TEST_CODE) {
      throw badRequest("CONFIRMATION_CODE_INVALID", "The confirmation was refused");
    }
    const verified: Verified = {
      verifiedAt: new Date(confirmationDouble.nowMs ?? Date.now()).toISOString(), authorityId: null, evidenceId: randomUUID(), accountId: input.accountId,
    };
    confirmationDouble.verified.set(input.confirmationId, verified);
    confirmationDouble.open.delete(input.confirmationId);
    return verified;
  },
  async close(input) {
    if (confirmationDouble.down) throw unavailable("CONFIRMATION_NOT_AVAILABLE", "down");
    confirmationDouble.open.delete(input.confirmationId);
    return confirmationDouble.verified.get(input.confirmationId) ?? null;
  },
};

/** The selected participant asks for a code and confirms with it at `ms` (Decision D-291). */
export async function confirmAsWinner(bidder: Actor, opportunityId: string, allocationId: string, ms: number) {
  confirmationDouble.nowMs = ms;
  const issued = (await requestParticipantCode(bidder, opportunityId, allocationId, at(ms))) as { requestId: string };
  return confirmAsParticipant(bidder, opportunityId, allocationId, { requestId: issued.requestId, code: TEST_CODE }, at(ms));
}

/**
 * Both sides confirm every open allocation of a competition at `ms` (Decision D-291): each is established
 * there, with its debts and, while invoice issuance is enabled, its invoices (D-326). The winners confirm
 * first, in rank order; the organizer's confirmation of the set establishes them.
 */
export async function establishAll(opportunityId: string, ms: number): Promise<void> {
  const open = await query<{ allocation_id: string; participant_party_id: string }>(
    "SELECT allocation_id, participant_party_id FROM allocation WHERE opportunity_id = $1 AND status = 'provisional' ORDER BY rank_at_selection, created_at",
    [opportunityId],
  );
  for (const row of open) await confirmAsWinner(actor(row.participant_party_id), opportunityId, row.allocation_id, ms);
  await confirmSetAsOrganizer(opportunityId, ms);
}

const organizers = new Map<string, Actor>();
/** One account that acts for the organizer of a competition. */
export async function organizerActor(opportunityId: string): Promise<Actor> {
  const rows = await query<{ organizer_party_id: string }>("SELECT organizer_party_id FROM competition_opportunity WHERE opportunity_id = $1", [opportunityId]);
  const partyId = rows[0].organizer_party_id;
  if (!organizers.has(partyId)) organizers.set(partyId, actor(partyId));
  return organizers.get(partyId)!;
}

/** The organizer asks for a code for the open set and confirms it at `ms` (Decision D-291). */
export async function confirmSetAsOrganizer(opportunityId: string, ms: number) {
  confirmationDouble.nowMs = ms;
  const who = await organizerActor(opportunityId);
  const issued = (await requestOrganizerCode(who, opportunityId, at(ms))) as { setId: string; setVersion: number; requestId: string };
  return confirmAsOrganizer(who, opportunityId, { setId: issued.setId, setVersion: issued.setVersion, requestId: issued.requestId, code: TEST_CODE }, at(ms));
}

export async function resetDb(): Promise<void> {
  setIdentityPort(directIdentity);
  confirmationDouble.nowMs = null;
  confirmationDouble.down = false;
  confirmationDouble.closed = false;
  confirmationDouble.verified.clear();
  confirmationDouble.open.clear();
  setResultConfirmationPort(confirmationDouble.port);
  standings.clear();
  setPartyStandingPort({
    async standing(partyId) {
      if (!standings.has(partyId)) return { standing: "clear" };
      const reason = standings.get(partyId);
      if (reason === null || reason === undefined) throw new Error("unreadable");
      return { standing: "held", reasons: Array.isArray(reason) ? reason : [reason] };
    },
  });
  // Financial tables refuse TRUNCATE (V11). Only the test database is emptied, by its superuser,
  // with triggers set aside for this one transaction.
  await withTransaction(async (db) => {
    await db.query("SET LOCAL session_replication_role = replica");
    await db.query(
    `TRUNCATE result_confirmation, result_confirmation_set_member, result_confirmation_set, fee_debt_revision, fee_debt, invoice_obligation_closure, allocation_release_cause, invoice_obligation, invoice_issuance_change, invoice, allocation, ranking_entry, automatic_bid_instruction, offer_submission_rejection,
              offer_version, offer, opportunity_participant_alias, competition_closure_record,
              competition_opportunity, competition_lock, participant_compliance, outbox_message, scheduled_job, config_local_read_model,
              party_volume_entry, invoice_status_transition, volume_correction, invoice_settlement, party_tier_determination, volume_ledger_milestone
     RESTART IDENTITY CASCADE`,
    );
    await db.query("TRUNCATE confirmation_review_step, confirmation_review, fee_account_text_version, opportunity_cancellation_ahead, dead_letter_command_step, dead_letter_command RESTART IDENTITY CASCADE",
    );
  });
  // Decision D-205: the migration leaves issuance disabled. Since D-326 an invoice is issued at the
  // establishment of the transaction, never at selection. The tests of the issuing paths need it
  // enabled; the control itself, and the disabled default, are tested in invoice-issuance.test.ts
  // and in the upgrade verification.
  await query(
    `INSERT INTO invoice_issuance_control (singleton, enabled, changed_at, changed_by) VALUES (TRUE, TRUE, clock_timestamp(), 'test')
     ON CONFLICT (singleton) DO UPDATE SET enabled = TRUE, changed_at = EXCLUDED.changed_at, changed_by = EXCLUDED.changed_by`,
  );
  // The rule of D-337 is in force from the migration's own time; the tests run on supplied clocks, so
  // it is set before all of them here. The marking of earlier items is tested in release-cause.test.ts.
  await query("UPDATE fee_rule_start SET in_force_from = '2000-01-01T00:00:00.000Z' WHERE rule = 'no_fee_before_disclosure'");
  await query("ALTER SEQUENCE offer_registration_seq RESTART WITH 1000");
  await query("ALTER SEQUENCE autobid_queue_entry_seq RESTART WITH 1");
  await query("UPDATE config_sync_state SET last_synced_at = clock_timestamp(), last_error = NULL, stale_alerted_at = NULL, blocked_alerted_at = NULL");
  // A small published minimum so interval tests can use short intervals; D-158 tests publish 60.
  await setConfig({ "autobid.min_interval_seconds": 5 });
  // The documented values of D-323; a suspension needs the limit to open its review case.
  await setConfig({ "result_confirmation.review_limit_hours": 48, "result_confirmation.review_extension_max_hours": 24 });
}

/** Returns the synchronization state to "nothing applied". */
export async function resetConfigSync(): Promise<void> {
  await query("DELETE FROM config_local_read_model");
  await query("UPDATE config_sync_state SET applied_version_no = 0, applied_config_version_id = NULL, last_synced_at = NULL, last_attempt_at = NULL, last_error = NULL, stale_alerted_at = NULL, blocked_alerted_at = NULL");
}

export async function setConfig(values: Record<string, unknown>): Promise<void> {
  for (const [key, value] of Object.entries(values)) {
    await query(
      `INSERT INTO config_local_read_model (setting_key, config_version_id, value, updated_at)
       VALUES ($1, $2, $3::jsonb, clock_timestamp())
       ON CONFLICT (setting_key) DO UPDATE SET value = EXCLUDED.value, config_version_id = EXCLUDED.config_version_id`,
      [key, randomUUID(), JSON.stringify(value)],
    );
  }
}

/** Published configuration competition-service itself reads (Decision D-158). */
export const DEFAULT_CONFIG = {
  "autobid.default_interval_seconds": 120,
  "autobid.min_interval_seconds": 5,
};

export const BOUND_VERSION_ID = "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b";
/** Fee conditions as opportunity-service binds them at publication (Decision D-155). */
export const feeConditions = (extra: Record<string, unknown> = {}) => ({
  tariffModel: "fixed", fixedPercent: "1.0", tieredWindowDays: null, tieredSchedule: null,
  responseDeadlineHours: "24", signatureDeadlineHours: "24", paymentDeadlineHours: "72", configVersionId: BOUND_VERSION_ID,
  boundAt: new Date(START - 3_600_000).toISOString(), ...extra,
});

export type Published = { opportunityId: string; organizerPartyId: string };

/** `opportunity.activated` as opportunity-service states it (TD-014): admission begins only once it is applied. */
export async function activate(opportunityId: string, activatedMs: number = START, ruleVersion = "competition-v1"): Promise<void> {
  await onOpportunityActivated({
    event_id: randomUUID(), event_type: "opportunity.activated", timestamp: new Date().toISOString(), aggregate_id: opportunityId,
    actor_id: "system", anonymous_alias: null, correlation_id: null, schema_version: 1,
    payload: { opportunity_id: opportunityId, rule_version: ruleVersion, activated_at: new Date(activatedMs).toISOString() },
  });
}

/** One `opportunity.published` event, so that a test can deliver the very same event again. */
export function publishedEvent(opportunityId: string, organizerPartyId: string, overrides: Record<string, unknown> = {}) {
  return {
    event_id: randomUUID(),
    event_type: "opportunity.published",
    timestamp: new Date().toISOString(),
    aggregate_id: opportunityId,
    actor_id: "system",
    anonymous_alias: null,
    correlation_id: null,
    schema_version: 1,
    payload: {
      opportunity_id: opportunityId, organizer_party_id: organizerPartyId, competition_mode: "auction",
      divisible: true, transaction_currency: "IRR", base_price: "1000", price_step: "50", max_price_step: null,
      qcap: "100", qmin: "10", quantity_step: "5", price_weight: "70", quantity_weight: "30",
      min_allocation_quantity: null, min_total_allocation: null, max_winner_count: null,
      full_completion_required: false, automatic_extension_enabled: false, is_remainder: false,
      start_time: new Date(START).toISOString(), end_time: new Date(END).toISOString(),
      withdrawal_deadline: null, rule_version: "competition-v1", fee_conditions: feeConditions(), ...overrides,
    },
  };
}

/** A published competition, activated at its start unless `activated` is false. */
export async function publish(overrides: Record<string, unknown> = {}, activated = true): Promise<Published> {
  const opportunityId = randomUUID();
  const organizerPartyId = randomUUID();
  await onOpportunityPublished(publishedEvent(opportunityId, organizerPartyId, overrides));
  if (activated) {
    const start = typeof overrides.start_time === "string" ? Date.parse(overrides.start_time) : START;
    await activate(typeof overrides.opportunity_id === "string" ? overrides.opportunity_id : opportunityId, start, typeof overrides.rule_version === "string" ? overrides.rule_version : "competition-v1");
  }
  return { opportunityId, organizerPartyId };
}

export const offerBody = (opportunityId: string, unitPrice: string, quantity: string, extra: Record<string, unknown> = {}) => ({
  opportunityId, unitPrice, quantity, acceptedRuleVersion: "competition-v1", ...extra,
});

/**
 * The selected participant stays silent; there is no decline (Decision D-322). The organizer confirms
 * the open set at `organizerMs` when given, the allocation's own window ends and it is released.
 */
export async function lapseUnconfirmed(opportunityId: string, allocationId: string, organizerMs?: number): Promise<void> {
  if (organizerMs !== undefined) await confirmSetAsOrganizer(opportunityId, organizerMs);
  const job = await lease(RESERVATION_JOB, opportunityId, "w1", { allocation_id: allocationId });
  await runReservationExpiry(job, "w1", at(Date.parse(String(job.payload.expires_at))));
}

/** Claims one pending job for `workerId` regardless of its due time and returns it. */
export async function lease(jobType: string, aggregateId: string, workerId = "w1", match: Record<string, unknown> = {}): Promise<Job> {
  const rows = await query<{ job_id: string; payload: Record<string, unknown>; run_at: Date; attempt_count: number }>(
    `UPDATE scheduled_job
        SET status = 'leased', lease_owner = $3, lease_expires_at = clock_timestamp() + interval '60 seconds',
            attempt_count = attempt_count + 1
      WHERE job_id = (
        SELECT job_id FROM scheduled_job
         WHERE job_type = $1 AND aggregate_id = $2 AND status = 'pending' AND COALESCE(payload, '{}'::jsonb) @> $4::jsonb
         ORDER BY run_at LIMIT 1)
      RETURNING job_id, payload, run_at, attempt_count`,
    [jobType, aggregateId, workerId, JSON.stringify(match)],
  );
  if (!rows[0]) throw new Error(`no pending ${jobType} job`);
  return {
    jobId: rows[0].job_id, jobType, aggregateId, payload: rows[0].payload ?? {},
    runAt: rows[0].run_at, attemptCount: rows[0].attempt_count,
  };
}

export async function count(sql: string, params: unknown[] = []): Promise<number> {
  const rows = await query<{ n: string }>(`SELECT count(*)::text AS n FROM ${sql}`, params);
  return Number(rows[0].n);
}

export async function events(type: string, aggregateId?: string): Promise<Array<Record<string, unknown>>> {
  const rows = await query<{ payload: Record<string, unknown> }>(
    "SELECT payload FROM outbox_message WHERE event_type = $1 AND ($2::uuid IS NULL OR aggregate_id = $2) ORDER BY created_at",
    [type, aggregateId ?? null],
  );
  return rows.map((r) => r.payload);
}

/** Last number taken in a Solar Hijri year; 0 when the year has no counter row yet. */
export async function counterOf(year: number): Promise<bigint> {
  const rows = await query<{ last_value: string }>("SELECT last_value::text FROM invoice_number_counter WHERE solar_year = $1", [year]);
  return BigInt(rows[0]?.last_value ?? "0");
}

/**
 * Takes the next number the way issuance does, inside the caller's transaction. A number can
 * only be committed together with the invoice that carries it (Decision D-180), so a test that
 * inserts an invoice row directly takes the number and inserts in one transaction.
 */
export async function freshNumber(db: Db, year = 1405): Promise<[number, string]> {
  const rows = await query<{ last_value: string }>(
    `INSERT INTO invoice_number_counter (solar_year, last_value) VALUES ($1, 1)
     ON CONFLICT (solar_year) DO UPDATE SET last_value = invoice_number_counter.last_value + 1 RETURNING last_value::text`, [year], db);
  return [year, rows[0].last_value];
}
