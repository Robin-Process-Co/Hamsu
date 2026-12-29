/**
 * Sends the mobile access code that identity-service generated and will check itself. The text is
 * the published template `registration.access_code` (D-287); the code is passed to the provider and is
 * never stored, logged or published.
 * It needs its own switch, the Magfa switch, the credentials and the sender line, but not the Panel
 * enable of operational SMS, so it releases no queued message. One message key sends once.
 *
 * The code that confirms an announced result (D-291) goes the same way, with its own switch and
 * kind. It is sent only with a published `confirmation.code`: no other text stands in for it.
 */
import { getPool, query } from "../infra/db";
import { badRequest, conflict } from "../infra/errors";
import { magfaSms, storedSender, type MagfaAdapter } from "./magfa";
import type { ChannelProvider } from "./providers";
import { renderTemplate } from "./templates";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MOBILE = /^09\d{9}$/;
const CODE = /^\d{4,8}$/;

const KINDS = {
  access_code: { setting: "NOTIFICATION_ACCESS_CODE_SMS_ENABLED", template: "registration.access_code", code: CODE, digits: "4 to 8" },
  result_confirmation: { setting: "NOTIFICATION_RESULT_CONFIRMATION_SMS_ENABLED", template: "confirmation.code", code: /^\d{6}$/, digits: "6" },
};
export type CodeKind = keyof typeof KINDS;

/** The approved text (D-287), used if no published version can be found. */
export const accessCodeText = (code: string) => `همسو\nکد تأیید شماره موبایل: ${code}\nاین کد را به کسی ندهید.`;

export type AccessCodeAnswer = {
  outcome: "accepted" | "refused" | "unavailable" | "unknown";
  errorCode?: string;
  providerMessageId?: string;
};

type Row = { kind: CodeKind; recipient: string; outcome: string; errorCode: string | null; providerMessageId: string | null };

function answer(row: Omit<Row, "recipient" | "kind">): AccessCodeAnswer {
  // A send that never recorded its result is unknown, never a reason to send again.
  const outcome = row.outcome === "sending" ? "unknown" : (row.outcome as AccessCodeAnswer["outcome"]);
  return {
    outcome,
    ...(row.errorCode ? { errorCode: row.errorCode } : {}),
    ...(row.providerMessageId ? { providerMessageId: row.providerMessageId } : {}),
  };
}

let replacement: (ChannelProvider & Partial<MagfaAdapter>) | null = null;

/** For tests that run the built service: replaces the provider. No setting or request can reach it. */
export function setAccessCodeProvider(provider: (ChannelProvider & Partial<MagfaAdapter>) | null): void {
  replacement = provider;
}

export async function sendAccessCode(
  input: { message_key?: unknown; recipient?: unknown; code?: unknown },
  provider: ChannelProvider & Partial<MagfaAdapter> = replacement ?? magfaSms,
  kind: CodeKind = "access_code",
): Promise<AccessCodeAnswer> {
  const rules = KINDS[kind];
  const { message_key: key, recipient, code } = input ?? {};
  // The messages are fixed: no answer repeats what was sent in.
  if (typeof key !== "string" || !UUID.test(key)) throw badRequest("VALIDATION_FAILED", "message_key must be a UUID");
  if (typeof recipient !== "string" || !MOBILE.test(recipient)) throw badRequest("VALIDATION_FAILED", "recipient must be a mobile number");
  if (typeof code !== "string" || !rules.code.test(code)) throw badRequest("VALIDATION_FAILED", `code must be ${rules.digits} digits`);
  const masked = `+98******${recipient.slice(-4)}`;

  const stored = async () => (await query<Row>(
    `SELECT kind, recipient_masked AS recipient, outcome, error_code AS "errorCode",
            provider_message_id AS "providerMessageId" FROM sms_access_code_send WHERE message_key = $1`,
    [key],
  ))[0];
  const repeat = (row: Row) => {
    if (row.recipient !== masked || row.kind !== kind) throw conflict("MESSAGE_KEY_REUSED", "message_key was used for another message");
    return answer(row);
  };
  const known = await stored();
  if (known) return repeat(known);

  // Nothing is recorded while sending is not possible, so the same key can be used later.
  if (process.env[rules.setting] !== "true" || provider.enabled?.() === false) {
    return { outcome: "unavailable", errorCode: "SMS_SENDING_DISABLED" };
  }
  if (provider.hasCredentials?.() === false || !(await storedSender())) {
    return { outcome: "unavailable", errorCode: "SMS_PROVIDER_NOT_CONFIGURED" };
  }
  // Read before the key is claimed: a failing read records nothing, and the key can be used again.
  const template = await renderTemplate(getPool(), rules.template, "sms", { code });
  const text = template?.body ?? (kind === "access_code" ? accessCodeText(code) : null);
  if (text === null) return { outcome: "unavailable", errorCode: "SMS_TEXT_NOT_APPROVED" };
  const claimed = await query(
    "INSERT INTO sms_access_code_send (message_key, recipient_masked, kind) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING message_key",
    [key, masked, kind],
  );
  if (claimed.length === 0) return repeat(await stored());

  const result = await provider.send({ to: `+98${recipient.slice(1)}`, subject: null, text, messageKey: key });
  const row = {
    outcome: result.outcome,
    errorCode: "errorCode" in result ? result.errorCode : null,
    providerMessageId: result.outcome === "accepted" ? result.providerMessageId : null,
  };
  await query(
    "UPDATE sms_access_code_send SET outcome = $2, error_code = $3, provider_message_id = $4 WHERE message_key = $1",
    [key, row.outcome, row.errorCode, row.providerMessageId],
  );
  return answer(row);
}
