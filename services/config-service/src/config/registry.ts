import { fullOfferAllocation, KNOWN_RULE_VERSIONS, longestWindowMinutes, parseWeeklyHours } from "@hamsu/shared";
/**
 * Typed registry of runtime settings (Decision D-153).
 *
 * The registry states what a setting is: its type, unit, structural limits, the settings it
 * depends on, the services that read it and the decisions that own it. It holds no live
 * value: published values exist only in PG-config.
 *
 * `status: "open"` marks a setting whose value still needs an owner decision. Such a
 * setting cannot be published; a recorded decision and a change to this file open it.
 * Since Decision D-158 no setting is open; the status stays for settings added later.
 * `documented` repeats a value that an owning document already states, with its source,
 * so the first publication can be drafted from documented values. It is never applied by code.
 */
export type SettingType = "integer" | "decimal" | "enum" | "string" | "string_list" | "tariff_schedule" | "weekly_hours";
export type ConsumerService = "opportunity-service" | "competition-service";

export type Setting = {
  key: string;
  category: "publishing" | "competition" | "allocation" | "fees" | "documents" | "retention";
  type: SettingType;
  /** Unit of the stored value, or null when it has none. */
  unit: "hours" | "minutes" | "seconds" | "bytes" | "percent" | "points" | "count" | "days" | "months" | null;
  labelEn: string;
  labelFa: string;
  /** Structural limits only. No commercial threshold is defined here. */
  min?: number;
  allowed?: readonly string[];
  mustInclude?: readonly string[];
  /** The only entries a list may hold in this phase. */
  onlyEntries?: readonly string[];
  /** Upper limit of a number, inclusive. */
  max?: number;
  /** True when zero is not a usable value: the consumer of the setting needs a positive number. */
  positive?: boolean;
  /** Settings that must be present in the same published snapshot. */
  requires?: readonly string[];
  /** Empty only for a setting that no service acts on yet. */
  consumers: readonly ConsumerService[];
  decisions: readonly string[];
  status: "approved" | "open";
  documented?: { value: unknown; source: string };
};

const MB = 1024 * 1024;

/**
 * Document categories with their own retention period (Decision D-278), from the inventory in
 * `Docs/proposals/document-lifecycle.md`. Audit records are not here: D-100 and D-101 own them.
 */
const RETENTION_CATEGORIES: ReadonlyArray<readonly [name: string, labelEn: string, labelFa: string, documented?: Setting["documented"]]> = [
  ["identity", "Identity verification documents", "مدارک احراز هویت اشخاص"],
  ["corporate", "Company verification documents", "مدارک احراز هویت شرکت‌ها"],
  ["representative", "Representative authority evidence", "مدارک اختیار نماینده"],
  ["participant_evidence", "Participant evidence", "مدارک شرکت‌کنندگان"],
  ["opportunity_documents", "Opportunity and organizer documents", "مدارک فرصت و برگزارکننده"],
  ["commercial_records", "Competition, offer and allocation records", "سوابق رقابت، پیشنهاد و تخصیص"],
  ["contracts", "Contracts and attachments", "قراردادها و پیوست‌ها"],
  ["financial", "Invoices and payment documents", "فاکتورها و مدارک پرداخت"],
  ["undertakings", "Undertaking acceptance evidence", "مدارک پذیرش تعهدنامه"],
  ["support", "Support tickets and attachments", "تیکت‌های پشتیبانی و پیوست‌ها", { value: 24, source: "D-178" }],
  ["administrative", "Administrative and offboarding records", "سوابق اداری و پایان همکاری"],
];

/**
 * A period is a recorded policy and nothing more: no service reads it and nothing is deleted by it.
 * Deletion needs an approved policy and an approved execution procedure first (D-278 items 2 and 5).
 */
