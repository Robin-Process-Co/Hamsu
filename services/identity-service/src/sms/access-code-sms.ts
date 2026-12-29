import { createServiceTokenSource } from "@hamsu/shared";
import { toIranianDomesticMobile } from "../kyc/finnotech-kyc.client";

/**
 * Result of one send. `accepted`: the provider took the message, which is not delivery.
 * `refused` and `unavailable`: nothing was sent. `unknown`: it may have been sent.
 */
export type AccessCodeOutcome = "accepted" | "refused" | "unavailable" | "unknown";

const OUTCOMES: ReadonlySet<unknown> = new Set<AccessCodeOutcome>(["accepted", "refused", "unavailable", "unknown"]);
const SCOPE = "hamsu-notification-sms";
/** Above the provider timeout of notification-service, so that its own answer arrives first. */
const SEND_TIMEOUT_MS = 45_000;
/** No connection was made, so notification-service has not seen the request. */
const NOT_CONNECTED: ReadonlySet<unknown> = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"]);
/** Server errors that notification-service gives while it checks the caller, before anything else. */
const NOTHING_SENT: ReadonlySet<unknown> = new Set(["SERVICE_CALLER_UNCONFIGURED", "SERVICE_KEYS_UNAVAILABLE"]);

const tokens = createServiceTokenSource(() => ({
  tokenUrl: process.env.SERVICE_TOKEN_URL,
  clientId: process.env.SERVICE_CLIENT_ID,
  secretFile: process.env.SERVICE_CLIENT_SECRET_FILE,
}));

type CodeMessage = { messageKey: string; mobileE164: string; code: string };
/** Each kind has a switch, a route and an approved text of its own; none stands in for another (D-198 item 3). */
const KINDS = {
  access_code: { enabled: () => process.env.ACCESS_CODE_SMS_ENABLED === "true", route: "access-code" },
  undertaking_code: { enabled: () => process.env.UNDERTAKING_CODE_SMS_ENABLED === "true", route: "undertaking-code" },
  result_confirmation_code: { enabled: () => process.env.RESULT_CONFIRMATION_SMS_ENABLED === "true", route: "result-confirmation-code" },
} as const;
type Kind = keyof typeof KINDS;

export const accessCodeSmsReady = (): boolean => ready("access_code");
export const undertakingCodeSmsReady = (): boolean => ready("undertaking_code");
export const resultConfirmationSmsReady = (): boolean => ready("result_confirmation_code");

/** Closed unless the switch is exactly "true" and every setting is present. */
function ready(kind: Kind): boolean {
  return KINDS[kind].enabled() && Boolean(process.env.NOTIFICATION_INTERNAL_URL) && tokens.configured();
}

export const sendAccessCode = (input: CodeMessage): Promise<AccessCodeOutcome> => send("access_code", input);
/** The code that confirms the standing platform-fee undertaking (D-282). */
export const sendUndertakingCode = (input: CodeMessage): Promise<AccessCodeOutcome> => send("undertaking_code", input);
/** The code that confirms a competition result (D-291). */
export const sendResultConfirmationCode = (input: CodeMessage): Promise<AccessCodeOutcome> => send("result_confirmation_code", input);

/**
 * Hands one code to notification-service, which owns the text and the provider (Magfa, D-139
 * amendment 2026-12-25). `messageKey` is new for every code; repeating one sends nothing. There is no
 * retry and no other route: a second attempt could send a second message. Never logs the number or code.
 */
async function send(kind: Kind, input: CodeMessage): Promise<AccessCodeOutcome> {
  const result = await attempt(kind, input);
  console.log(JSON.stringify({ service: "identity-service", event: `${kind}_sms`, messageKey: input.messageKey, ...result }));
  return result.outcome;
}

async function attempt(kind: Kind, input: CodeMessage): Promise<{ outcome: AccessCodeOutcome; reason?: string }> {
  if (!ready(kind)) return { outcome: "unavailable", reason: "not_ready" };
  const recipient = toIranianDomesticMobile(input.mobileE164);
  if (!recipient) return { outcome: "refused", reason: "not_an_iranian_mobile" };
  let token: string;
  try {
    token = await tokens.get(SCOPE);
  } catch {
    return { outcome: "unavailable", reason: "no_service_token" };
  }
  let res: Response;
  try {
    res = await fetch(`${process.env.NOTIFICATION_INTERNAL_URL}/internal/v1/sms/${KINDS[kind].route}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ message_key: input.messageKey, recipient, code: input.code }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
  } catch (err) {
    const cause = (err as { cause?: { code?: unknown } }).cause?.code;
    return NOT_CONNECTED.has(cause) ? { outcome: "unavailable", reason: "not_connected" } : { outcome: "unknown", reason: "no_answer" };
  }
  const body = (await res.json().catch(() => null)) as { outcome?: unknown; code?: unknown } | null;
  if (res.ok) return OUTCOMES.has(body?.outcome) ? { outcome: body?.outcome as AccessCodeOutcome } : { outcome: "unknown", reason: "malformed_answer" };
  if (res.status === 401) tokens.forget(SCOPE);
  // A client error is answered before anything is sent. Any other server error may come after it.
  return { outcome: res.status < 500 || NOTHING_SENT.has(body?.code) ? "unavailable" : "unknown", reason: `http_${res.status}` };
}
