import { logError, logInfo } from "@hamsu/shared";
import { cleanupExpiredRegistrationEmailDeliveryAttempts } from "./registration-email-delivery";

export type CleanupScheduleConfig = {
  intervalMs: number;
  batchSize: number;
  maxBatchesPerRun: number;
};

/** Parse env into the effective cleanup schedule (defaults: 60m, batch 500, max 20 batches). */
export function resolveCleanupScheduleConfig(
  env: NodeJS.ProcessEnv = process.env,
): CleanupScheduleConfig {
  const intervalMs = Number(
    env.REGISTRATION_EMAIL_DELIVERY_CLEANUP_INTERVAL_MS || 60 * 60 * 1000,
  );
  const safeInterval =
    Number.isFinite(intervalMs) && intervalMs >= 60_000
      ? intervalMs
      : 60 * 60 * 1000;

  const batchSizeRaw = Number(
    env.REGISTRATION_EMAIL_DELIVERY_CLEANUP_BATCH_SIZE || 500,
  );
  const batchSize =
    Number.isFinite(batchSizeRaw) && batchSizeRaw >= 1
      ? Math.min(Math.floor(batchSizeRaw), 2000)
      : 500;

  const maxBatchesRaw = Number(
    env.REGISTRATION_EMAIL_DELIVERY_CLEANUP_MAX_BATCHES_PER_RUN || 20,
  );
  const maxBatchesPerRun =
    Number.isFinite(maxBatchesRaw) && maxBatchesRaw >= 1
      ? Math.min(Math.floor(maxBatchesRaw), 100)
      : 20;

  return { intervalMs: safeInterval, batchSize, maxBatchesPerRun };
}

/**
 * One scheduled tick: freeze cutoff at start, drain up to maxBatchesPerRun × batchSize.
 * Uses the same advisory-lock cleanup helper per batch.
 */
export async function runRegistrationEmailDeliveryCleanupTick(
  config: CleanupScheduleConfig = resolveCleanupScheduleConfig(),
  now: Date = new Date(),
): Promise<{ deleted: number; batches: number; cutoff: string }> {
  let deleted = 0;
  let batches = 0;
  while (batches < config.maxBatchesPerRun) {
    const result = await cleanupExpiredRegistrationEmailDeliveryAttempts(
      config.batchSize,
      now,
    );
    batches += 1;
    deleted += result.deleted;
    if (result.deleted < config.batchSize) break;
  }
  return { deleted, batches, cutoff: now.toISOString() };
}

export async function executeCleanupTickWithLogging(
  config: CleanupScheduleConfig = resolveCleanupScheduleConfig(),
): Promise<void> {
  try {
    const result = await runRegistrationEmailDeliveryCleanupTick(config);
    logInfo("identity-service", "registration_email_delivery_cleanup_ok", {
      deleted: result.deleted,
      batches: result.batches,
      retentionDays: 180,
      batchSize: config.batchSize,
      maxBatchesPerRun: config.maxBatchesPerRun,
      cutoff: result.cutoff,
    });
  } catch (err) {
    logError("identity-service", "registration_email_delivery_cleanup_failed", {
      reason: err instanceof Error ? err.message.slice(0, 120) : "unknown",
    });
  }
}
