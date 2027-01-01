/** Who is told what concerns a trading party (TD-034). identity-service answers with account ids only. */
import { createServiceTokenSource } from "@hamsu/shared";

export type RecipientsPort = { accountsOf(partyId: string): Promise<string[]> };

const SCOPE = "hamsu-party-recipients-read";
const CONTACT_SCOPE = "hamsu-account-contact-read";
const TIMEOUT_MS = 5000; // architecture.md §3.1

const tokens = createServiceTokenSource(() => ({
  tokenUrl: process.env.SERVICE_TOKEN_URL,
  clientId: process.env.SERVICE_CLIENT_ID,
  secretFile: process.env.SERVICE_CLIENT_SECRET_FILE,
}));

/** Every failure is thrown, so that the event is retried and no recipient is silently dropped. */
export const httpRecipientsPort: RecipientsPort = {
  async accountsOf(partyId) {
    const base = process.env.IDENTITY_BASE_URL;
    if (!base) throw new Error("IDENTITY_BASE_URL is not set");
    const res = await fetch(`${base}/internal/identity/party-recipients/${partyId}`, {
      headers: { authorization: `Bearer ${await tokens.get(SCOPE)}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 401) tokens.forget(SCOPE);
    const body = (await res.json().catch(() => null)) as { accounts?: Array<{ userAccountId?: unknown }> } | null;
    const ids = Array.isArray(body?.accounts) ? body.accounts.map((a) => a.userAccountId) : null;
    if (!res.ok || !ids || !ids.every((id): id is string => typeof id === "string")) {
      throw new Error(`The recipients could not be read (${res.status})`);
    }
    return ids;
  },
};

export type AccountContactPort = {
  /** The accounts that act for the party now. */
  accountsOf(partyId: string): Promise<string[]>;
  /**
   * The verified address of an open account, or null. Never stored or logged.
   * False: identity does not allow an SMS to this account (test accounts).
   */
  addressOf(accountId: string, channel: "email" | "sms", purpose: string): Promise<string | null | false>;
};

/** An SMS leaves only on an explicit yes: without the field nobody gets one. */
export const addressFrom = (channel: "email" | "sms", body: { address: string | null; smsAllowed?: unknown }): string | null | false =>
  (channel === "sms" && body.smsAllowed !== true ? false : body.address);

export const httpAccountContactPort: AccountContactPort = {
  accountsOf: (partyId) => httpRecipientsPort.accountsOf(partyId),
  async addressOf(accountId, channel, purpose) {
    const base = process.env.IDENTITY_BASE_URL;
    if (!base) throw new Error("IDENTITY_BASE_URL is not set");
    const res = await fetch(`${base}/internal/v1/accounts/contact`, {
      method: "POST",
      headers: { authorization: `Bearer ${await tokens.get(CONTACT_SCOPE)}`, "content-type": "application/json" },
      body: JSON.stringify({ accountId, channel, purpose }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 401) tokens.forget(CONTACT_SCOPE);
    const body = (await res.json().catch(() => null)) as { code?: unknown; address?: unknown; smsAllowed?: unknown } | null;
    if (res.status === 404 && body?.code === "ACCOUNT_NOT_AVAILABLE") return null;
    if (!res.ok || !body || !(body.address === null || typeof body.address === "string")) {
      throw new Error(`The address could not be read (${res.status})`);
    }
    return addressFrom(channel, body as { address: string | null; smsAllowed?: unknown });
  },
};
