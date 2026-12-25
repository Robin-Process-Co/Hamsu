import { randomUUID } from "crypto";
import { runAutoBidCheck } from "./competition/autobid";
import {
  ALLOCATION_RESUME_JOB, END_JOB, RESERVATION_JOB, runAllocationResume, runCompetitionEnd, runReservationExpiry,
} from "./competition/closure";
import { EVENT_BINDINGS, EVENT_HANDLERS } from "./competition/events";
import { AUTOBID_JOB } from "./competition/offers";
import { createPublisher, startConsumer } from "./infra/amqp";
import { runDueJobs, type JobHandler } from "./infra/jobs";
import { CONFIG_PUBLISHED, CONSUMER_SERVICE, evaluateStaleness, onConfigPublished, reconcileSeconds, SYNC_ALERT_SCHEMA_VERSION, syncAlertPayload, synchronizeConfig } from "./infra/config-sync";
import { enqueueEvent, publishPending, type Publisher } from "./infra/outbox";

/** Outbox rows need an aggregate; synchronization alerts belong to the service, not to a business record. */
const SYNC_ALERT_AGGREGATE = "00000000-0000-4000-8000-000000000157";

export const JOB_HANDLERS: Record<string, JobHandler> = {
  [AUTOBID_JOB]: (job, worker) => runAutoBidCheck(job, worker),
  [END_JOB]: (job, worker) => runCompetitionEnd(job, worker),
  [RESERVATION_JOB]: (job, worker) => runReservationExpiry(job, worker),
  [ALLOCATION_RESUME_JOB]: (job, worker) => runAllocationResume(job, worker),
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
 * consumer (D-065). Several instances may run; leases and row locks keep each job and
 * each outbox row with one worker at a time.
 */
export async function startWorkers(): Promise<() => Promise<void>> {
  const workerId = `competition-${randomUUID()}`;
  const pollMs = Number(process.env.WORKER_POLL_MS || 500);
  const leaseSeconds = Number(process.env.JOB_LEASE_SECONDS || 60);
  const retrySeconds = Number(process.env.JOB_RETRY_SECONDS || 5);
  const stops: Array<() => void | Promise<void>> = [];

  stops.push(loop("jobs", pollMs, () => runDueJobs(workerId, JOB_HANDLERS, leaseSeconds, retrySeconds)));

  let publisher: { publish: Publisher; close: () => Promise<void> } | null = null;
  stops.push(
    loop("outbox", pollMs, async () => {
      try {
        publisher ??= await createPublisher();
        await publishPending(publisher.publish);
      } catch (err) {
        // Drop the channel so the next tick reconnects; pending rows stay pending.
        await publisher?.close().catch(() => undefined);
        publisher = null;
        throw err;
      }
    }),
  );
  stops.push(async () => {
    await publisher?.close().catch(() => undefined);
  });

  let closeConsumer: (() => Promise<void>) | null = null;
  const connectConsumer = async () => {
    if (closeConsumer) return;
    let closed = false;
    const stop = await startConsumer({
      queue: "competition-service.inbox",
      bindings: [...EVENT_BINDINGS, CONFIG_PUBLISHED],
      handlers: { ...EVENT_HANDLERS, [CONFIG_PUBLISHED]: onConfigPublished },
      onFailure: (failure) => log("event_delivery_failed", failure),
      maxDeliveries: Number(process.env.EVENT_MAX_DELIVERIES || 10),
      // The loop below starts a consumer again on its next tick.
      onClosed: (reason) => {
        closed = true;
        closeConsumer = null;
        log("event_consumer_closed", { reason });
      },
    });
    // A channel lost before this line must not be kept as the running consumer.
    if (!closed) closeConsumer = stop;
  };
  stops.push(loop("consumer", 5000, connectConsumer));
  stops.push(async () => {
    await closeConsumer?.();
  });
  await connectConsumer().catch((err) => log("worker_error", { worker: "consumer", error: String(err.message).slice(0, 300) }));

  // Configuration (Decisions D-104, D-116, D-153): synchronize on start, then reconcile on the
  // interval (60 s, Decision D-157) so a missed `config.published` event is recovered.
  const everySeconds = reconcileSeconds();
  let synchronized = false;
  const syncTick = async () => {
    const outcome = await synchronizeConfig();
    if (outcome.ok) {
      if (outcome.result === "applied" || !synchronized) log("config_synchronized", { versionNo: outcome.versionNo, result: outcome.result });
      synchronized = true;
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

  log("workers_started", { workerId });
  return async () => {
    for (const stop of stops) await stop();
  };
}
