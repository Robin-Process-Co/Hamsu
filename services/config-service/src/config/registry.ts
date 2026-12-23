/**
 * Typed registry of runtime settings (Decision D-153).
 *
 * The registry states what a setting is: its type, unit, structural limits, the settings it
 * depends on, the services that read it and the decisions that own it. It holds no live
 * value: published values exist only in PG-config.
 *
 * `status: "open"` marks a setting whose value still needs an owner decision. Such a
 * setting cannot be published; a recorded decision and a change to this file open it.
 * `documented` repeats a value that an owning document already states, with its source,
 * so the first publication can be drafted from documented values. It is never applied by code.
 */
export type SettingType = "integer" | "decimal" | "enum" | "string" | "string_list";
export type ConsumerService = "opportunity-service" | "competition-service";

export type Setting = {
  key: string;
  category: "publishing" | "competition" | "allocation" | "fees" | "documents";
  type: SettingType;
  /** Unit of the stored value, or null when it has none. */
  unit: "hours" | "minutes" | "seconds" | "bytes" | "percent" | "points" | "count" | null;
  labelEn: string;
  labelFa: string;
  /** Structural limits only. No commercial threshold is defined here. */
  min?: number;
  allowed?: readonly string[];
  mustInclude?: readonly string[];
  /** Settings that must be present in the same published snapshot. */
  requires?: readonly string[];
  consumers: readonly ConsumerService[];
  decisions: readonly string[];
  status: "approved" | "open";
  documented?: { value: unknown; source: string };
};

const MB = 1024 * 1024;

