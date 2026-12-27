import { parseWeeklyHours, scheduleWindowProblem, type ScheduleWindowProblem } from "@hamsu/shared";
import type { PoolClient } from "pg";
import { CONFIG_KEYS, requireConfig } from "../infra/config";
import { unavailable } from "../infra/errors";

/** The code of a schedule refused for the competition operating hours; the reason is in the details. */
export const OUTSIDE_OPERATING_HOURS = "OUTSIDE_OPERATING_HOURS";

/**
 * Why a schedule does not fit the published competition operating hours, with the details shown to
 * the user, or null when it fits (Decisions D-236, D-262, D-263).
 *
 * Without published hours nothing is waved through: the configuration error is thrown, as for the
 * duration (TD-032). Only the weekly hours are read; settings for single dates and the approved
 * exception do not exist yet, so a schedule outside the weekly hours is always refused.
 */
export async function operatingHoursProblem(
  db: PoolClient, startTime: Date, endTime: Date,
): Promise<(ScheduleWindowProblem & { timeZone: string }) | null> {
  const hours = await requireConfig<unknown>(CONFIG_KEYS.operatingHoursWeekly, db);
  const weekly = parseWeeklyHours(hours.value);
  if (!weekly) throw unavailable("CONFIGURATION_INVALID", "The competition operating hours are not valid");
  const zone = await requireConfig<unknown>(CONFIG_KEYS.platformTimezone, db);
  if (typeof zone.value !== "string" || !zone.value) throw unavailable("CONFIGURATION_INVALID", "The platform time zone is not valid");
  const problem = scheduleWindowProblem(startTime.getTime(), endTime.getTime(), weekly, zone.value);
  return problem ? { ...problem, timeZone: zone.value } : null;
}
