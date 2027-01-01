/** Who is told what concerns a trading party (TD-034). identity-service answers with account ids only. */
import { createServiceTokenSource } from "@hamsu/shared";

export type RecipientsPort = {
  accountsOf(partyId: string): Promise<string[]>;
  /**
   * Which of these are test accounts. Asked only for an event that carries no test mark, where test
   * accounts may act; a failure is thrown, so that the event waits.
   */
  testAccountsOf?(accountIds: string[]): Promise<string[]>;
};

const SCOPE = "hamsu-party-recipients-read";
const CONTACT_SCOPE = "hamsu-account-contact-read";
const TIMEOUT_MS = 5000; // architecture.md §3.1
const MARKS_PER_CALL = 100;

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
  // The mark only: no address is read or answered.
  async testAccountsOf(accountIds) {
    const base = process.env.IDENTITY_BASE_URL;
    if (!base) throw new Error("IDENTITY_BASE_URL is not set");
    const marked: string[] = [];
    for (let at = 0; at < accountIds.length; at += MARKS_PER_CALL) {
      const res = await fetch(`${base}/internal/v1/accounts/test-mark`, {
        method: "POST",
        headers: { authorization: `Bearer ${await tokens.get(CONTACT_SCOPE)}`, "content-type": "application/json" },
        body: JSON.stringify({ accountIds: accountIds.slice(at, at + MARKS_PER_CALL) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.status === 401) tokens.forget(CONTACT_SCOPE);
      const body = (await res.json().catch(() => null)) as { testAccounts?: unknown; unknown?: unknown } | null;
      const ids = body?.testAccounts;
      // An account identity does not know is no "no": it would go out without its label.
      if (!res.ok || !Array.isArray(ids) || !ids.every((id): id is string => typeof id === "string")
        || !Array.isArray(body?.unknown) || body.unknown.length > 0) {
        throw new Error(`The test marks could not be read (${res.status})`);
      }
      marked.push(...ids);
    }
    return marked;
  },
};

export type AccountAddress = string | null | false | { testMailbox: string };

export type AccountContactPort = {
  /** The accounts that act for the party now. */
  accountsOf(partyId: string): Promise<string[]>;
  /**
   * The verified address of an open account, or null. Never stored or logged.
   * False: identity does not allow this channel to this account. `testMailbox`: a test account
   * whose e-mail address is a listed test mailbox.
   */
  addressOf(accountId: string, channel: "email" | "sms", purpose: string): Promise<AccountAddress>;
};

type ContactAnswer = { address: string | null; smsAllowed?: unknown; emailAllowed?: unknown; testAccount?: unknown };

/**
 * Nothing leaves without an explicit yes. For e-mail identity-service must also say whether the
 * account is a test account, so that its mail can be marked and bounded: any doubt is a no.
 */
export function addressFrom(channel: "email" | "sms", body: ContactAnswer): AccountAddress {
  if (channel === "sms") return body.smsAllowed === true ? body.address : false;
  if (body.emailAllowed !== true || typeof body.testAccount !== "boolean") return false;
  return body.testAccount && body.address ? { testMailbox: body.address } : body.address;
}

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
    const body = (await res.json().catch(() => null)) as ({ code?: unknown } & Partial<ContactAnswer>) | null;
    if (res.status === 404 && body?.code === "ACCOUNT_NOT_AVAILABLE") return null;
    if (!res.ok || !body || !(body.address === null || typeof body.address === "string")) {
      throw new Error(`The address could not be read (${res.status})`);
    }
    return addressFrom(channel, body as ContactAnswer);
  },
};
