import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { logInfo } from "@hamsu/shared";
import {
  executeCleanupTickWithLogging,
  resolveCleanupScheduleConfig,
} from "./registration-email-delivery.schedule";

/**
 * In-process periodic cleanup for D-133 180-day retention.
 * Process-local timer (not a distributed job framework): each identity-service
 * replica schedules its own ticks; cross-replica exclusion is the PostgreSQL
 * advisory xact lock inside each cleanup batch.
 */
@Injectable()
export class RegistrationEmailDeliveryCleanupService
  implements OnModuleInit, OnModuleDestroy
{
  private timer: NodeJS.Timeout | null = null;
  private startTimer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;

  onModuleInit(): void {
    const config = resolveCleanupScheduleConfig();

    const tick = () => {
      this.running ??= executeCleanupTickWithLogging(config).finally(() => {
        this.running = null;
      });
    };

    // Immediate deferred startup tick, then every intervalMs (default 60 minutes).
    this.timer = setInterval(tick, config.intervalMs);
    this.startTimer = setTimeout(tick, 15_000);
    logInfo("identity-service", "registration_email_delivery_cleanup_scheduled", {
      intervalMs: config.intervalMs,
      batchSize: config.batchSize,
      maxBatchesPerRun: config.maxBatchesPerRun,
    });
  }

  /** Waits for a run in progress, which still needs the database pool. */
  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    if (this.startTimer) clearTimeout(this.startTimer);
    this.timer = null;
    this.startTimer = null;
    await this.running;
  }
}
