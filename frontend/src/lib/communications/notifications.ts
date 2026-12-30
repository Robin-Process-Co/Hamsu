/**
 * Session-scoped notification center API (M08) → Kong → notification-service. While the center is
 * switched off the service answers 404, which is `off`: not an empty list and not a failure.
 */
import { fetchBrowserSession } from "@/lib/auth/api";
import { isHeld, sessionEnded } from "@/lib/auth/sessionHold";
import { marketApiBase } from "@/lib/market/api";

export type InboxItem = { id: string; subject: string | null; body: string; eventType?: string; createdAt: string; readAt: string | null };
export type InboxPage = { items: InboxItem[]; nextCursor: string | null };
export type Failure = "off" | "signedOut" | "failed";

export class InboxError extends Error {
  constructor(readonly failure: Failure) {
    super(failure);
  }
}

async function call(path: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${marketApiBase()}/api/v1/notifications${path}`, { ...init, credentials: "include" });
  } catch {
    throw new InboxError("failed");
  }
  if (response.status === 401) {
    sessionEnded();
    throw new InboxError("signedOut");
  }
  if (response.status === 404) throw new InboxError("off");
  if (!response.ok) throw new InboxError("failed");
  return response;
}

const read = async <T>(path: string): Promise<T> => {
  const response = await call(path, { headers: { Accept: "application/json" } });
  return (await response.json().catch(() => {
    throw new InboxError("failed");
  })) as T;
};

export async function fetchInbox(unreadOnly: boolean, cursor: string | null): Promise<InboxPage> {
  const query = new URLSearchParams({ limit: "20", ...(unreadOnly ? { unread: "true" } : {}), ...(cursor ? { cursor } : {}) });
  return read<InboxPage>(`?${query.toString()}`);
}

export const fetchUnreadCount = async (): Promise<number> => (await read<{ unread: number }>("/unread-count")).unread;

/** Sent once. A lost answer is an unknown outcome: the caller reads the state again, it never resends. */
async function command(path: string): Promise<void> {
  if (isHeld()) throw new InboxError("failed");
  const csrf = await fetchBrowserSession().then((s) => s.csrfToken, () => {
    throw new InboxError("failed");
  });
  await call(path, { method: "POST", headers: { "X-Hamsu-CSRF": csrf } });
}

export const markRead = (id: string) => command(`/${encodeURIComponent(id)}/read`);
export const markAllRead = () => command("/read-all");
