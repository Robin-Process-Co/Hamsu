/**
 * Settings this service cannot work without. `/ready/config` lists the absent ones under
 * `missingSettings`.
 *
 * This file holds the list and nothing else, one quoted key per entry, so that the release
 * check can read the keys from the source without starting the service. Keep it that way.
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
