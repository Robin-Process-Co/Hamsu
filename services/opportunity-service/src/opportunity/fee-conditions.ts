import type { PoolClient } from "pg";
import { CONFIG_KEYS, readConfig, requireConfig } from "../infra/config";
import { unavailable } from "../infra/errors";

/**
 * Fee conditions announced with an opportunity (Decision D-155).
 *
 * They are read from published configuration once, when the opportunity is published, and
 * stored with the configuration version they came from. Allocation, reserve replacement and
 * every later fee step use this copy, so a later configuration version changes only
 * opportunities published after it. Decimals stay text; nothing here is a default.
 *
 * This binds the tariff policy and the deadlines. It does not fix an FX rate: the fee FX
 * rate is fixed at competition end under fx-rate-policy.md (Decision D-016).
 */
export type FeeConditions = {
  tariffModel: "fixed" | "tiered";
  fixedPercent: string | null;
  tieredWindowDays: number | null;
  tieredSchedule: Array<{ upTo: string | null; percent: string }> | null;
  responseDeadlineHours: string;
  signatureDeadlineHours: string;
  /**
   * Payment period of a fee debt, counted from the establishment of the transaction (D-033, D-283,
   * D-289). Null when the setting was not published: then nothing was announced, and no period is
   * assumed in its place.
   */
  paymentDeadlineHours: string | null;
  configVersionId: string;
  boundAt: string;
};

const DECIMAL_RE = /^\d{1,15}(\.\d{1,8})?$/;

function positiveDecimal(value: unknown, key: string): string {
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  if (!DECIMAL_RE.test(text) || Number(text) <= 0) throw unavailable("CONFIGURATION_INVALID", `Published configuration "${key}" is not valid`);
  return text;
}

function schedule(value: unknown): FeeConditions["tieredSchedule"] {
  const invalid = () => unavailable("CONFIGURATION_INVALID", `Published configuration "${CONFIG_KEYS.tieredSchedule}" is not valid`);
  if (!Array.isArray(value) || value.length < 2) throw invalid();
  return value.map((raw, i) => {
    const tier = raw as { upTo?: unknown; percent?: unknown } | null;
    const last = i === value.length - 1;
    if (!tier || typeof tier.percent !== "string" || !DECIMAL_RE.test(tier.percent)) throw invalid();
    if (last ? tier.upTo !== null : typeof tier.upTo !== "string" || !/^\d{1,18}$/.test(tier.upTo)) throw invalid();
    return { upTo: last ? null : (tier.upTo as string), percent: tier.percent };
  });
}

/**
 * Reads the conditions in force now. Publication is refused when the selected model is not
 * complete: the Fixed model is never used in place of an incomplete Tiered model.
 */
export async function currentFeeConditions(db: PoolClient, now: Date): Promise<FeeConditions> {
  const model = await requireConfig<unknown>(CONFIG_KEYS.tariffModel, db);
  if (model.value !== "fixed" && model.value !== "tiered") {
    throw unavailable("CONFIGURATION_INVALID", `Published configuration "${CONFIG_KEYS.tariffModel}" is not valid`);
  }
  const response = await requireConfig<unknown>(CONFIG_KEYS.responseDeadlineHours, db);
  const signature = await requireConfig<unknown>(CONFIG_KEYS.signatureDeadlineHours, db);
  const payment = await readConfig<unknown>(CONFIG_KEYS.paymentDeadlineHours, db);
  const conditions: FeeConditions = {
    tariffModel: model.value,
    fixedPercent: null,
    tieredWindowDays: null,
    tieredSchedule: null,
    responseDeadlineHours: positiveDecimal(response.value, CONFIG_KEYS.responseDeadlineHours),
    signatureDeadlineHours: positiveDecimal(signature.value, CONFIG_KEYS.signatureDeadlineHours),
    paymentDeadlineHours: payment ? positiveDecimal(payment.value, CONFIG_KEYS.paymentDeadlineHours) : null,
    // One snapshot is applied whole, so every row of the read model names the same version.
    configVersionId: model.configVersionId,
    boundAt: now.toISOString(),
  };
  if (model.value === "fixed") {
    const percent = await requireConfig<unknown>(CONFIG_KEYS.fixedFeePercent, db);
    const text = typeof percent.value === "number" ? String(percent.value) : String(percent.value ?? "").trim();
    if (!DECIMAL_RE.test(text)) throw unavailable("CONFIGURATION_INVALID", `Published configuration "${CONFIG_KEYS.fixedFeePercent}" is not valid`);
    conditions.fixedPercent = text;
  } else {
    const tiers = await requireConfig<unknown>(CONFIG_KEYS.tieredSchedule, db);
    const window = await readConfig<unknown>(CONFIG_KEYS.tieredWindowDays, db);
    const days = Number(window?.value);
    if (!window || !Number.isInteger(days) || days < 1) {
      throw unavailable("CONFIGURATION_UNAVAILABLE", `Published configuration "${CONFIG_KEYS.tieredWindowDays}" is not available`);
    }
    conditions.tieredSchedule = schedule(tiers.value);
    conditions.tieredWindowDays = days;
  }
  return conditions;
}

/** Columns to set on the opportunity row in the publishing transition. */
export function feeConditionColumns(conditions: FeeConditions): Record<string, unknown> {
  return { fee_conditions: JSON.stringify(conditions), fee_config_version_id: conditions.configVersionId };
}
