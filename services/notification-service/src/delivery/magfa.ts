/**
 * Magfa HTTP v2 adapter (proposals/T15-communications.md §3A). Off unless
 * `MAGFA_SMS_ENABLED=true` and `MAGFA_SETTINGS_FILE` holds complete settings.
 * Nothing here logs: the request carries the number, the text and the credentials.
 */
import { createHash } from "crypto";
import { readFileSync } from "fs";
import type { ChannelProvider, DeliveryReport, SendResult } from "./providers";

const BASE_URL = "https://sms.magfa.com/api/http/sms/v2";
const TIMEOUT_MS = 20_000;
/** "Internal fault while sending": the guide does not say the message was not taken. */
const AMBIGUOUS_CODE = 15;
const NEVER_CONNECTED = ["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED"];

type Settings = { domain: string; username: string; password: string; sender: string };

/**
 * The caller's message id (`uid`), derived from the stable message key so that it is the same
 * after a restart without being stored. 52 bits keep it exact as a JSON number.
 */
export function magfaUid(messageKey: string): number {
  return parseInt(createHash("sha256").update(messageKey).digest("hex").slice(0, 13), 16);
}

/** Read on every call, so a rotated file applies without a restart. */
function settings(): Settings | undefined {
  if (process.env.MAGFA_SMS_ENABLED !== "true" || !process.env.MAGFA_SETTINGS_FILE) return undefined;
  try {
    const s = JSON.parse(readFileSync(process.env.MAGFA_SETTINGS_FILE, "utf8")) as Partial<Settings>;
    const complete = [s.domain, s.username, s.password, s.sender].every((v) => typeof v === "string" && v !== "");
    return complete ? (s as Settings) : undefined;
  } catch {
    return undefined;
  }
}

/** Message ids are `long`: kept as text, since a JSON number would lose digits above 2^53. */
const parseAnswer = (text: string): any => JSON.parse(text.replace(/"(id|mid)"\s*:\s*(-?\d+)/g, '"$1":"$2"'));

export function createMagfaSms(fetchImpl: typeof fetch = fetch): ChannelProvider {
  async function call(s: Settings, path: string, body?: unknown): Promise<any> {
    const credentials = Buffer.from(`${s.username}/${s.domain}:${s.password}`).toString("base64");
    const response = await fetchImpl(`${BASE_URL}/${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        authorization: `Basic ${credentials}`,
        accept: "application/json",
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const answer = parseAnswer(await response.text());
    if (typeof answer?.status !== "number") throw new Error("unreadable answer");
    return answer;
  }

  const refusal = (code: number): SendResult =>
    ({ outcome: code === AMBIGUOUS_CODE ? "unknown" : "refused", errorCode: `MAGFA_${code}` });

  return {
    name: "magfa",
    enabled: () => process.env.MAGFA_SMS_ENABLED === "true",

    async send({ to, text, messageKey }): Promise<SendResult> {
      const s = settings();
      if (!s) return { outcome: "unavailable", errorCode: "SMS_PROVIDER_NOT_CONFIGURED" };
      let answer: any;
      try {
        answer = await call(s, "send", {
          senders: [s.sender], recipients: [to], messages: [text], uids: [magfaUid(messageKey)],
        });
      } catch (err) {
        const code = (err as { cause?: { code?: string } }).cause?.code ?? "";
        return NEVER_CONNECTED.includes(code)
          ? { outcome: "refused", errorCode: "MAGFA_UNREACHABLE" }
          : { outcome: "unknown", errorCode: "MAGFA_NO_ANSWER" };
      }
      if (answer.status !== 0) return refusal(answer.status);
      const message = answer.messages?.[0];
      if (typeof message?.status !== "number") return { outcome: "unknown", errorCode: "MAGFA_NO_RESULT" };
      if (message.status !== 0) return refusal(message.status);
      return message.id
        ? { outcome: "accepted", providerMessageId: String(message.id) }
        : { outcome: "unknown", errorCode: "MAGFA_NO_MESSAGE_ID" };
    },

    /** Lookup and delivery status. A message that is not found stays `unknown`, never resent. */
    async report({ providerMessageId, messageKey }): Promise<DeliveryReport> {
      const s = settings();
      if (!s) return { state: "unknown" };
      try {
        let mid = providerMessageId;
        if (!mid) {
          const found = await call(s, `mid/${magfaUid(messageKey)}`);
          if (found.status !== 0 || !(Number(found.mid) > 0)) return { state: "unknown" };
          mid = String(found.mid);
        }
        const answer = await call(s, `statuses/${encodeURIComponent(mid)}`);
        const delivery = answer.status === 0
          ? answer.dlrs?.find((d: { mid: unknown }) => String(d.mid) === mid)?.status
          : undefined;
        if (delivery === 1) return { state: "delivered" };
        if (delivery === 2 || delivery === 16) return { state: "failed" };
        if (delivery === 0 || delivery === 8) return { state: "submitted" };
        // Found by our own id: the provider holds it, even without a delivery report.
        return { state: providerMessageId ? "unknown" : "submitted" };
      } catch {
        return { state: "unknown" };
      }
    },
  };
}

export const magfaSms = createMagfaSms();