export const SETTINGS: readonly Setting[] = [
  {
    key: "publishing.min_start_lead_hours", category: "publishing", type: "decimal", unit: "hours", min: 0,
    labelEn: "Minimum lead time before start", labelFa: "حداقل فاصله تا شروع رقابت",
    consumers: ["opportunity-service"], decisions: ["D-022", "D-052"], status: "approved",
    documented: { value: "4", source: "D-052" },
  },
  {
    key: "publishing.daily_limit", category: "publishing", type: "integer", unit: "count", min: 0,
    labelEn: "Daily publication limit per organizer", labelFa: "سقف انتشار روزانه برای هر برگزارکننده",
    requires: ["publishing.platform_timezone"],
    consumers: ["opportunity-service"], decisions: ["D-020", "D-051"], status: "approved",
    documented: { value: 5, source: "D-051" },
  },
  {
    key: "publishing.required_approver_count", category: "publishing", type: "integer", unit: "count", min: 1,
    labelEn: "Required publication approvers", labelFa: "تعداد تأییدکنندهٔ لازم برای انتشار",
    consumers: ["opportunity-service"], decisions: [], status: "approved",
    documented: { value: 1, source: "admin-panel.md §2" },
  },
  {
    key: "publishing.currency_allowlist", category: "publishing", type: "string_list", unit: null, mustInclude: ["IRR"],
    labelEn: "Enabled transaction currencies", labelFa: "ارزهای مجاز معامله",
    consumers: ["opportunity-service"], decisions: ["D-016", "D-036"], status: "open",
  },
  {
    key: "publishing.platform_timezone", category: "publishing", type: "string", unit: null,
    labelEn: "Platform business time zone", labelFa: "منطقهٔ زمانی کاری سکو",
    consumers: ["opportunity-service"], decisions: ["D-020"], status: "open",
  },
  {
    key: "policy.min_duration_minutes", category: "publishing", type: "integer", unit: "minutes", min: 1,
    labelEn: "Minimum competition duration", labelFa: "حداقل مدت رقابت",
    consumers: ["opportunity-service"], decisions: [], status: "open",
  },
  {
    key: "policy.max_duration_minutes", category: "publishing", type: "integer", unit: "minutes", min: 1,
    labelEn: "Maximum competition duration", labelFa: "حداکثر مدت رقابت",
    consumers: ["opportunity-service"], decisions: [], status: "open",
  },
  {
    key: "remainder.start_delay_minutes", category: "publishing", type: "integer", unit: "minutes", min: 0,
    labelEn: "Delay before a remainder opportunity starts", labelFa: "تأخیر شروع فرصت باقی‌مانده",
    consumers: ["opportunity-service"], decisions: ["D-009", "D-010"], status: "open",
  },
  {
    key: "cancellation.self_cancel_penalty_points", category: "publishing", type: "integer", unit: "points",
    labelEn: "Penalty for organizer self-cancellation", labelFa: "جریمهٔ لغو توسط برگزارکننده",
    consumers: ["opportunity-service"], decisions: ["D-050"], status: "approved",
    documented: { value: -1, source: "D-050" },
  },
  {
    key: "competition.rule_version", category: "competition", type: "string", unit: null,
    labelEn: "Competition rules version", labelFa: "شناسهٔ نسخهٔ قواعد رقابت",
    consumers: ["opportunity-service"], decisions: ["D-069"], status: "open",
  },
  {
    key: "autobid.default_interval_seconds", category: "competition", type: "integer", unit: "seconds", min: 1,
    labelEn: "Default automatic-bid checking interval", labelFa: "فاصلهٔ پیش‌فرض بررسی پیشنهاد خودکار",
    consumers: ["competition-service"], decisions: ["D-004"], status: "approved",
    documented: { value: 120, source: "competition-rules.md §6" },
  },
  {
    key: "autobid.min_interval_seconds", category: "competition", type: "integer", unit: "seconds", min: 1,
    labelEn: "Minimum automatic-bid checking interval", labelFa: "حداقل فاصلهٔ بررسی پیشنهاد خودکار",
    consumers: ["competition-service"], decisions: ["D-004"], status: "open",
  },
  {
    key: "allocation.response_deadline_hours", category: "allocation", type: "decimal", unit: "hours", min: 0,
    labelEn: "Deadline to answer a selection", labelFa: "مهلت پاسخ به انتخاب",
    consumers: ["competition-service"], decisions: ["D-038"], status: "approved",
    documented: { value: "24", source: "D-038" },
  },
  {
    key: "allocation.signature_deadline_hours", category: "allocation", type: "decimal", unit: "hours", min: 0,
    labelEn: "Deadline to complete the signature", labelFa: "مهلت تکمیل امضا",
    consumers: ["competition-service"], decisions: ["D-038"], status: "approved",
    documented: { value: "24", source: "D-038" },
  },
  {
    key: "fees.tariff_model", category: "fees", type: "enum", unit: null, allowed: ["fixed", "tiered"],
    labelEn: "Active tariff model", labelFa: "مدل فعال تعرفه",
    consumers: ["competition-service"], decisions: ["D-027", "D-048"], status: "approved",
    documented: { value: "fixed", source: "D-048" },
  },
  {
    key: "fees.fixed_percent", category: "fees", type: "decimal", unit: "percent", min: 0,
    labelEn: "Fixed fee percentage", labelFa: "درصد کارمزد ثابت",
    requires: ["fees.tariff_model"],
    consumers: ["competition-service"], decisions: ["D-042", "D-046"], status: "approved",
    documented: { value: "1.0", source: "D-046" },
  },
  {
    key: "documents.max_file_bytes", category: "documents", type: "integer", unit: "bytes", min: 1,
    labelEn: "Largest single attachment", labelFa: "حداکثر حجم هر پیوست",
    consumers: ["opportunity-service"], decisions: ["D-148"], status: "approved",
    documented: { value: 10 * MB, source: "D-148" },
  },
  {
    key: "documents.max_total_bytes", category: "documents", type: "integer", unit: "bytes", min: 1,
    labelEn: "Largest total of organizer attachments", labelFa: "حداکثر مجموع پیوست‌های برگزارکننده",
    consumers: ["opportunity-service"], decisions: ["D-148"], status: "approved",
    documented: { value: 50 * MB, source: "D-148" },
  },
  {
    key: "documents.max_participant_total_bytes", category: "documents", type: "integer", unit: "bytes", min: 1,
    labelEn: "Largest total of one participant's evidence", labelFa: "حداکثر مجموع مدارک هر شرکت‌کننده",
    consumers: ["opportunity-service"], decisions: ["D-148"], status: "approved",
    documented: { value: 50 * MB, source: "D-148" },
  },
  {
    key: "documents.download_url_ttl_seconds", category: "documents", type: "integer", unit: "seconds", min: 1,
    labelEn: "Lifetime of a signed download link", labelFa: "مدت اعتبار پیوند دریافت",
    consumers: ["opportunity-service"], decisions: ["D-148"], status: "approved",
    documented: { value: 300, source: "D-148" },
  },
];

