/** Decides a locked refresh without calling Keycloak twice. */
export type RefreshRace = "reuse" | "rotate" | "revoke";

export function decideRefresh(input: {
  accessExpiresAt: Date | null;
  now: Date;
  keycloakRejectedCurrentToken: boolean;
  ciphertextChangedWhileWaiting: boolean;
}): RefreshRace {
  if (input.ciphertextChangedWhileWaiting) return "reuse";
  if (input.keycloakRejectedCurrentToken) return "revoke";
  if (input.accessExpiresAt && input.accessExpiresAt.getTime() - input.now.getTime() > 60_000) {
    return "reuse";
  }
  return "rotate";
}
