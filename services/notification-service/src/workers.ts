import { logInfo } from "@hamsu/shared";
import { startAlertConsumer } from "./infra/amqp";
import { parseSyncAlert } from "./alerts/contract";
import { applySyncAlert } from "./alerts/incidents";
import { dispatchDue } from "./delivery/dispatcher";
import { smtpEmail } from "./delivery/email";
import { unconfiguredSms } from "./delivery/providers";

const DISPATCH_EVERY_MS = 15_000;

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
  const tick = async () => {
    try {
      await dispatchDue(providers);
    } catch (err) {
      logInfo("notification-service", "dispatch_error", { error: String((err as Error).message).slice(0, 200) });
    }
    setTimeout(tick, DISPATCH_EVERY_MS).unref();
  };
  void tick();
}
