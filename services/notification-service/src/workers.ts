import { keepConsumer, logInfo } from "@hamsu/shared";
import { ALERT_QUEUE, startAlertConsumer } from "./infra/amqp";
import { parseSyncAlert } from "./alerts/contract";
import { applySyncAlert, sendDueReminders } from "./alerts/incidents";
import { dispatchDue } from "./delivery/dispatcher";
import { smtpEmail } from "./delivery/email";
import { reconcileSms, selectedSms } from "./delivery/sms-providers";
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

  let cleanedAt = 0;
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> = Promise.resolve();
  const tick = async () => {
    try {
      await sendDueReminders();
      // Read on every pass: a change in the Admin Panel applies without a restart.
      await dispatchDue({ sms: await selectedSms(), email: smtpEmail });
      await reconcileSms();
      await beat("delivery");
      await recordEscalations();
      if (attachmentPorts()) await rescanDue();
      if (process.env.RETENTION_CLEANUP_ENABLED === "true" && Date.now() - cleanedAt >= CLEAN_EVERY_MS) {
        cleanedAt = Date.now();
        await cleanDeliveryRecords();
        await cleanClosedTickets();
      }
    } catch (err) {
      logInfo("notification-service", "dispatch_error", { error: String((err as Error).message).slice(0, 200) });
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
