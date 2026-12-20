export const PARTIES_DEFAULT_LIMIT = 25;
export const PARTIES_ALLOWED_LIMITS = [25, 50, 100] as const;

export const USER_CATEGORIES = [
  "iranian_individual",
  "non_iranian_individual",
  "legal_entity_operator",
] as const;

export const USER_LIFECYCLES = [
  "pending_email",
  "pending_password",
  "active_restricted",
  "active",
  "deactivated_incomplete",
] as const;

export const ACCOUNT_STATUSES = ["active", "disabled", "pending"] as const;

export const CASE_STATUSES = [
  "not_started",
  "in_progress",
  "under_review",
  "correction_required",
  "approved",
  "rejected",
  "technical_failure",
  "no_case",
] as const;

export const ORG_STATUSES = ["active", "disabled", "pending"] as const;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const SENSITIVE_SEARCH_KEYS = [
  "nationalId",
  "national_id",
  "nationalIdNumber",
  "passport",
  "passportNumber",
  "passport_number",
  "mobile",
  "mobileNumber",
  "e164",
  "e164Number",
];

export type PartiesPage = {
  limit: number;
  offset: number;
};

export class PartiesValidationError extends Error {
  readonly code = "VALIDATION";
  constructor(message: string) {
    super(message);
  }
}

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export function parsePartiesPage(query: Record<string, unknown>): PartiesPage {
  const rawLimit = query.limit;
  const rawOffset = query.offset;
  const limit =
    rawLimit === undefined || rawLimit === ""
      ? PARTIES_DEFAULT_LIMIT
      : Number(Array.isArray(rawLimit) ? rawLimit[0] : rawLimit);
  const offset =
    rawOffset === undefined || rawOffset === ""
      ? 0
      : Number(Array.isArray(rawOffset) ? rawOffset[0] : rawOffset);
  if (!PARTIES_ALLOWED_LIMITS.includes(limit as (typeof PARTIES_ALLOWED_LIMITS)[number])) {
    throw new PartiesValidationError("limit must be 25, 50, or 100");
  }
  if (!Number.isInteger(offset) || offset < 0 || offset > 1_000_000) {
    throw new PartiesValidationError("offset must be a bounded non-negative integer");
  }
  return { limit, offset };
}

export function firstQueryValue(value: unknown): string {
  if (Array.isArray(value)) return String(value[0] ?? "").trim();
  if (value === undefined || value === null) return "";
  return String(value).trim();
}

export function rejectSensitiveSearch(query: Record<string, unknown>): void {
  for (const key of SENSITIVE_SEARCH_KEYS) {
    if (firstQueryValue(query[key])) {
      throw new PartiesValidationError("Sensitive identifier search is not authorized");
    }
  }
}

export function applicableUserCaseKind(category: string): string {
  if (category === "iranian_individual") return "iranian_individual_kyc";
  if (category === "non_iranian_individual") return "non_iranian_identity";
  return "ceo_kyc";
}
