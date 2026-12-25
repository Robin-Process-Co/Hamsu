import { logInfo } from "@hamsu/shared";
import { startAlertConsumer } from "./infra/amqp";
import { parseSyncAlert } from "./alerts/contract";
import { applySyncAlert, sendDueReminders } from "./alerts/incidents";
import { dispatchDue } from "./delivery/dispatcher";
import { smtpEmail } from "./delivery/email";
import { unconfiguredSms } from "./delivery/providers";
import { attachmentPorts, rescanDue } from "./attachments/support-attachments";
import { cleanClosedTickets, cleanDeliveryRecords } from "./retention/retention";
import { beat } from "./ops/status";
import { recordEscalations } from "./support/escalation";

const DISPATCH_EVERY_MS = 15_000;
const CLEAN_EVERY_MS = 24 * 3600 * 1000;

/** Nothing here reads config-service: an alert about it must not depend on it. */
export function startWorkers(): void {
  if (!process.env.DATABASE_URL || !process.env.RABBITMQ_URL) {
    logInfo("notification-service", "workers_disabled", { reason: "DATABASE_URL or RABBITMQ_URL missing" });
    return;
  }
  void startAlertConsumer(process.env.RABBITMQ_URL, async (envelope) => {
    const alert = parseSyncAlert(envelope);
    const result = await applySyncAlert(alert);
    logInfo("notification-service", "alert_applied", { eventType: alert.eventType, incidentId: alert.incidentId, result });
  });

  const providers = { sms: unconfiguredSms, email: smtpEmail };
  let cleanedAt = 0;
  const tick = async () => {
    try {
      await sendDueReminders();
      await dispatchDue(providers);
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
    setTimeout(tick, DISPATCH_EVERY_MS).unref();
  };
  void tick();
}
