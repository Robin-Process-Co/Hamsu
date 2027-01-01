/**
 * The directory of users and companies: which filters each list has, and how the chosen ones stand in the address, so
 * that reload, a link and the way back from a record keep them. Only the values listed here are read from an address or
 * written to it. The typed search is not: it can be the name or email of a person.
 */
import { ACCOUNT_CATEGORY_LABELS, ACCOUNT_STATUS_LABELS, KYC_CASE_STATUS_FILTER_LABELS, KYC_STATUS_LABELS, ORGANIZATION_STATUS_LABELS, REGISTRATION_LIFECYCLE_LABELS, adminLabel } from "./admin-labels";
import { ACCOUNT_STATUSES, CASE_STATUSES, ORG_STATUSES, PARTIES_ALLOWED_LIMITS, PARTIES_DEFAULT_LIMIT, USER_CATEGORIES, USER_LIFECYCLES } from "./parties-query";

export type PartyTab = "users" | "organizations";
export type PartyFilter = {
  /** Its name in the address of the page. */
  key: string;
  /** Its name in the request to the panel's own API. */
  param: string;
  label: string;
  options: ReadonlyArray<readonly [string, string]>;
};

const options = (labels: Record<string, string>, keys: readonly string[]) => keys.map((key) => [key, labels[key]] as const);

/** The values are the ones that the API accepts: any other one would only bring an error. */
export const PARTY_FILTERS: Record<PartyTab, readonly PartyFilter[]> = {
  users: [
    { key: "type", param: "accountCategory", label: "نوع حساب", options: options(ACCOUNT_CATEGORY_LABELS, USER_CATEGORIES) },
    { key: "status", param: "status", label: "وضعیت حساب", options: options(ACCOUNT_STATUS_LABELS, ACCOUNT_STATUSES) },
    { key: "kyc", param: "kycCaseStatus", label: "احراز هویت", options: options(KYC_CASE_STATUS_FILTER_LABELS, CASE_STATUSES) },
    { key: "stage", param: "registrationLifecycle", label: "مرحلهٔ ثبت‌نام", options: options(REGISTRATION_LIFECYCLE_LABELS, USER_LIFECYCLES) },
    { key: "email", param: "emailVerified", label: "ایمیل", options: [["true", "تأیید شده"], ["false", "تأیید نشده"]] },
  ],
  organizations: [
    { key: "status", param: "status", label: "وضعیت شرکت", options: options(ORGANIZATION_STATUS_LABELS, ORG_STATUSES) },
    { key: "kyb", param: "kybStatus", label: "احراز شرکت", options: options(KYC_STATUS_LABELS, Object.keys(KYC_STATUS_LABELS)) },
    { key: "place", param: "isForeign", label: "محل ثبت", options: [["false", "ایران"], ["true", "خارج از ایران"]] },
  ],
};

export type PartyView = { chosen: Record<string, string>; page: number; size: number };

/** What an address says about one list. Anything unknown in it counts as not chosen. */
export function readPartyView(query: Record<string, unknown>, tab: PartyTab): PartyView {
  const chosen: Record<string, string> = {};
  for (const { key, options: known } of PARTY_FILTERS[tab]) {
    const value = query[key];
    if (typeof value === "string" && known.some(([id]) => id === value)) chosen[key] = value;
  }
  const page = Number(query.page);
  const size = Number(query.size);
  return {
    chosen,
    page: Number.isInteger(page) && page >= 1 && page <= 10_000 ? page : 1,
    size: (PARTIES_ALLOWED_LIMITS as readonly number[]).includes(size) ? size : PARTIES_DEFAULT_LIMIT,
  };
}

/** The same in the other direction; what is not chosen does not stand in the address. */
export function partyViewQuery({ chosen, page, size }: PartyView): Record<string, string> {
  return { ...chosen, ...(page > 1 ? { page: String(page) } : {}), ...(size !== PARTIES_DEFAULT_LIMIT ? { size: String(size) } : {}) };
}

/** The request for one page of a list. */
export function partyListUrl(tab: PartyTab, { chosen, page, size }: PartyView, search: string): string {
  const params = new URLSearchParams({ limit: String(size), offset: String((page - 1) * size) });
  if (search) params.set("q", search);
  for (const { key, param } of PARTY_FILTERS[tab]) if (chosen[key]) params.set(param, chosen[key]);
  return `/api/identity/parties/${tab}?${params}`;
}

/** What an account still lacks, in one line. The stages that wait for an email or a password already say that there is no password. */
export function accountNote(row: { status: string; registrationLifecycle: string; passwordConfigured: boolean }): string | null {
  const stage = row.registrationLifecycle === row.status ? null : `ثبت‌نام: ${adminLabel(REGISTRATION_LIFECYCLE_LABELS, row.registrationLifecycle)}`;
  const password = row.passwordConfigured || ["pending_email", "pending_password"].includes(row.registrationLifecycle) ? null : "بدون رمز عبور";
  return [stage, password].filter(Boolean).join("، ") || null;
}

/** The country of a company in Persian, or its code where the browser knows no name for it. */
export function countryName(code: string): string {
  if (!/^[A-Z]{2}$/.test(code)) return code;
  try {
    return new Intl.DisplayNames(["fa"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}
