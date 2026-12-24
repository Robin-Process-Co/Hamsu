/**
 * What the answer to an Admin command proves.
 *
 * - `ok`: the service accepted it.
 * - `refused`: it was certainly not executed.
 * - `unauthenticated`: it was not executed; whether the Admin session ended is checked separately.
 * - `unknown`: it may have been executed. Nobody may send it again before reading the state.
 */
export type CommandOutcome = "ok" | "refused" | "unauthenticated" | "unknown";

/** Server failures that are raised before anything is sent, or before anything is stored. */
const NOT_EXECUTED = new Set([
  "PERMISSION_LOOKUP_FAILED",
  "MARKET_COMMAND_UNCONFIGURED",
  "ADMIN_COMMAND_UNCONFIGURED",
  "OPERATOR_TOKEN_UNAVAILABLE",
  "SIGNING_KEYS_STALE",
  "CONFIG_UNAVAILABLE",
  "IDENTITY_READ_UNAVAILABLE",
  "IDENTITY_UNAVAILABLE", // the operator was not confirmed, so the panel wrote nothing (PR 50)
]);

/**
 * `*_COMMAND_UNAVAILABLE` also covers a timeout after the command was sent, so it is unknown,
 * like every other server failure that is not listed above. Status 0 is a broken connection.
 */
export function commandOutcome(status: number, code: string | null): CommandOutcome {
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
