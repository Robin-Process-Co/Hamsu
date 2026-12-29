/** Who is told what concerns a trading party (TD-034). identity-service answers with account ids only. */
import { createServiceTokenSource } from "@hamsu/shared";

export type RecipientsPort = { accountsOf(partyId: string): Promise<string[]> };

const SCOPE = "hamsu-party-recipients-read";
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
