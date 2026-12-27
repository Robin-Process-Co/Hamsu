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
  "publishing.min_start_lead_hours", "publishing.daily_limit", "publishing.platform_timezone",
  "publishing.required_approver_count", "publishing.currency_allowlist", "competition.rule_version",
  "cancellation.self_cancel_penalty_points", "documents.max_file_bytes", "documents.max_total_bytes",
  "documents.max_participant_total_bytes", "documents.download_url_ttl_seconds",
  "policy.min_duration_minutes", "policy.max_duration_minutes", "remainder.start_delay_minutes",
  "competition.operating_hours_weekly",
  "fees.tariff_model", "allocation.response_deadline_hours", "allocation.signature_deadline_hours",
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
