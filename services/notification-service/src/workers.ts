import { keepConsumer, logInfo } from "@hamsu/shared";
import { ALERT_QUEUE, startAlertConsumer } from "./infra/amqp";
import { parseSyncAlert } from "./alerts/contract";
import { applySyncAlert, sendDueReminders } from "./alerts/incidents";
import { dispatchDue } from "./delivery/dispatcher";
import { smtpEmail } from "./delivery/email";
import { magfaSms } from "./delivery/magfa";
import { attachmentPorts, rescanDue } from "./attachments/support-attachments";
import { cleanClosedTickets, cleanDeliveryRecords } from "./retention/retention";
import { beat } from "./ops/status";
import { recordEscalations } from "./support/escalation";

const DISPATCH_EVERY_MS = 15_000;
const CLEAN_EVERY_MS = 24 * 3600 * 1000;

/**
 * Starts the consumer and the delivery tick and returns the stop for both.
 * Nothing here reads config-service: an alert about it must not depend on it.
 */
export function startWorkers(): () => Promise<void> {
  if (!process.env.DATABASE_URL || !process.env.RABBITMQ_URL) {
    logInfo("notification-service", "workers_disabled", { reason: "DATABASE_URL or RABBITMQ_URL missing" });
    return async () => undefined;
  }
  const url = process.env.RABBITMQ_URL;
  // One consumer connection, started again when it is gone.
  const stopConsumer = keepConsumer(
    (onClosed) => startAlertConsumer(url, async (envelope) => {
      const alert = parseSyncAlert(envelope);
      const result = await applySyncAlert(alert);
      logInfo("notification-service", "alert_applied", { eventType: alert.eventType, incidentId: alert.incidentId, result });
    }, { onClosed, connectionName: `${ALERT_QUEUE} consumer` }),
    (err) => logInfo("notification-service", "alert_consumer_unavailable", { error: String(err.message).slice(0, 200) }),
  );

  const providers = { sms: magfaSms, email: smtpEmail };
  let cleanedAt = 0;
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> = Promise.resolve();
  // Each step fails by itself: a fault in one never stops delivery or the others.
  const step = async (name: string, run: () => Promise<unknown>) => {
    try {
      await run();
    } catch (err) {
      logInfo("notification-service", "dispatch_error", { step: name, error: String((err as Error).message).slice(0, 200) });
    }
  };
  const tick = async () => {
    // Delivery first. The heartbeat says that delivery ran, so it is not written when it failed.
    await step("delivery", async () => {
      await dispatchDue(providers);
      await beat("delivery");
    });
    await step("reminders", sendDueReminders);
    await step("escalations", recordEscalations);
    if (attachmentPorts()) await step("rescan", () => rescanDue());
    if (process.env.RETENTION_CLEANUP_ENABLED === "true" && Date.now() - cleanedAt >= CLEAN_EVERY_MS) {
      cleanedAt = Date.now();
      await step("delivery_retention", cleanDeliveryRecords);
      await step("ticket_retention", cleanClosedTickets);
    }
    if (stopped) return;
    timer = setTimeout(() => { running = tick(); }, DISPATCH_EVERY_MS);
    timer.unref();
  };
  running = tick();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await stopConsumer();
    // A send in progress finishes, so that its outcome is recorded.
    await running;
  };
}
