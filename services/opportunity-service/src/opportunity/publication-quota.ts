import type { PoolClient } from "pg";
import { CONFIG_KEYS, requireConfig, requireNumber } from "../infra/config";
import { query } from "../infra/db";
import { conflict, unavailable } from "../infra/errors";

/**
 * Why an opportunity was cancelled (TD-019, TD-023, D-241).
 *
 * `platform_failure` and `platform_maintenance` are set only from what the platform recorded
 * itself, never from what an organizer or an operator states. `verification_error`,
 * `identity_revocation` and `passport_expiry` have no source yet: nothing sets them today.
 */
export const CANCELLATION_CAUSES = [
  "organizer", "platform_failure", "platform_maintenance", "verification_error", "identity_revocation", "passport_expiry", "other",
] as const;
export type CancellationCause = (typeof CANCELLATION_CAUSES)[number];

/** D-241 items 1 and 2: the grounds for which the publication quota is given back. */
const RESTORING_CAUSES: ReadonlySet<CancellationCause> = new Set(["platform_failure", "platform_maintenance", "verification_error"]);

/**
 * What happened to the organizer's publication quota at a cancellation:
 * `restored`; `not_eligible` (the cause gives nothing back); `day_ended` (D-253: the platform
 * day the approval counted on is over, nothing is carried forward); `not_consumed` (the
 * opportunity never took quota: a draft, a remainder, or an approval from before uses were recorded).
 */
export type QuotaRestoration = "restored" | "not_eligible" | "day_ended" | "not_consumed";

/** The current platform calendar day, by the database clock and the published time zone. */
async function platformDay(db: PoolClient): Promise<string> {
  const zone = await requireConfig<unknown>(CONFIG_KEYS.platformTimezone, db);
  if (typeof zone.value !== "string" || !zone.value) {
    throw unavailable("CONFIGURATION_INVALID", "The platform time zone is not valid");
  }
  const day = await query<{ day: string }>("SELECT (clock_timestamp() AT TIME ZONE $1)::date::text AS day", [zone.value], db);
  return day[0].day;
}

/**
 * Takes one unit of the organizer's daily publication quota (Decisions D-020 / D-051) and
 * records which day it counted on, so that a later platform-caused cancellation can give it back.
 *
 * The counter row for the organizer and platform day is locked for the rest of the
 * approving transaction, so concurrent approvals for one organizer run one after another
 * and the limit cannot be exceeded.
 */
export async function consumeDailyQuota(db: PoolClient, opportunityId: string, organizerPartyId: string): Promise<void> {
  const limit = await requireNumber(CONFIG_KEYS.dailyPublicationLimit, db, 0);
  const day = await platformDay(db);
  await query(
    `INSERT INTO organizer_publication_day (organizer_party_id, platform_day, published_count)
     VALUES ($1, $2::date, 0) ON CONFLICT DO NOTHING`,
    [organizerPartyId, day],
    db,
  );
  const counter = await query<{ published_count: number }>(
    `SELECT published_count FROM organizer_publication_day
      WHERE organizer_party_id = $1 AND platform_day = $2::date FOR UPDATE`,
    [organizerPartyId, day],
    db,
  );
  if (counter[0].published_count >= limit.value) {
    throw conflict("DAILY_PUBLICATION_LIMIT_REACHED", "The organizer reached today's publication limit", {
      limit: limit.value,
      platformDay: day,
    });
  }
  await query(
    `UPDATE organizer_publication_day SET published_count = published_count + 1
      WHERE organizer_party_id = $1 AND platform_day = $2::date`,
    [organizerPartyId, day],
    db,
  );
  await query(
    `INSERT INTO publication_quota_use (opportunity_id, organizer_party_id, platform_day, used_at)
     VALUES ($1, $2, $3::date, clock_timestamp())`,
    [opportunityId, organizerPartyId, day],
    db,
  );
}

/**
 * Decides, before the cancellation is written, what happens to the quota (D-241, D-253).
 * For `restored` the counter row of the day is left locked, as an approval locks it, so the
 * restoration that follows and a concurrent approval run one after another.
 *
 * A missing time zone refuses the cancellation of an eligible cause instead of guessing the day.
 */
export async function decideQuotaRestoration(db: PoolClient, opportunityId: string, cause: CancellationCause): Promise<QuotaRestoration> {
  if (!RESTORING_CAUSES.has(cause)) return "not_eligible";
  const used = await query<{ organizer_party_id: string; day: string }>(
    "SELECT organizer_party_id, platform_day::text AS day FROM publication_quota_use WHERE opportunity_id = $1", [opportunityId], db);
  if (!used[0]) return "not_consumed";
  await query(
    "SELECT 1 FROM organizer_publication_day WHERE organizer_party_id = $1 AND platform_day = $2::date FOR UPDATE",
    [used[0].organizer_party_id, used[0].day], db,
  );
  return (await platformDay(db)) === used[0].day ? "restored" : "day_ended";
}

/** Gives the quota back, once: the database lowers the day's counter with this row. Call only after the cancellation says `restored`. */
export async function recordQuotaRestoration(db: PoolClient, opportunityId: string, cancellationId: string, cause: CancellationCause): Promise<void> {
  await query(
    `INSERT INTO publication_quota_restoration (opportunity_id, cancellation_id, cause, platform_day, restored_at)
     SELECT u.opportunity_id, $2, $3, u.platform_day, clock_timestamp() FROM publication_quota_use u WHERE u.opportunity_id = $1`,
    [opportunityId, cancellationId, cause],
    db,
  );
}