const RETENTION_SETTINGS: readonly Setting[] = RETENTION_CATEGORIES.map(([name, labelEn, labelFa, documented]) => ({
  key: `retention.${name}_months`, category: "retention", type: "integer", unit: "months", min: 1, max: 1200,
  labelEn: `Retention period: ${labelEn}`, labelFa: `مدت نگهداری: ${labelFa}`,
  consumers: [], decisions: documented ? ["D-207", "D-278", documented.source] : ["D-207", "D-278"], status: "approved",
  ...(documented ? { documented } : {}),
}));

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
    // Decision D-158: IRR only until the FX and financial infrastructure is operational.
    onlyEntries: ["IRR"],
    labelEn: "Enabled transaction currencies", labelFa: "ارزهای مجاز معامله",
    consumers: ["opportunity-service"], decisions: ["D-016", "D-036", "D-158"], status: "approved",
    documented: { value: ["IRR"], source: "D-158" },
  },
  {
    key: "publishing.platform_timezone", category: "publishing", type: "string", unit: null,
    labelEn: "Platform business time zone", labelFa: "منطقهٔ زمانی کاری سکو",
    consumers: ["opportunity-service"], decisions: ["D-020", "D-158"], status: "approved",
    documented: { value: "Asia/Tehran", source: "D-158" },
  },
  {
    key: "policy.min_duration_minutes", category: "publishing", type: "integer", unit: "minutes", min: 1,
    labelEn: "Minimum competition duration", labelFa: "حداقل مدت رقابت",
    requires: ["policy.max_duration_minutes"],
    consumers: ["opportunity-service"], decisions: ["D-158"], status: "approved",
    documented: { value: 240, source: "D-158" },
  },
  {
    key: "policy.max_duration_minutes", category: "publishing", type: "integer", unit: "minutes", min: 1,
    labelEn: "Maximum competition duration", labelFa: "حداکثر مدت رقابت",
    requires: ["policy.min_duration_minutes"],
    consumers: ["opportunity-service"], decisions: ["D-158"], status: "approved",
    documented: { value: 1440, source: "D-158" },
  },
  {
    // Decisions D-236, D-262: one window per weekday of the platform time zone, or none. Date
    // settings (holidays, closures, exceptional hours) are a separate, later path (TD-033).
    key: "competition.operating_hours_weekly", category: "publishing", type: "weekly_hours", unit: null,
    labelEn: "Weekly competition operating hours", labelFa: "ساعات کاری هفتگی رقابت",
    requires: ["publishing.platform_timezone", "policy.min_duration_minutes"],
    consumers: ["opportunity-service"], decisions: ["D-236", "D-262", "D-263"], status: "approved",
    documented: {
      value: {
        saturday: { open: "08:00", close: "20:00" }, sunday: { open: "08:00", close: "20:00" }, monday: { open: "08:00", close: "20:00" },
        tuesday: { open: "08:00", close: "20:00" }, wednesday: { open: "08:00", close: "20:00" }, thursday: { open: "08:00", close: "20:00" },
        friday: null,
      },
      source: "D-262",
    },
  },
  {
    key: "remainder.start_delay_minutes", category: "publishing", type: "integer", unit: "minutes", min: 0,
    labelEn: "Delay before a remainder opportunity starts", labelFa: "تأخیر شروع فرصت باقی‌مانده",
    consumers: ["opportunity-service"], decisions: ["D-009", "D-010", "D-158"], status: "approved",
    documented: { value: 60, source: "D-158" },
  },
  {
    key: "cancellation.self_cancel_penalty_points", category: "publishing", type: "integer", unit: "points",
    labelEn: "Penalty for organizer self-cancellation", labelFa: "جریمهٔ لغو توسط برگزارکننده",
    consumers: ["opportunity-service"], decisions: ["D-050"], status: "approved",
    documented: { value: -1, source: "D-050" },
  },
  {
    key: "competition.rule_version", category: "competition", type: "enum", unit: null, allowed: KNOWN_RULE_VERSIONS,
    labelEn: "Competition rules version", labelFa: "شناسهٔ نسخهٔ قواعد رقابت",
    consumers: ["opportunity-service"], decisions: ["D-069", "D-158"], status: "approved",
    documented: { value: "competition-v1", source: "D-158" },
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
    requires: ["autobid.default_interval_seconds"],
    consumers: ["competition-service"], decisions: ["D-004", "D-158"], status: "approved",
    documented: { value: 60, source: "D-158" },
  },
  {
    key: "allocation.response_deadline_hours", category: "allocation", type: "decimal", unit: "hours", min: 0, positive: true,
    labelEn: "Deadline to answer a selection", labelFa: "مهلت پاسخ به انتخاب",
    consumers: ["opportunity-service"], decisions: ["D-038", "D-155"], status: "approved",
    documented: { value: "24", source: "D-038" },
  },
  {
    key: "allocation.signature_deadline_hours", category: "allocation", type: "decimal", unit: "hours", min: 0, positive: true,
    labelEn: "Time an allocation is held after the participant confirms", labelFa: "مدت نگه‌داری تخصیص پس از تأیید شرکت‌کننده",
    consumers: ["opportunity-service"], decisions: ["D-038", "D-155"], status: "approved",
    documented: { value: "24", source: "D-038" },
  },
  {
    key: "fees.tariff_model", category: "fees", type: "enum", unit: null, allowed: ["fixed", "tiered"],
    labelEn: "Active tariff model", labelFa: "مدل فعال تعرفه",
    consumers: ["opportunity-service"], decisions: ["D-027", "D-048", "D-155"], status: "approved",
    documented: { value: "fixed", source: "D-048" },
  },
  {
    key: "fees.fixed_percent", category: "fees", type: "decimal", unit: "percent", min: 0, max: 100,
    labelEn: "Fixed fee percentage", labelFa: "درصد کارمزد ثابت",
    requires: ["fees.tariff_model"],
    consumers: ["opportunity-service"], decisions: ["D-042", "D-046", "D-155"], status: "approved",
    documented: { value: "1.0", source: "D-046" },
  },
  {
    key: "fees.payment_deadline_hours", category: "fees", type: "decimal", unit: "hours", min: 0, positive: true,
    labelEn: "Time to pay a fee after the transaction is established", labelFa: "مهلت پرداخت کارمزد پس از برقراری معامله",
    consumers: ["opportunity-service"], decisions: ["D-033", "D-155", "D-283", "D-289"], status: "approved",
    documented: { value: "72", source: "D-033" },
  },
  {
    // Decisions D-027, D-166: the number of complete Asia/Tehran calendar days, ending before the
    // current day, over which a party's settled volume is counted.
    key: "fees.tiered_window_days", category: "fees", type: "integer", unit: "days", min: 1,
    labelEn: "Tiered tariff: volume window", labelFa: "تعرفهٔ پلکانی: بازهٔ محاسبهٔ حجم",
    consumers: ["opportunity-service"], decisions: ["D-027", "D-159", "D-166"], status: "approved",
    documented: { value: 30, source: "D-166" },
  },
  {
    // Decisions D-027, D-041, D-046: one schedule for both sides. Tiers are ordered by volume in IRR;
    // a tier covers volumes above the previous upper bound up to and including its own, and the last
    // tier has no upper bound. The rate of the tier that holds the party's settled volume applies to
    // the whole fee basis of the new allocation; brackets are not marginal (Decision D-170).
    // The documented value is the owner's initial default (D-170). Like every documented value it
    // only fills a draft: it is published through maker-checker or not at all.
    key: "fees.tiered_schedule", category: "fees", type: "tariff_schedule", unit: null,
    labelEn: "Tiered tariff: volume tiers and rates", labelFa: "تعرفهٔ پلکانی: پله‌های حجم و نرخ‌ها",
    requires: ["fees.tiered_window_days"],
    consumers: ["opportunity-service"], decisions: ["D-027", "D-041", "D-159", "D-170"], status: "approved",
    documented: {
      value: [
        { upTo: "100000000000", percent: "1.0" },
        { upTo: "500000000000", percent: "0.8" },
        { upTo: "1000000000000", percent: "0.6" },
        { upTo: null, percent: "0.4" },
      ],
      source: "D-170",
    },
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
  {
    // Decision D-323 item 6: a review case is resolved at the latest this long after the suspension.
    // 48 is the limit of the decision; a lower value may be published, a higher one never.
    key: "result_confirmation.review_limit_hours", category: "competition", type: "integer", unit: "hours", min: 1, max: 48,
    labelEn: "Result confirmation review: time limit", labelFa: "بازبینی تأیید نتیجه: مهلت رسیدگی",
    consumers: ["competition-service"], decisions: ["D-323"], status: "approved",
    documented: { value: 48, source: "D-323" },
  },
  {
    // Decision D-323 item 3: the greatest single extension a reviewer may give; never more than 24 hours.
    key: "result_confirmation.review_extension_max_hours", category: "competition", type: "integer", unit: "hours", min: 1, max: 24,
    labelEn: "Result confirmation review: greatest extension", labelFa: "بازبینی تأیید نتیجه: بیشترین تمدید",
    consumers: ["competition-service"], decisions: ["D-323"], status: "approved",
    documented: { value: 24, source: "D-323" },
  },
  ...RETENTION_SETTINGS,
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
      if (setting.positive && n <= 0) return bad("BELOW_MINIMUM", "The value must be greater than 0");
      if (setting.max !== undefined && n > setting.max) return bad("ABOVE_MAXIMUM", `The value must be at most ${setting.max}`);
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
      if (setting.onlyEntries && items.some((v) => !setting.onlyEntries!.includes(v))) {
        return bad("ENTRY_NOT_ENABLED", `Only ${setting.onlyEntries.join(", ")} can be enabled in this phase`);
      }
      return { ok: true, value: items };
    }
    case "tariff_schedule": {
      if (!Array.isArray(value) || value.length < 2 || value.length > 20) return bad("SCHEDULE_REQUIRED", "A schedule of 2 to 20 tiers is required");
      const tiers: Array<{ upTo: string | null; percent: string }> = [];
      let previous: number | null = null;
      for (let i = 0; i < value.length; i++) {
        const tier = value[i] as { upTo?: unknown; percent?: unknown } | null;
        const last = i === value.length - 1;
        const percent = typeof tier?.percent === "string" ? tier.percent.trim() : typeof tier?.percent === "number" ? String(tier.percent) : "";
        if (!DECIMAL_RE.test(percent) || Number(percent) < 0 || Number(percent) > 100) return bad("TIER_RATE_INVALID", "Every tier needs a rate from 0 to 100 percent");
        if (last) {
          if (tier?.upTo !== null && tier?.upTo !== undefined) return bad("LAST_TIER_BOUNDED", "The last tier has no upper bound");
          tiers.push({ upTo: null, percent });
          continue;
        }
        const upTo = typeof tier?.upTo === "string" ? tier.upTo.trim() : typeof tier?.upTo === "number" ? String(tier.upTo) : "";
        if (!/^\d{1,18}$/.test(upTo) || Number(upTo) <= 0) return bad("TIER_BOUND_INVALID", "Every tier but the last needs an upper bound in whole IRR");
        if (previous !== null && Number(upTo) <= previous) return bad("TIER_BOUNDS_NOT_ASCENDING", "Tier upper bounds must increase");
        previous = Number(upTo);
        tiers.push({ upTo, percent });
      }
      return { ok: true, value: tiers };
    }
    case "weekly_hours": {
      const weekly = parseWeeklyHours(value);
      if (!weekly) return bad("WEEKLY_HOURS_INVALID", "Every weekday needs either no hours or an opening time and a later closing time on the same day");
      return { ok: true, value: weekly };
    }
  }
}

