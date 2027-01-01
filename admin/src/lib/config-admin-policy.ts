/**
 * Rules of the configuration workflow that need no database (Decisions D-153, D-154).
 * Drafts and approvals live in the Admin database; published values live only in
 * config-service.
 */
import { isDeepStrictEqual } from "node:util";
import { WEEKDAYS } from "./config-types";

export const CONFIG_VIEW = "config:view";
export const CONFIG_MANAGE = "config:manage";
export const CONFIG_APPROVE = "config:approve";
export const CONFIG_PUBLISH = "config:publish";
export const CONFIG_PERMISSION_KEYS = [CONFIG_VIEW, CONFIG_MANAGE, CONFIG_APPROVE, CONFIG_PUBLISH] as const;
export type ConfigPermission = (typeof CONFIG_PERMISSION_KEYS)[number];

export const DRAFT_STATUSES = ["draft", "pending_approval", "approved", "rejected", "published", "superseded", "withdrawn"] as const;
export type DraftStatus = (typeof DRAFT_STATUSES)[number];
/** A setting has at most one draft in these states. */
export const OPEN_DRAFT_STATUSES: readonly DraftStatus[] = ["draft", "pending_approval", "approved", "rejected"];

export const DRAFT_ACTIONS = ["edit", "submit", "withdraw", "approve", "reject"] as const;
export type DraftAction = (typeof DRAFT_ACTIONS)[number];

/** The permission one action needs. Each key covers its own actions only. */
export function actionPermission(action: DraftAction): ConfigPermission {
  return action === "approve" || action === "reject" ? CONFIG_APPROVE : CONFIG_MANAGE;
}

export type ActionDenial = { status: 403 | 409 | 422; code: string; message: string };

/**
 * Whether `action` may run on a draft in `status` by `actorId`.
 * An author is anyone who created or edited the draft; an author never decides on it, except the
 * Super Admin (D-193, D-199; for everybody else TD-007).
 */
export function actionDenial(action: DraftAction, draft: { status: DraftStatus; authorIds: readonly string[] }, actorId: string, superAdmin = false): ActionDenial | null {
  const closed = !OPEN_DRAFT_STATUSES.includes(draft.status);
  if (closed) return { status: 409, code: "DRAFT_CLOSED", message: "This draft can no longer be changed" };
  switch (action) {
    case "edit":
    case "withdraw":
      return null;
    case "submit":
      return draft.status === "draft" ? null : { status: 409, code: "DRAFT_NOT_SUBMITTABLE", message: "Only an unsubmitted draft can be sent for approval" };
    case "approve":
    case "reject":
      if (draft.status !== "pending_approval") return { status: 409, code: "DRAFT_NOT_PENDING", message: "The draft is not waiting for approval" };
      if (draft.authorIds.includes(actorId) && !superAdmin) return { status: 403, code: "SELF_APPROVAL_REJECTED", message: "An author of a draft cannot decide on it" };
      return null;
  }
}

/** The status an action leaves the draft in. An edit always returns it to `draft`, which voids any approval. */
export function statusAfter(action: DraftAction): DraftStatus {
  return ({ edit: "draft", submit: "pending_approval", withdraw: "withdrawn", approve: "approved", reject: "rejected" } as const)[action];
}

/** `self`: the approver also wrote or edited the draft. Only the Super Admin can give such an approval. */
export const approvalKind = (authorIds: readonly string[], approverId: string): "self" | "independent" =>
  authorIds.includes(approverId) ? "self" : "independent";

/**
 * An approval counts only for the revision it was given on. One of an own draft counts only for the Super Admin who gave
 * it: `reader` is the person who publishes or looks.
 */
export function approvalIsValid(
  draft: { status: DraftStatus; revision: number; authorIds: readonly string[] },
  approval: { decision: string; draftRevision: number; approverId: string } | null,
  reader?: { actorId: string; superAdmin: boolean },
): boolean {
  return (
    draft.status === "approved" &&
    approval !== null &&
    approval.decision === "approved" &&
    approval.draftRevision === draft.revision &&
    (approvalKind(draft.authorIds, approval.approverId) === "independent" || (reader?.superAdmin === true && reader.actorId === approval.approverId))
  );
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isConfigUuid = (value: unknown): value is string => typeof value === "string" && UUID_RE.test(value);
export const isSettingKey = (value: unknown): value is string => typeof value === "string" && /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(value) && value.length <= 100;

/** Free text an operator wrote: trimmed, bounded, or null when empty. */
export function configText(value: unknown, max = 500): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim();
  return text ? text.slice(0, max) : null;
}

export function configRevision(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 ? value : null;
}

/** One tier of a tariff schedule (Decision D-159): only `upTo` and `percent`, each short text, a number or, for `upTo`, null. */
function tierShape(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const tier = value as Record<string, unknown>;
  const part = (v: unknown) => (typeof v === "string" && v.length <= 40) || (typeof v === "number" && Number.isFinite(v));
  return Object.keys(tier).every((k) => k === "upTo" || k === "percent") && (tier.upTo === null || part(tier.upTo)) && (tier.percent === undefined || part(tier.percent));
}

/** Weekly hours (Decision D-262): weekdays only, each null or an opening and a closing time as short texts. */
function weekShape(value: object): boolean {
  const days = Object.entries(value);
  const time = (v: unknown) => typeof v === "string" && v.length <= 5;
  return days.length > 0 && days.every(([day, hours]) => (WEEKDAYS as readonly string[]).includes(day)
    && (hours === null || (typeof hours === "object" && Object.keys(hours).length === 2 && time(hours.open) && time(hours.close))));
}

/**
 * A proposed value: a number, text, a list of texts, a list of tariff tiers or weekly hours, small
 * enough to store. Typed checks are config-service's.
 */
export function configValueShape(value: unknown): boolean {
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value === "string") return value.length <= 200;
  if (value && typeof value === "object" && !Array.isArray(value)) return weekShape(value);
  if (!Array.isArray(value) || value.length > 50) return false;
  return value.every((v) => typeof v === "string" && v.length <= 20) || value.every(tierShape);
}

/** The database returns the keys of an object in its own order, so the order means nothing. */
export const sameConfigValue = (a: unknown, b: unknown): boolean => isDeepStrictEqual(a, b);

/** The draft set of a publication: 1 to 50 distinct ids. */
export function publicationDraftIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 50 || !value.every(isConfigUuid)) return null;
  const ids = [...new Set(value.map((v) => (v as string).toLowerCase()))];
  return ids.length === value.length ? ids.sort() : null;
}
