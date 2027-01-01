import { randomUUID } from "crypto";
import { CONSUMER_DRAIN_MS, keepConsumer } from "@hamsu/shared";
import { runAutoBidCheck } from "./competition/autobid";
import {
  ALLOCATION_RESUME_JOB, END_JOB, RESERVATION_JOB, runAllocationResume, runCompetitionEnd,
} from "./competition/closure";
import { REVIEW_LIMIT_JOB, runReviewLimit } from "./competition/confirmation-review";
import { ESTABLISHMENT_JOB, runEstablishment, runReservationExpiry } from "./competition/result-confirmation";
import { eventHandlers, heldPaymentEvents, PAYMENT_EVENT_KEYS } from "./competition/events";
import { AUTOBID_JOB } from "./competition/offers";
import { startPartyRestrictionWorkers } from "./competition/party-restriction-worker";
import { outboxSender, startConsumer } from "./infra/amqp";
import { runDueJobs, type JobHandler } from "./infra/jobs";
import { CONFIG_PUBLISHED, CONSUMER_SERVICE, evaluateStaleness, onConfigPublished, reconcileSeconds, SYNC_ALERT_SCHEMA_VERSION, syncAlertPayload, synchronizeConfig } from "./infra/config-sync";
import { enqueueEvent } from "./infra/outbox";

import { INBOX } from "./competition/dead-letter-replay";

/** Outbox rows need an aggregate; synchronization alerts belong to the service, not to a business record. */
const SYNC_ALERT_AGGREGATE = "00000000-0000-4000-8000-000000000157";

export const JOB_HANDLERS: Record<string, JobHandler> = {
  [AUTOBID_JOB]: (job, worker) => runAutoBidCheck(job, worker),
  [END_JOB]: (job, worker) => runCompetitionEnd(job, worker),
  [RESERVATION_JOB]: (job, worker) => runReservationExpiry(job, worker),
  [ESTABLISHMENT_JOB]: (job, worker) => runEstablishment(job, worker),
  [ALLOCATION_RESUME_JOB]: (job, worker) => runAllocationResume(job, worker),
  [REVIEW_LIMIT_JOB]: (job, worker) => runReviewLimit(job, worker),
};

function log(event: string, extra: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ service: "competition-service", event, ...extra }));
}

/** Repeats `tick` with a pause; one tick never overlaps the next. */
function loop(name: string, pauseMs: number, tick: () => Promise<unknown>): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;
  const run = async () => {
    if (stopped) return;
    try {
      await tick();
    } catch (err) {
      log("worker_error", { worker: name, error: String((err as Error).message || err).slice(0, 300) });
    }
    if (!stopped) timer = setTimeout(run, pauseMs);
  };
  timer = setTimeout(run, pauseMs);
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}

/**
 * Background work of the service: leased jobs (D-082), the outbox publisher and the event
 * consumer (D-065). Leases and row locks keep each job and each outbox row with one worker
 * at a time, and one sender at a time sends the outbox, so events leave in their order. The
 * consumer keeps order only alone on its queue, so the service runs as one instance (runbook 3.4).
 */
export async function startWorkers(): Promise<() => Promise<void>> {
  const workerId = `competition-${randomUUID()}`;
  const pollMs = Number(process.env.WORKER_POLL_MS || 500);
  const leaseSeconds = Number(process.env.JOB_LEASE_SECONDS || 60);
  const retrySeconds = Number(process.env.JOB_RETRY_SECONDS || 5);
  const stops: Array<() => void | Promise<void>> = [];

  stops.push(loop("jobs", pollMs, () => runDueJobs(workerId, JOB_HANDLERS, leaseSeconds, retrySeconds)));

  // A pass that could not send an event closes its connection; a later pass opens a new one, after a
  // wait that grows to 30 s while the failures last.
  const sender = outboxSender(`${INBOX} sender`, { pollMs });
  stops.push(loop("outbox", pollMs, sender.tick));
  stops.push(sender.close);

  // One consumer connection, started again when it is gone; the stop waits for an attempt in progress.
  stops.push(keepConsumer(
    (onClosed, signal) => {
      // Read once per connection: the payment events are applied only while their switch is on, and held otherwise.
      const handlers = eventHandlers();
      return startConsumer({
        queue: INBOX,
        signal,
        connectionName: `${INBOX} consumer`,
        bindings: [...Object.keys(handlers), CONFIG_PUBLISHED],
        handlers: { ...handlers, [CONFIG_PUBLISHED]: onConfigPublished },
        held: heldPaymentEvents(INBOX),
        // Idempotent by payment_confirmation_id and withdrawal_id in PostgreSQL (volume-ledger.ts).
        appliedByOwnRecord: PAYMENT_EVENT_KEYS,
        onUnhandled: (message) => log("event_without_handler", message),
        onClosed: () => {
          log("event_consumer_closed");
          onClosed();
        },
        onFailure: (failure) => log("event_delivery_failed", failure),
        // A stop waits for the event being applied, takes no further one, and leaves an unfinished one to be delivered again.
        drainMs: CONSUMER_DRAIN_MS,
        onDrainTimeout: (state) => log("event_drain_timeout", state),
        maxDeliveries: Number(process.env.EVENT_MAX_DELIVERIES || 10),
      });
    },
    (err) => log("worker_error", { worker: "consumer", error: String(err.message).slice(0, 300) }),
  ));

  // Configuration (Decisions D-104, D-116, D-153): synchronize on start, then reconcile on the
  // interval (60 s, Decision D-157) so a missed `config.published` event is recovered.
  const everySeconds = reconcileSeconds();
  let synchronized: boolean | null = null;
  const syncTick = async () => {
    const outcome = await synchronizeConfig();
    if (outcome.ok) {
      // Nothing published is not a synchronization (D-157): it is logged as what it is, once.
      const done = outcome.result !== "nothing_published";
      if (!done && synchronized !== false) log("config_nothing_published", { versionNo: outcome.versionNo });
      if (done && (outcome.result === "applied" || !synchronized)) log("config_synchronized", { versionNo: outcome.versionNo, result: outcome.result });
      synchronized = done ? true : false;
    } else {
      synchronized = false;
      log("config_sync_failed", { code: outcome.code });
    }
    // Decision D-157: alert at 300 s, block at 900 s, announce recovery. The event is the alert;
    // the log line is for operators reading the service output.
    const alerts = await evaluateStaleness((db, alert) => enqueueEvent(db, {
      eventType: alert.event,
      aggregateId: SYNC_ALERT_AGGREGATE,
      actorId: "system",
      schemaVersion: SYNC_ALERT_SCHEMA_VERSION,
      payload: syncAlertPayload(alert),
    }).then(() => undefined));
    for (const alert of alerts) log("config_sync_alert", { alert: alert.event, ageSeconds: alert.ageSeconds, appliedVersionNo: alert.appliedVersionNo, incidentStartedAt: alert.incidentStartedAt });
  };
  await syncTick().catch((err) => log("worker_error", { worker: "config-sync", error: String(err.message).slice(0, 300) }));
  stops.push(loop("config-sync", everySeconds * 1000, syncTick));

  // The copy of identity's party restrictions: its own queue and its own comparison, closed unless
  // PARTY_RESTRICTION_SYNC_ENABLED is "true". It has no consequence by itself.
  stops.push(startPartyRestrictionWorkers());

  log("workers_started", { workerId });
  return async () => {
    for (const stop of stops) await stop();
  };
}
