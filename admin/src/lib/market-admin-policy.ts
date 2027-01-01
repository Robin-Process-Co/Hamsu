/**
 * Marketplace command catalogue for the Admin backend (Decisions D-058 / D-059).
 *
 * Every marketplace write goes to a main-platform command API; the Admin backend never
 * writes marketplace tables. A command is dispatched only when rbac.md §15 defines its
 * permission key and the operator holds that key right now.
 *
 * Open commands: `opportunity:cancel` (Decision D-075), the four catalog and document keys of
 * Decision D-149, and the two reads `opportunity:review` (D-191) and `competition:monitor`
 * (D-192). The Super Admin holds them without a grant (D-189); any other operator
 * needs an explicit grant per key. The same holds for the three review keys of Decision D-323;
 * closing a review case is not released, because what follows it is not decided. The remaining commands are not released and stay refused
 * for everyone. A key becomes usable only through a recorded owner decision and a change to
 * `APPROVED_KEYS`; no configuration value can add one.
 *
 * One exception, D-362 item 1: approve and reject are open to the Super Admin alone on the Iranian Test/Stage
 * server (`lib/stage-review.ts`). Their keys stay unapproved here, and no grant of them counts anywhere.
 */

export type MarketCommand =
  | "opportunity.review"
  | "opportunity.approve"
  | "opportunity.reject"
  | "opportunity.cancel"
  | "competition.view"
  | "offer.invalidate"
  | "result_confirmation.view"
  | "result_confirmation.review"
  | "result_confirmation.extend"
  | "result_confirmation.cancel"
  | "catalog.read"
  | "catalog.manage"
  | "catalog.publish_template"
  | "document.review";

export const MARKET_COMMANDS: readonly MarketCommand[] = [
  "opportunity.review", "opportunity.approve", "opportunity.reject", "opportunity.cancel", "competition.view", "offer.invalidate",
  "result_confirmation.view", "result_confirmation.review", "result_confirmation.extend", "result_confirmation.cancel",
  "catalog.read", "catalog.manage", "catalog.publish_template", "document.review",
];

const APPROVED_KEYS: Partial<Record<MarketCommand, string>> = {
  "opportunity.review": "opportunity:review",
  "opportunity.cancel": "opportunity:cancel",
  "competition.view": "competition:monitor",
  "result_confirmation.view": "result_confirmation:view",
  "result_confirmation.review": "result_confirmation:review",
  "result_confirmation.extend": "result_confirmation:extend",
  "catalog.read": "catalog:view",
  "catalog.manage": "catalog:manage",
  "catalog.publish_template": "catalog:publish",
  "document.review": "opportunity_document:review",
};

/** The approved Permission Catalog key for a command, or null while it is still OPEN. */
export function marketPermissionKey(command: MarketCommand): string | null {
  return Object.prototype.hasOwnProperty.call(APPROVED_KEYS, command) ? APPROVED_KEYS[command] ?? null : null;
}

const STAGE_REVIEW_KEYS: Partial<Record<MarketCommand, string>> = {
  "opportunity.approve": "opportunity:approve",
  "opportunity.reject": "opportunity:reject",
};

/** The key that names a command of D-362 item 1 to the service, or null. It authorizes nobody by itself. */
export function stageReviewKey(command: MarketCommand): string | null {
  return Object.prototype.hasOwnProperty.call(STAGE_REVIEW_KEYS, command) ? STAGE_REVIEW_KEYS[command] ?? null : null;
}

export type MarketService = "opportunity" | "competition";

export function marketCommandService(command: MarketCommand): MarketService {
  return command === "competition.view" || command === "offer.invalidate" || command.startsWith("result_confirmation.") ? "competition" : "opportunity";
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isMarketUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/** Free-text reason recorded with a command: trimmed, 3 to 2000 characters, or null. */
export function marketReason(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text.length >= 3 && text.length <= 2000 ? text : null;
}

const CATALOG_LISTS = ["units", "packaging", "delivery-bases"] as const;

/** One of the three catalog reference lists, or null. */
export function marketCatalogList(value: unknown): (typeof CATALOG_LISTS)[number] | null {
  return (CATALOG_LISTS as readonly unknown[]).includes(value) ? (value as (typeof CATALOG_LISTS)[number]) : null;
}

/** A JSON object body from the browser, or null. Its content is validated by the owning service. */
export function marketObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

const LIST_PARAMS = ["limit", "cursor", "state", "phase", "attention"] as const;

/** Only the documented list parameters are forwarded; anything else from the browser is dropped. */
export function marketListQuery(query: Record<string, string | string[] | undefined>): string {
  const params = new URLSearchParams();
  for (const name of LIST_PARAMS) {
    const raw = query[name];
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (typeof value === "string" && value !== "" && value.length <= 200) params.set(name, value);
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}
