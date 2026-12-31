import { Controller, Get, Res } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { query } from "../infra/db";
import { syncState } from "../infra/config-sync";

/**
 * Settings some command of this service cannot run without. A setting that depends on
 * another value (for example the fee percentage of the selected tariff model) is checked
 * by its command, not listed here.
 */
export const REQUIRED_SETTINGS = [
  "autobid.default_interval_seconds", "autobid.min_interval_seconds",
  // Decision D-323: without the limit no silent confirmation is suspended; without the greatest extension none is given.
  "result_confirmation.review_limit_hours", "result_confirmation.review_extension_max_hours",
] as const;

/**
 * Synchronization readiness (Decision D-153). Three things are kept apart:
 *
 * - `/health` — the process is alive;
 * - `/ready` — its own dependencies answer;
 * - this route — a published configuration version is applied and the last comparison with
 *   config-service succeeded.
 *
 * Whether a given business command can run is still decided by that command: it fails
 * closed with `CONFIGURATION_UNAVAILABLE` when a setting it needs is absent.
 * `missingSettings` lists those settings for operators. Internal network only.
 */
@ApiTags("health")
@Controller("ready/config")
export class ConfigSyncController {
  @Get()
  @ApiOperation({ summary: "Configuration synchronization readiness; 503 until a published version is applied and the last synchronization succeeded" })
  async status(@Res({ passthrough: true }) res: Response) {
    const state = await syncState();
    const present = new Set((await query<{ setting_key: string }>("SELECT setting_key FROM config_local_read_model")).map((r) => r.setting_key));
    const synchronized = state.appliedVersionNo >= 1 && state.lastError === null;
    if (!synchronized) res.status(503);
    return {
      synchronized,
      appliedVersionNo: state.appliedVersionNo,
      lastSyncedAt: state.lastSyncedAt,
      lastAttemptAt: state.lastAttemptAt,
      lastError: state.lastError,
      missingSettings: REQUIRED_SETTINGS.filter((key) => !present.has(key)),
    };
  }
}