/**
 * Whether the Tiered tariff may be selected. It needs the settled-volume ledger, its payment
 * confirmations and their acceptance (Decisions D-166 to D-170, D-177), none of which is
 * operational. Until that is recorded here by a reviewed change, no snapshot may select Tiered;
 * its schedule and window can still be published, so they are ready when it is.
 */
export const TIERED_PREREQUISITES_MET: boolean = false;

/**
 * Whether a rule version with full-offer allocation (Decision D-245) may be published. An
 * opportunity that is not yet Active takes the published version at its start (D-069), and an
 * automatic remainder takes the one published when it is created, so publishing it early would move
 * existing opportunities onto rules their participants did not accept. It stays refused until the
 * treatment of existing opportunities is decided (OD-048, OD-050) and the compatibility report
 * (`infra/scripts/quantity-step-report.sql`) is empty, recorded here by a reviewed change. This
 * service holds no opportunity data, so the refusal is a recorded switch and not a live query.
 */
export const FULL_OFFER_RULES_PREREQUISITES_MET: boolean = false;

/**
 * Rules that hold between settings of one snapshot. Each is refused at publication, so a
 * consumer never receives a snapshot it would have to interpret.
 */
export function snapshotProblems(snapshot: ReadonlyMap<string, unknown>): Array<{ code: string; keys: string[] }> {
  const out: Array<{ code: string; keys: string[] }> = [];
  const num = (key: string) => (snapshot.has(key) ? Number(snapshot.get(key)) : null);
  const min = num("policy.min_duration_minutes");
  const max = num("policy.max_duration_minutes");
  if (min !== null && max !== null && min > max) out.push({ code: "DURATION_RANGE_INVALID", keys: ["policy.min_duration_minutes", "policy.max_duration_minutes"] });
  // TD-032: hours in which no competition of the minimum duration fits are refused, also when every day is closed.
  const weekly = snapshot.has("competition.operating_hours_weekly") ? parseWeeklyHours(snapshot.get("competition.operating_hours_weekly")) : null;
  if (weekly && min !== null && longestWindowMinutes(weekly) < min) {
    out.push({ code: "OPERATING_HOURS_SHORTER_THAN_MINIMUM_DURATION", keys: ["competition.operating_hours_weekly", "policy.min_duration_minutes"] });
  }
  const autoDefault = num("autobid.default_interval_seconds");
  const autoMin = num("autobid.min_interval_seconds");
  if (autoDefault !== null && autoMin !== null && autoDefault < autoMin) {
    out.push({ code: "AUTOBID_DEFAULT_BELOW_MINIMUM", keys: ["autobid.default_interval_seconds", "autobid.min_interval_seconds"] });
  }
  // Decisions D-027, D-159: the selected model must be complete. Fixed is never assumed for Tiered.
  const model = snapshot.get("fees.tariff_model");
  if (model === "fixed" && !snapshot.has("fees.fixed_percent")) out.push({ code: "FIXED_RATE_MISSING", keys: ["fees.tariff_model", "fees.fixed_percent"] });
  if (model === "tiered" && !(snapshot.has("fees.tiered_schedule") && snapshot.has("fees.tiered_window_days"))) {
    out.push({ code: "TIERED_SCHEDULE_MISSING", keys: ["fees.tariff_model", "fees.tiered_schedule", "fees.tiered_window_days"] });
  }
  if (model === "tiered" && !TIERED_PREREQUISITES_MET) out.push({ code: "TIERED_NOT_AVAILABLE", keys: ["fees.tariff_model"] });
  if (fullOfferAllocation(snapshot.get("competition.rule_version") as string | undefined) && !FULL_OFFER_RULES_PREREQUISITES_MET) {
    out.push({ code: "FULL_OFFER_RULES_NOT_AVAILABLE", keys: ["competition.rule_version"] });
  }
  return out;
}

/** Dependencies of the settings in `snapshot` that the snapshot does not hold. */
export function missingDependencies(snapshot: ReadonlyMap<string, unknown>): Array<{ key: string; requires: string }> {
  const out: Array<{ key: string; requires: string }> = [];
  for (const key of snapshot.keys()) {
    for (const dep of findSetting(key)?.requires || []) if (!snapshot.has(dep)) out.push({ key, requires: dep });
  }
  return out;
}
