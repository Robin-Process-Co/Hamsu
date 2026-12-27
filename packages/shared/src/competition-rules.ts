/**
 * Every competition rule version the services know. The configuration registry accepts no other
 * value, and a service refuses to bind or apply one it does not know: rules it cannot name are
 * rules it cannot enforce.
 */
export const KNOWN_RULE_VERSIONS: readonly string[] = ["competition-v1", "competition-v2"];

export function knownRuleVersion(ruleVersion: unknown): ruleVersion is string {
  return typeof ruleVersion === "string" && KNOWN_RULE_VERSIONS.includes(ruleVersion);
}

/**
 * Competition rule versions that carry mandatory full-offer allocation (Decision D-245; technical
 * determination TD-027). The version is bound to an opportunity at publication and locked at
 * `Active` (D-069), so a competition under an earlier version keeps the earlier rules for good.
 *
 * An explicit set, not a comparison: a later version states its own rules and is added here only
 * when it carries this one.
 */
export const FULL_OFFER_RULE_VERSIONS: ReadonlySet<string> = new Set(["competition-v2"]);

/** Whether every offer under `ruleVersion` is allocated its exact offered quantity or nothing. */
export function fullOfferAllocation(ruleVersion: string | null | undefined): boolean {
  return typeof ruleVersion === "string" && FULL_OFFER_RULE_VERSIONS.has(ruleVersion);
}
