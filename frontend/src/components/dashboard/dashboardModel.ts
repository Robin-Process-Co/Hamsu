import type { CapabilityId } from "@/lib/access/capabilities";
import type { SessionMeResponse } from "@/lib/auth/api";

/** Statuses stored on verification_case. Unknown values stay visible as server text. */
export const VERIFICATION_CASE_STATUSES = [
  "not_started",
  "in_progress",
  "under_review",
  "correction_required",
  "approved",
  "rejected",
  "technical_failure",
] as const;

export const REGISTRATION_LIFECYCLES = [
  "pending_email",
  "pending_password",
  "active_restricted",
  "active",
  "deactivated_incomplete",
] as const;

export function isKnownLifecycle(value: string): boolean {
  return (REGISTRATION_LIFECYCLES as readonly string[]).includes(value);
}

export function isKnownCaseStatus(value: string): boolean {
  return (VERIFICATION_CASE_STATUSES as readonly string[]).includes(value);
}

/** What is said about a test account beside its real status; null for every other account. */
export function testAccountState(me: Pick<SessionMeResponse, "syntheticTest">): "verified" | "listed" | "inactive" | null {
  if (!me.syntheticTest) return null;
  if (!me.syntheticTest.current) return "inactive";
  return me.syntheticTest.testVerifiedAt ? "verified" : "listed";
}

/** Presentation only. Does not change the stored instant. */
export function formatWorkspaceDate(locale: string, now: Date): string {
  const tag = locale.startsWith("fa") ? "fa-IR-u-ca-persian" : "en-GB";
  return new Intl.DateTimeFormat(tag, {
    timeZone: "Asia/Tehran",
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(now);
}

/** Relative text is informational. A zero remainder does not close a competition. */
export function deadlinePresentation(iso: string, now: Date, locale: string): {
  absolute: string;
  remainingMs: number;
} | null {
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return null;
  const tag = locale.startsWith("fa") ? "fa-IR-u-ca-persian" : "en-GB";
  const absolute = new Intl.DateTimeFormat(tag, {
    timeZone: "Asia/Tehran",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(instant);
  return { absolute, remainingMs: instant.getTime() - now.getTime() };
}

export type Tone = "success" | "info" | "warning" | "error" | "neutral";

/** Section data. `null` at the content level means "no contract": the section is omitted. */
export type SectionState<T> = { status: "loading" } | { status: "error" } | { status: "ready"; items: T[] };

export type SummaryItem = {
  id: string;
  label: string;
  /** What exactly the number counts, so a page total is never read as the whole collection. */
  scope: string;
  /** Confirmed aggregate from an authoritative source. */
  value: number;
  icon: "market" | "opportunities" | "offers" | "transactions" | "contracts" | "finance";
  href: string | null;
  /** Capability whose read access the card needs. */
  capability: CapabilityId;
};

export type PriorityItem = {
  id: string;
  kind: "task" | "deadline";
  title: string;
  detail: string | null;
  tone: Tone;
  icon: "verification" | "contracts" | "finance" | "offers" | "opportunities" | "account";
  href: string | null;
  /** Official deadline instant, when the source supplies one. */
  deadlineIso: string | null;
};

export type OpportunityRow = {
  id: string;
  title: string;
  /** Disclosed listing direction. */
  side: "supply" | "demand";
  product: string;
  quantity: number;
  unit: string;
  deadlineIso: string | null;
  status: { tone: Tone; label: string };
  href: string | null;
};

export type ActiveWorkPanel = {
  id: string;
  title: string;
  icon: "offers" | "transactions" | "contracts" | "opportunities";
  rows: Array<{ id: string; label: string; meta: string; status: { tone: Tone; label: string } }>;
  href: string | null;
};

export type ActivityItem = {
  id: string;
  text: string;
  timeIso: string;
  unread: boolean;
  href: string | null;
};

/** A server-supplied, user-facing restriction with its permitted remedy. Never inferred. */
export type RestrictionNotice = {
  codes: ReadonlyArray<"outstanding_debt" | "negative_score" | "administrative">;
  remedy: { label: string; href: string | null } | null;
};

/** The one primary action of the welcome banner. */
export type PrimaryAction = { label: string; href: string };

/** Compact list limit for next steps (main-menu.md §5.1). */
export const PRIORITY_LIMIT = 4;

/** Step ids the applicant can act on now, in journey order and within the compact limit. */
export function actionableStepIds<T extends { id: string; actionable: boolean }>(steps: readonly T[]): string[] {
  return steps.filter((s) => s.actionable).slice(0, PRIORITY_LIMIT).map((s) => s.id);
}

/** Outstanding steps are those not yet complete or approved, whether or not actionable now. */
export function outstandingCount<T extends { state: string }>(steps: readonly T[]): number {
  return steps.filter((s) => s.state !== "complete" && s.state !== "approved").length;
}

/** Short Tehran date and time for activity rows. Invalid input yields `null`. */
export function formatShortDateTime(locale: string, iso: string): string | null {
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return null;
  const tag = locale.startsWith("fa") ? "fa-IR-u-ca-persian" : "en-GB";
  return new Intl.DateTimeFormat(tag, {
    timeZone: "Asia/Tehran",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(instant);
}

export function formatNumber(locale: string, value: number): string {
  return new Intl.NumberFormat(locale.startsWith("fa") ? "fa-IR" : "en-GB").format(value);
}
