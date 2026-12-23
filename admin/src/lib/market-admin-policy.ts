/**
 * Marketplace command catalogue for the Admin backend (Decisions D-058 / D-059).
 *
 * Every marketplace write goes to a main-platform command API; the Admin backend never
 * writes marketplace tables. A command is dispatched only when rbac.md §15 defines its
 * permission key and the operator holds that key right now.
 *
 * Approved keys: `opportunity:cancel` (Decision D-075) and the four catalog and document keys
 * of Decision D-149. No role holds the D-149 keys by default, the Super Admin included: each
 * operator needs an explicit grant. The remaining commands have no approved key and stay
 * refused for everyone until the owner records one and it is supplied as
 * `MARKET_COMMAND_KEY_<COMMAND>`.
 */

export type MarketCommand =
  | "opportunity.review"
  | "opportunity.approve"
  | "opportunity.reject"
  | "opportunity.cancel"
  | "competition.view"
  | "offer.invalidate"
  | "catalog.read"
  | "catalog.manage"
  | "catalog.publish_template"
  | "document.review";

export const MARKET_COMMANDS: readonly MarketCommand[] = [
  "opportunity.review", "opportunity.approve", "opportunity.reject", "opportunity.cancel", "competition.view", "offer.invalidate",
  "catalog.read", "catalog.manage", "catalog.publish_template", "document.review",
];

const APPROVED_KEYS: Partial<Record<MarketCommand, string>> = {
  "opportunity.cancel": "opportunity:cancel",
  "catalog.read": "catalog:view",
  "catalog.manage": "catalog:manage",
  "catalog.publish_template": "catalog:publish",
  "document.review": "opportunity_document:review",
};

const KEY_RE = /^[a-z][a-z0-9_]*(:[a-z][a-z0-9_]*)+$/;

/** The approved Permission Catalog key for a command, or null while it is still OPEN. */
export function marketPermissionKey(command: MarketCommand, env: Record<string, string | undefined> = process.env): string | null {
  const approved = APPROVED_KEYS[command];
  if (approved) return approved;
  const configured = env[`MARKET_COMMAND_KEY_${command.toUpperCase().replace(/\./g, "_")}`]?.trim();
  return configured && KEY_RE.test(configured) ? configured : null;
}

export type MarketService = "opportunity" | "competition";

export function marketCommandService(command: MarketCommand): MarketService {
  return command === "competition.view" || command === "offer.invalidate" ? "competition" : "opportunity";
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

const LIST_PARAMS = ["limit", "cursor", "state", "phase"] as const;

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
