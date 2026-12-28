/**
 * Settings this service cannot work without. `/ready/config` lists the absent ones under
 * `missingSettings`.
 *
 * This file holds the list and nothing else, one quoted key per entry, so that the release
 * check can read the keys from the source without starting the service. Keep it that way.
 */
export const REQUIRED_SETTINGS = [
  "autobid.default_interval_seconds", "autobid.min_interval_seconds",
] as const;