const BY_KEY = new Map(SETTINGS.map((s) => [s.key, s]));
export const CONSUMER_SERVICES: readonly ConsumerService[] = ["opportunity-service", "competition-service"];

export function findSetting(key: unknown): Setting | null {
  return typeof key === "string" ? BY_KEY.get(key) ?? null : null;
}

export function isConsumerService(value: unknown): value is ConsumerService {
  return typeof value === "string" && (CONSUMER_SERVICES as readonly string[]).includes(value);
}

const DECIMAL_RE = /^-?\d{1,15}(\.\d{1,8})?$/;
const CODE_RE = /^[A-Z]{3}$/;

export type ValueProblem = { code: string; message: string };

/**
 * Checks one value against its setting. Returns the stored form on success. Numbers are
 * accepted as JSON numbers or decimal strings; a decimal keeps the form it was given in,
 * so "1.0" is not turned into a float.
 */
export function checkValue(setting: Setting, value: unknown): { ok: true; value: unknown } | { ok: false; problem: ValueProblem } {
  const bad = (code: string, message: string) => ({ ok: false as const, problem: { code, message } });
  switch (setting.type) {
    case "integer":
    case "decimal": {
      const text = typeof value === "number" && Number.isFinite(value) ? String(value) : typeof value === "string" ? value.trim() : "";
      if (!DECIMAL_RE.test(text)) return bad("NOT_A_NUMBER", "A number is required");
      const n = Number(text);
      if (setting.type === "integer" && !Number.isSafeInteger(n)) return bad("NOT_AN_INTEGER", "A whole number is required");
      if (setting.type === "integer" && text.includes(".")) return bad("NOT_AN_INTEGER", "A whole number is required");
      if (setting.min !== undefined && n < setting.min) return bad("BELOW_MINIMUM", `The value must be at least ${setting.min}`);
      // A decimal is always stored as text, so a value has one stored form however it was sent.
      return { ok: true, value: setting.type === "integer" ? n : text };
    }
    case "enum":
      if (typeof value !== "string" || !setting.allowed?.includes(value)) return bad("NOT_AN_ALLOWED_VALUE", "The value is not one of the allowed values");
      return { ok: true, value };
    case "string": {
      const text = typeof value === "string" ? value.trim() : "";
      if (!text || text.length > 100) return bad("TEXT_REQUIRED", "A text of 1 to 100 characters is required");
      if (setting.key === "publishing.platform_timezone") {
        try {
          new Intl.DateTimeFormat("en", { timeZone: text });
        } catch {
          return bad("NOT_A_TIME_ZONE", "An IANA time zone is required");
        }
      }
      return { ok: true, value: text };
    }
    case "string_list": {
      if (!Array.isArray(value) || value.length === 0 || value.length > 50) return bad("LIST_REQUIRED", "A list with at least one entry is required");
      const items = value.map((v) => (typeof v === "string" ? v.trim() : ""));
      if (items.some((v) => !CODE_RE.test(v))) return bad("NOT_A_CODE", "Every entry must be a three-letter code");
      if (new Set(items).size !== items.length) return bad("DUPLICATE_ENTRY", "An entry is repeated");
      const missing = (setting.mustInclude || []).filter((m) => !items.includes(m));
      if (missing.length) return bad("REQUIRED_ENTRY_MISSING", `The list must include ${missing.join(", ")}`);
      return { ok: true, value: items };
    }
  }
}

/** Dependencies of the settings in `snapshot` that the snapshot does not hold. */
export function missingDependencies(snapshot: ReadonlyMap<string, unknown>): Array<{ key: string; requires: string }> {
  const out: Array<{ key: string; requires: string }> = [];
  for (const key of snapshot.keys()) {
    for (const dep of findSetting(key)?.requires || []) if (!snapshot.has(dep)) out.push({ key, requires: dep });
  }
  return out;
}
