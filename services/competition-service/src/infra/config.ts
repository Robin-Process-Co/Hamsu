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
  /** Decision D-038: hours to respond after selection. */
  responseDeadlineHours: "allocation.response_deadline_hours",
  /** Decision D-038: hours to complete signature after confirmation. */
  signatureDeadlineHours: "allocation.signature_deadline_hours",
  /** Decision D-027: `fixed` or `tiered`. */
  tariffModel: "fees.tariff_model",
  /** Decision D-042 / D-046: fixed percentage of the allocation fee basis, as a decimal string. */
  fixedFeePercent: "fees.fixed_percent",
} as const;
