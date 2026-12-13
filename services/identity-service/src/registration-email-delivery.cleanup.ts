import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { logError, logInfo } from "@hamsu/shared";
import { cleanupExpiredRegistrationEmailDeliveryAttempts } from "./registration-email-delivery";

/**
 * In-process periodic cleanup for D-133 180-day retention.
 * Minimal scheduler compatible with current Nest stack (no new job framework).
 */
@Injectable()
export class RegistrationEmailDeliveryCleanupService
  implements OnModuleInit, OnModuleDestroy
{
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  onModuleInit(): void {
    const intervalMs = Number(
      process.env.REGISTRATION_EMAIL_DELIVERY_CLEANUP_INTERVAL_MS || 60 * 60 * 1000,
    );
    const safeInterval = Number.isFinite(intervalMs) && intervalMs >= 60_000
      ? intervalMs
      : 60 * 60 * 1000;
    const batchSize = Number(
      process.env.REGISTRATION_EMAIL_DELIVERY_CLEANUP_BATCH_SIZE || 500,
    );
    // Multiple bounded batches per tick so a backlog can drain without waiting
    // one hour per 500 rows, while remaining hard-capped per run.
    const maxBatchesPerRun = Number(
      process.env.REGISTRATION_EMAIL_DELIVERY_CLEANUP_MAX_BATCHES_PER_RUN || 20,
    );
    const safeMaxBatches =
      Number.isFinite(maxBatchesPerRun) && maxBatchesPerRun >= 1
        ? Math.min(Math.floor(maxBatchesPerRun), 100)
        : 20;

    const tick = async () => {
      if (this.running) return;
      this.running = true;
      try {
        let deleted = 0;
        let batches = 0;
        for (; batches < safeMaxBatches; batches += 1) {
          const result =
            await cleanupExpiredRegistrationEmailDeliveryAttempts(batchSize);
          deleted += result.deleted;
          if (result.deleted < batchSize) break;
        }
        logInfo("identity-service", "registration_email_delivery_cleanup_ok", {
          deleted,
          batches,
          retentionDays: 180,
          batchSize,
          maxBatchesPerRun: safeMaxBatches,
        });
      } catch (err) {
        logError("identity-service", "registration_email_delivery_cleanup_failed", {
          reason: err instanceof Error ? err.message.slice(0, 120) : "unknown",
        });
      } finally {
        this.running = false;
      }
    };

    // Delay first run slightly so schema bootstrap can finish.
    this.timer = setInterval(() => {
      void tick();
    }, safeInterval);
    setTimeout(() => {
      void tick();
    }, 15_000);
    logInfo("identity-service", "registration_email_delivery_cleanup_scheduled", {
      intervalMs: safeInterval,
      batchSize,
      maxBatchesPerRun: safeMaxBatches,
    });
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
