/**
 * Magfa HTTP v2 adapter (proposals/T15-communications.md §3A). Off unless
 * `MAGFA_SMS_ENABLED=true`, `MAGFA_SETTINGS_FILE` holds complete credentials and the Admin
 * Panel holds a sender line.
 * Nothing here logs: the request carries the number, the text and the credentials.
 */
import { createHash } from "crypto";
import { readFileSync } from "fs";
import { query } from "../infra/db";
import type { ChannelProvider, DeliveryReport, SendResult } from "./providers";

const BASE_URL = "https://sms.magfa.com/api/http/sms/v2";
const TIMEOUT_MS = 20_000;
/**
 * The guide's codes that say the message was not taken (proposals/T15-communications.md §3A.1).
 * Any other code, 15 among them, and any answer with a server error leave the outcome unknown.
 */
const NOT_TAKEN = new Set([1, 2, 3, 4, 6, 8, 13, 14, 16, 17, 18, 19, 20, 22, 23, 25, 27, 28, 29, 30, 31, 33, 34, 35,
  101, 102, 103, 104, 105, 106, 107, 108, 109, 110]);
const NEVER_CONNECTED = ["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED"];

type Credentials = { domain: string; username: string; password: string };

/**
 * The caller's message id (`uid`), derived from the stable message key so that it is the same
 * after a restart without being stored. 52 bits keep it exact as a JSON number.
 */
export function magfaUid(messageKey: string): number {
  return parseInt(createHash("sha256").update(messageKey).digest("hex").slice(0, 13), 16);
}

/** Read on every call, so a rotated file applies without a restart. A missing or incomplete file is "not configured". */
function credentials(): Credentials | undefined {
  if (!process.env.MAGFA_SETTINGS_FILE) return undefined;
  try {
    const s = JSON.parse(readFileSync(process.env.MAGFA_SETTINGS_FILE, "utf8")) as Partial<Credentials>;
    return [s.domain, s.username, s.password].every((v) => typeof v === "string" && v !== "") ? (s as Credentials) : undefined;
  } catch {
    return undefined;
  }
}

/** The sender line the Admin Panel holds. */
export async function storedSender(provider = "magfa"): Promise<string | null> {
  return (await query<{ sender: string | null }>("SELECT sender FROM sms_provider WHERE provider_key = $1", [provider]))[0]?.sender ?? null;
}

const switchedOn = () => process.env.MAGFA_SMS_ENABLED === "true";

export type MagfaAdapter = ChannelProvider & {
  hasCredentials(): boolean;
  /** `GET /balance`: sends nothing. */
  balance(): Promise<{ ok: true; balance: string } | { ok: false; errorCode: string }>;
};

/** Message ids are `long`: kept as text, since a JSON number would lose digits above 2^53. */
const parseAnswer = (text: string): any => JSON.parse(text.replace(/"(id|mid|balance)"\s*:\s*(-?\d+(?:\.\d+)?)/g, '"$1":"$2"'));

export function createMagfaSms(fetchImpl: typeof fetch = fetch, senderLine: () => Promise<string | null> = storedSender): MagfaAdapter {
  async function call(s: Credentials, path: string, body?: unknown): Promise<any> {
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
    // A server error says nothing about whether the message was taken, whatever its body states.
    if (response.status >= 500 && body) throw new Error("server error");
    return answer;
  }

  const refusal = (code: number): SendResult =>
    ({ outcome: NOT_TAKEN.has(code) ? "refused" : "unknown", errorCode: `MAGFA_${code}` });

  return {
    name: "magfa",
    enabled: switchedOn,
    hasCredentials: () => credentials() !== undefined,

    async balance() {
      const s = credentials();
      if (!s) return { ok: false, errorCode: "SMS_PROVIDER_NOT_CONFIGURED" };
      try {
        const answer = await call(s, "balance");
        if (answer.status !== 0) return { ok: false, errorCode: `MAGFA_${answer.status}` };
        return /^-?\d+$/.test(String(answer.balance))
          ? { ok: true, balance: String(answer.balance) }
          : { ok: false, errorCode: "MAGFA_NO_ANSWER" };
      } catch {
        return { ok: false, errorCode: "MAGFA_NO_ANSWER" };
      }
    },

    async send({ to, text, messageKey }): Promise<SendResult> {
      const s = switchedOn() ? credentials() : undefined;
      // A sender that cannot be read is a refusal to send, not an unknown outcome: no call was made.
      const sender = s ? await senderLine().catch(() => null) : null;
      if (!s || !sender) return { outcome: "unavailable", errorCode: "SMS_PROVIDER_NOT_CONFIGURED" };
      let answer: any;
      try {
        answer = await call(s, "send", {
          senders: [sender], recipients: [to], messages: [text], uids: [magfaUid(messageKey)],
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
      // Status queries of messages already sent go on when sending is switched off.
      const s = credentials();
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
