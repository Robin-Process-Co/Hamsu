import type { NavWorkspaceKind } from "./registry";

/**
 * Account context shown in the shell. Only the account category from `session/me` is known
 * today; an organization name or role needs an approved contract, so it stays `null` live.
 * The context is display only: it never grants a capability, and Main has no switching contract.
 */
export type WorkspaceInfo = {
  kind: NavWorkspaceKind;
  /** Raw `accountCategory`, resolved through `dashboard:category.*`. */
  category: string | null;
  /** Authorized organization display name, when a contract supplies one. */
  organizationName: string | null;
};

export function workspaceFromCategory(category: string | null | undefined): WorkspaceInfo {
  return {
    kind: category === "legal_entity_operator" ? "organization" : "personal",
    category: category ?? null,
    organizationName: null,
  };
}
