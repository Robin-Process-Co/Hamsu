import { query, type Db } from "./db";
import { unavailable } from "./errors";

export type ConfigValue<T> = { value: T; configVersionId: string };

/**
 * Published runtime configuration, read from this service's `config_local_read_model`
 * (data-models.md §0.4; Decisions D-103, D-104, D-116). Every value carries the
 * configuration version it came from.
 *
 * No default is compiled into the service. Documented defaults are values of the published
 * configuration; when a key is absent the dependent command fails closed.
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
  if (!found) {
    throw unavailable("CONFIGURATION_UNAVAILABLE", `Published configuration "${key}" is not available`);
  }
  return found;
}

export async function requirePositiveNumber(key: string, db?: Db): Promise<ConfigValue<number>> {
  const found = await requireConfig<unknown>(key, db);
  const value = typeof found.value === "number" ? found.value : Number(found.value);
  if (!Number.isFinite(value) || value <= 0) {
    throw unavailable("CONFIGURATION_INVALID", `Published configuration "${key}" is not a positive number`);
  }
  return { value, configVersionId: found.configVersionId };
}

/** Setting keys read by competition-service. Values and versions live in PG-config. */
export const CONFIG_KEYS = {
  /** competition-rules.md §6: interval used when the participant states none. */
  autobidDefaultIntervalSeconds: "autobid.default_interval_seconds",
  /** Decision D-158: smallest interval a participant may choose. */
  autobidMinIntervalSeconds: "autobid.min_interval_seconds",
  /** Decision D-323 item 6: hours from the suspension within which a review case is resolved; never more than 48. */
  reviewLimitHours: "result_confirmation.review_limit_hours",
  /** Decision D-323 item 3: the greatest extension a reviewer may give, in hours; never more than 24. */
  reviewExtensionMaxHours: "result_confirmation.review_extension_max_hours",
} as const;
