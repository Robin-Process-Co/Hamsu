/**
 * Finnotech group SMS adapter (D-351; proposals/T15-communications.md §3A.2): `finnotext` sends,
 * `finnotextInquiry` reads the status. Off unless `FINNOTECH_SMS_ENABLED=true`,
 * `FINNOTECH_SMS_TOKEN_FILE` holds a usable token and the Admin Panel holds a sender line.
 * The client secret stays with identity-service, which renders only a token for these two scopes.
 * Nothing here logs: the request carries the number, the text and the token.
 */
import { createHash, randomBytes } from "crypto";
import { readFileSync } from "fs";
import { FINNOTECH_HOSTS } from "@hamsu/shared";
import { storedSender } from "./magfa";
import type { ChannelProvider, DeliveryReport, SendResult } from "./providers";

const SEND_SCOPE = "facility:finnotext:post";
const INQUIRY_SCOPE = "facility:finnotext-inquiry:get";
const TIMEOUT_MS = 20_000;
/** A token about to expire is not used. */
const EXPIRY_MARGIN_MS = 30_000;
const NEVER_CONNECTED = ["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED"];

type Token = { accessToken: string; clientId: string; baseUrl: string };

/**
 * The provider's `trackId` of a send (at most 40 alphanumeric characters), derived from the stable
 * message key so that the status of a send with an unknown outcome can still be asked.
 */
export function finnotechTrackId(messageKey: string): string {
  return createHash("sha256").update(messageKey).digest("hex").slice(0, 32);
}

/** Read on every call, never kept. Missing, expired or without the scope is "not configured". */
function token(scope: string): Token | undefined {
  if (!process.env.FINNOTECH_SMS_TOKEN_FILE) return undefined;
  try {
    const t = JSON.parse(readFileSync(process.env.FINNOTECH_SMS_TOKEN_FILE, "utf8")) as Record<string, unknown>;
    const usable = typeof t.accessToken === "string" && t.accessToken !== ""
      && typeof t.clientId === "string" && /^[A-Za-z0-9._-]{1,100}$/.test(t.clientId)
      && (Object.values(FINNOTECH_HOSTS) as unknown[]).includes(t.baseUrl)
      && Array.isArray(t.scopes) && t.scopes.includes(scope)
      && Date.parse(String(t.expiresAt)) > Date.now() + EXPIRY_MARGIN_MS;
    return usable ? (t as unknown as Token) : undefined;
  } catch {
    return undefined;
  }
}

const switchedOn = () => process.env.FINNOTECH_SMS_ENABLED === "true";
/** The provider's error code, only when it looks like one: never its free text. */
const codeOf = (answer: any, status: number) => {
  const code = answer?.error?.code;
  return `FINNOTECH_${typeof code === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(code) ? code : status}`;
};

export type FinnotechAdapter = ChannelProvider & { hasCredentials(): boolean };

export function createFinnotechSms(
  fetchImpl: typeof fetch = fetch,
  senderLine: () => Promise<string | null> = () => storedSender("finnotech"),
): FinnotechAdapter {
  async function call(t: Token, service: string, query: Record<string, string>, body?: unknown) {
    const url = `${t.baseUrl}/facility/v2/clients/${encodeURIComponent(t.clientId)}/${service}?${new URLSearchParams(query)}`;
    const response = await fetchImpl(url, {
      method: body ? "POST" : "GET",
      headers: {
        authorization: `Bearer ${t.accessToken}`,
        accept: "application/json",
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await response.text();
    let answer: any;
    try {
      answer = JSON.parse(text);
    } catch {
      answer = undefined;
    }
    return { status: response.status, answer };
  }

  return {
    name: "finnotech",
    enabled: switchedOn,
    hasCredentials: () => token(SEND_SCOPE) !== undefined,

    async send({ to, text, messageKey }): Promise<SendResult> {
      const t = switchedOn() ? token(SEND_SCOPE) : undefined;
      // A sender that cannot be read is a refusal to send, not an unknown outcome: no call was made.
      const sender = t ? await senderLine().catch(() => null) : null;
      if (!t || !sender) return { outcome: "unavailable", errorCode: "SMS_PROVIDER_NOT_CONFIGURED" };
      const trackId = finnotechTrackId(messageKey);
      let reply: { status: number; answer: any };
      try {
        reply = await call(t, "finnotext", { trackId }, { from: sender, to: [to], message: [text] });
      } catch (err) {
        const code = (err as { cause?: { code?: string } }).cause?.code ?? "";
        return NEVER_CONNECTED.includes(code)
          ? { outcome: "refused", errorCode: "FINNOTECH_UNREACHABLE" }
          : { outcome: "unknown", errorCode: "FINNOTECH_NO_ANSWER" };
      }
      const { status, answer } = reply;
      // The token or the server is not accepted: the provider took nothing.
      if (status === 401 || status === 403) return { outcome: "unavailable", errorCode: "FINNOTECH_ACCESS_REFUSED" };
      // Only the documented rejections are definite: a server error is not, whatever its body states.
      if (status === 400 || (status === 200 && answer?.status === "FAILED")) return { outcome: "refused", errorCode: codeOf(answer, status) };
      if (status !== 200 || answer?.status !== "DONE") return { outcome: "unknown", errorCode: "FINNOTECH_NO_ANSWER" };
      // Invalid numbers are dropped from the list: none left means the message was not taken.
      if (Number(answer.result?.numberOfRecords) === 0) return { outcome: "refused", errorCode: "FINNOTECH_NUMBER_REFUSED" };
      return { outcome: "accepted", providerMessageId: trackId };
    },

    /** Status only. A message that is not found, or cannot be reported, stays `unknown`. */
    async report({ providerMessageId, messageKey }): Promise<DeliveryReport> {
      // Status queries of messages already sent go on when sending is switched off.
      const t = token(INQUIRY_SCOPE);
      if (!t) return { state: "unknown" };
      try {
        const { status, answer } = await call(t, "finnotextInquiry", {
          // The inquiry has its own trackId, unique per call.
          trackId: randomBytes(16).toString("hex"),
          inquiryTrackId: providerMessageId ?? finnotechTrackId(messageKey),
        });
        if (status !== 200 || answer?.status !== "DONE") return { state: "unknown" };
        // One number per send, so one entry.
        const delivery = answer.result?.messages_status?.[0]?.status;
        if (delivery === 24) return { state: "delivered" };
        if (delivery === -1) return { state: "failed" };
        // 10 is "sent with an error": it proves neither delivery nor failure.
        if (delivery === 0 || delivery === 1 || delivery === 10) return { state: "submitted" };
        return { state: "unknown" };
      } catch {
        return { state: "unknown" };
      }
    },
  };
}

export const finnotechSms = createFinnotechSms();
