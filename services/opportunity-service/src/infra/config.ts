import { query, type Db } from "./db";
import { unavailable } from "./errors";

export type ConfigValue<T> = { value: T; configVersionId: string };

/**
 * Published runtime configuration, read from this service's `config_local_read_model`
 * (data-models.md §0.4; Decisions D-103, D-104, D-116). Every value carries the
 * configuration version it came from.
 *
 * No default is compiled into the service. Documented defaults (lead time 4 h, daily limit
 * 5, penalty −1, …) are values of the published configuration; when a required key is
 * absent the dependent command fails closed.
 */
export async function readConfig<T = unknown>(key: string, db?: Db): Promise<ConfigValue<T> | null> {
  const rows = await query<{ value: T; config_version_id: string }>(
    "SELECT value, config_version_id FROM config_local_read_model WHERE setting_key = $1",
    [key],
    db,
  );
  return rows[0] ? { value: rows[0].value, configVersionId: rows[0].config_version_id } : null;
}

export async function requireConfig<T = unknown>(key: string, db?: Db): Promise<ConfigValue<T>> {
  const found = await readConfig<T>(key, db);
  if (!found) throw unavailable("CONFIGURATION_UNAVAILABLE", `Published configuration "${key}" is not available`);
  return found;
}

export async function requireNumber(key: string, db: Db | undefined, min: number): Promise<ConfigValue<number>> {
  const found = await requireConfig<unknown>(key, db);
  const value = typeof found.value === "number" ? found.value : Number(found.value);
  if (!Number.isFinite(value) || value < min) {
    throw unavailable("CONFIGURATION_INVALID", `Published configuration "${key}" is not valid`);
  }
  return { value, configVersionId: found.configVersionId };
}

/** Setting keys read by opportunity-service. Values and versions live in PG-config. */
export const CONFIG_KEYS = {
  /** Decisions D-022 / D-052: minimum hours between submission and scheduled start. */
  minStartLeadHours: "publishing.min_start_lead_hours",
  /** Decisions D-020 / D-051: opportunities one organizer may publish per platform calendar day. */
  dailyPublicationLimit: "publishing.daily_limit",
  /** IANA zone that defines the platform calendar day for D-020. */
  platformTimezone: "publishing.platform_timezone",
  /** Required number of distinct approvers (admin-panel.md §4). */
  requiredApproverCount: "publishing.required_approver_count",
  /** Decisions D-016 / D-036: allowed transaction currencies, as an array of codes. */
  currencyAllowlist: "publishing.currency_allowlist",
  /** Version of the competition rules shown to and accepted by participants. */
  ruleVersion: "competition.rule_version",
  /** Decision D-050: penalty points per organizer post-publication self-cancel. */
  selfCancelPenaltyPoints: "cancellation.self_cancel_penalty_points",
  /** Decision D-158: allowed competition duration (end − start), in minutes. Both are required. */
  minDurationMinutes: "policy.min_duration_minutes",
  maxDurationMinutes: "policy.max_duration_minutes",
  /** Decision D-158: minutes between remainder creation and its scheduled start. */
  remainderStartDelayMinutes: "remainder.start_delay_minutes",
  /** Decision D-148: largest single attachment, in bytes (approved value 10 MB). */
  documentMaxFileBytes: "documents.max_file_bytes",
  /** Decision D-148: largest total of the organizer's attachments on one opportunity (approved value 50 MB). */
  documentMaxTotalBytes: "documents.max_total_bytes",
  /** Decision D-148 amendment: largest total of one participant's evidence on one opportunity (approved value 50 MB). */
  documentMaxParticipantTotalBytes: "documents.max_participant_total_bytes",
  /** Decision D-148: lifetime of a signed download URL, in seconds (approved value 300). */
  documentUrlTtlSeconds: "documents.download_url_ttl_seconds",
  /** Decision D-155: fee conditions bound to an opportunity when it is published. */
  tariffModel: "fees.tariff_model",
  fixedFeePercent: "fees.fixed_percent",
  tieredWindowDays: "fees.tiered_window_days",
  tieredSchedule: "fees.tiered_schedule",
  responseDeadlineHours: "allocation.response_deadline_hours",
  signatureDeadlineHours: "allocation.signature_deadline_hours",
  /** Decision D-033: the payment period of a fee debt, announced with the fee conditions when it is published. */
  paymentDeadlineHours: "fees.payment_deadline_hours",
} as const;
