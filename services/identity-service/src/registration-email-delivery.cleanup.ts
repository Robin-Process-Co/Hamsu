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
  private running = false;

  onModuleInit(): void {
    const config = resolveCleanupScheduleConfig();

    const tick = async () => {
      if (this.running) return;
      this.running = true;
      try {
        await executeCleanupTickWithLogging(config);
      } finally {
        this.running = false;
      }
    };

    // Immediate deferred startup tick, then every intervalMs (default 60 minutes).
    this.timer = setInterval(() => {
      void tick();
    }, config.intervalMs);
    setTimeout(() => {
      void tick();
    }, 15_000);
    logInfo("identity-service", "registration_email_delivery_cleanup_scheduled", {
      intervalMs: config.intervalMs,
      batchSize: config.batchSize,
      maxBatchesPerRun: config.maxBatchesPerRun,
    });
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
