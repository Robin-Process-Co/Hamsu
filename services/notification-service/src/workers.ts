import { keepConsumer, logInfo, describeUnexpectedError } from "@hamsu/shared";
import { ALERT_QUEUE, startAlertConsumer } from "./infra/amqp";
import { parseSyncAlert } from "./alerts/contract";
import {
  applyScannerAlert, parseScannerAlert, SCANNER_EVENTS, SCANNER_QUEUE, sendScannerReminders,
} from "./alerts/scanner";
import { applySyncAlert, escalateUnacknowledged, sendDueReminders } from "./alerts/incidents";
import { dispatchDue } from "./delivery/dispatcher";
import { outboxSender, warnOverdueEvents } from "./infra/outbox";
import { smtpEmail } from "./delivery/email";
import { finnotechSms } from "./delivery/finnotech";
import { fallbackSms, reconcileSms, selectedSms } from "./delivery/sms-providers";
import { attachmentPorts, rescanDue } from "./attachments/support-attachments";
import { permittedCleanups } from "./retention/retention";
import { beat } from "./ops/status";
import { recordEscalations, sendEscalations } from "./support/escalation";
import { marketNoticesEnabled, startMarketConsumer } from "./market/consumer";
import { replayDeferred } from "./market/notices";
import { httpRecipientsPort } from "./market/recipients";
import { startIdentityConsumer } from "./identity/consumer";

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
    (err) => logInfo("notification-service", "alert_consumer_unavailable", describeUnexpectedError(err)),
  );

  const stopScanner = keepConsumer(
    (onClosed) => startAlertConsumer(url, async (envelope) => {
      const alert = parseScannerAlert(envelope);
      const result = await applyScannerAlert(alert);
      logInfo("notification-service", "scanner_alert_applied", { eventType: alert.eventType, result });
    }, { onClosed, queue: SCANNER_QUEUE, keys: SCANNER_EVENTS, onState: () => undefined, connectionName: `${SCANNER_QUEUE} consumer` }),
    (err) => logInfo("notification-service", "scanner_consumer_unavailable", describeUnexpectedError(err)),
  );
  const stopMarket = startMarketConsumer(url);
  const outbox = outboxSender(url);
  const stopIdentity = startIdentityConsumer(url);

  let cleanedAt = 0;
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> = Promise.resolve();
  // Each step fails by itself: a fault in one never stops delivery or the others.
  const step = async (name: string, run: () => Promise<unknown>) => {
    try {
      await run();
    } catch (err) {
      logInfo("notification-service", "dispatch_error", { step: name, ...describeUnexpectedError(err) });
    }
  };
  const tick = async () => {
    // Delivery first. The heartbeat says that delivery ran, so it is not written when it failed.
    await step("delivery", async () => {
      // Read on every pass: a change in the Admin Panel applies without a restart.
      await dispatchDue({ sms: await selectedSms(), email: smtpEmail, smsFallback: await fallbackSms() });
      await beat("delivery");
    });
    await step("reminders", sendDueReminders);
    await step("scanner_reminders", sendScannerReminders);
    await step("alert_escalation", escalateUnacknowledged);
    await step("escalations", recordEscalations);
    await step("escalation-messages", sendEscalations);
    await step("outbox", outbox.tick);
    await step("outbox-waiting", warnOverdueEvents);
    if (marketNoticesEnabled()) await step("market_replay", () => replayDeferred(httpRecipientsPort));
    if (attachmentPorts()) await step("rescan", () => rescanDue());
    if (Date.now() - cleanedAt >= CLEAN_EVERY_MS) {
      cleanedAt = Date.now();
      for (const [name, run] of permittedCleanups()) await step(name, run);
    }
    if (stopped) return;
    timer = setTimeout(() => { running = tick(); }, DISPATCH_EVERY_MS);
    timer.unref();
  };
  running = tick();
  // Delivery reports are read on their own timer: a slow provider never delays a send.
  let reportTimer: NodeJS.Timeout | undefined;
  let reading: Promise<void> = Promise.resolve();
  const reports = async () => {
    await step("delivery_reports", () => reconcileSms());
    await step("delivery_reports_finnotech", () => reconcileSms(finnotechSms));
    if (stopped) return;
    reportTimer = setTimeout(() => { reading = reports(); }, DISPATCH_EVERY_MS);
    reportTimer.unref();
  };
  reading = reports();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    clearTimeout(reportTimer);
    await stopConsumer();
    await stopScanner();
    await stopMarket();
    await stopIdentity();
    // A send in progress finishes, so that its outcome is recorded.
    await running;
    await reading;
    await outbox.close();
  };
}
