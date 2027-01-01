/**
 * What the answer to an Admin command proves.
 *
 * - `ok`: the service accepted it.
 * - `refused`: it was certainly not executed.
 * - `unauthenticated`: it was not executed; whether the Admin session ended is checked separately.
 * - `unknown`: it may have been executed. Nobody may send it again before reading the state.
 */
export type CommandOutcome = "ok" | "refused" | "unauthenticated" | "unknown";

/**
 * Server failures that are raised before anything is sent, or before anything is stored.
 * `*_COMMAND_UNAVAILABLE`: the panel answers it only when no connection to the service existed, or
 * before it tried; everything later is `COMMAND_OUTCOME_UNKNOWN` (lib/command-delivery.ts).
 */
const NOT_EXECUTED = new Set([
  "PERMISSION_LOOKUP_FAILED",
  "MARKET_COMMAND_UNCONFIGURED",
  "MARKET_COMMAND_UNAVAILABLE",
  "KYC_COMMAND_UNAVAILABLE",
  "ADMIN_COMMAND_UNCONFIGURED",
  "FINANCIAL_COMMAND_DISABLED", // answered before the operator token is read, by the panel and by the service
  "SIGNING_KEYS_STALE",
  "CONFIG_UNAVAILABLE",
  // Opportunity and competition: a published setting is missing or wrong, or no code can be asked for.
  // Raised inside the transaction of the command, which is then rolled back whole.
  "CONFIGURATION_UNAVAILABLE",
  "CONFIGURATION_INVALID",
  "CONFIRMATION_NOT_AVAILABLE",
  "SYNTHETIC_STANDING_UNAVAILABLE", // opportunity and contract: asked before the decision begins (D-362)
  "DEAD_LETTERS_UNAVAILABLE", // opportunity: the queue was not read, so no event was applied
  "INVOICE_SOURCE_UNAVAILABLE", // contract: the invoice is read before a confirmation is stored
  // Configuration (lib/config-admin.ts): no lock, so the publication never began; no connection to
  // config-service. A publication that was already claimed answers PUBLICATION_OUTCOME_UNKNOWN instead.
  "PUBLICATION_LOCK_UNAVAILABLE",
  "CONFIG_COMMAND_UNAVAILABLE",
  "CONFIG_COMMAND_UNCONFIGURED",
  "PROVIDER_NOT_ENABLED", // identity: the service is switched off, so nothing was asked
  "IDENTITY_READ_UNAVAILABLE",
  "IDENTITY_UNAVAILABLE", // the operator was not confirmed, so the panel wrote nothing
  // Communications: the panel found no service to ask, or the service refused before it stored or sent.
  "COMMUNICATIONS_COMMAND_UNAVAILABLE",
  "ADMIN_AUTHORITY_NOT_CONFIGURED",
  "VERIFICATION_DISABLED",
  "CHANNEL_DISABLED",
  "VERIFICATION_TEXT_NOT_APPROVED",
  "CONTACT_KEYS_UNAVAILABLE",
]);

/**
 * Unknown with any status. `OPERATOR_TOKEN_REPLAYED`: a request with this one-time token had arrived
 * before, and that one may have run. `PUBLICATION_STATE_INCONSISTENT`: a version was published, and its
 * drafts do not show it.
 */
const UNKNOWN = new Set(["COMMAND_OUTCOME_UNKNOWN", "OPERATOR_TOKEN_REPLAYED", "PUBLICATION_OUTCOME_UNKNOWN", "PUBLICATION_STATE_INCONSISTENT"]);

/** A server failure that is not listed above is unknown. Status 0 is a broken connection or a redirect. */
export function commandOutcome(status: number, code: string | null): CommandOutcome {
  if (code !== null && UNKNOWN.has(code)) return "unknown";
  if (status >= 200 && status < 300) return "ok";
  if (status === 401) return "unauthenticated";
  if (code !== null && NOT_EXECUTED.has(code)) return "refused";
  if (status === 0 || status === 408 || status >= 500) return "unknown";
  return "refused";
}

/** Line for a refusal whose code has no text of its own; null when the status says nothing more. */
export function refusalMessage(status: number): string | null {
  if (status === 403) return "مجوز این عملیات برای حساب شما ثبت نشده است. درخواست ثبت نشد.";
  if (status === 409) return "وضعیت این مورد تغییر کرده است و درخواست ثبت نشد. وضعیت تازه را بررسی کنید.";
  if (status === 429) return "تعداد درخواست‌ها بیش از حد مجاز است و این درخواست ثبت نشد. کمی بعد دوباره تلاش کنید.";
  return null;
}
