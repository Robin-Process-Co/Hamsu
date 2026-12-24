import { useCallback, useEffect, useState } from "react";
import { marketErrorLabel } from "./market-admin-labels";

export type MarketCapabilities = Record<string, { keyApproved: boolean; granted: boolean }>;

export type MarketResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; code: string | null; message: string };

/** Fired when a command may have been executed although no answer arrived: every list on the page reloads. */
const OUTCOME_UNKNOWN_EVENT = "hamsu:command-outcome-unknown";
const sending = new Set<string>();

/**
 * One same-origin call to the Admin marketplace API. A lost session returns to the login page.
 * The same command is not sent twice at once, and never again by itself.
 */
export async function marketFetch<T>(path: string, init?: { method?: "POST"; body?: unknown }): Promise<MarketResult<T>> {
  if (init?.method !== "POST") return request<T>(path);
  const key = `${path} ${JSON.stringify(init.body ?? null)}`;
  if (sending.has(key)) return { ok: false, status: 409, code: null, message: "همین درخواست در حال ارسال است." };
  sending.add(key);
  try {
    const result = await request<T>(path, init);
    if (!result.ok && (result.code === "COMMAND_OUTCOME_UNKNOWN" || (result.code === null && (result.status === 0 || result.status >= 500)))) {
      window.dispatchEvent(new Event(OUTCOME_UNKNOWN_EVENT));
    }
    return result;
  } finally {
    sending.delete(key);
  }
}

async function request<T>(path: string, init?: { method?: "POST"; body?: unknown }): Promise<MarketResult<T>> {
  let res: Response;
  try {
    res = await fetch(`/api/marketplace${path}`, {
      method: init?.method ?? "GET",
      headers: init?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    return { ok: false, status: 0, code: null, message: init ? marketErrorLabel(null, 0) : "ارتباط با پنل برقرار نشد." };
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.status === 401) {
    window.location.assign("/login");
    return { ok: false, status: 401, code: "UNAUTHORIZED", message: "" };
  }
  if (!res.ok) {
    const code = typeof body.code === "string" ? body.code : null;
    const message = init || code ? marketErrorLabel(code, res.status) : `بارگذاری ممکن نشد (${res.status}).`;
    return { ok: false, status: res.status, code, message };
  }
  return { ok: true, data: body as T };
}

/** What the operator may do here. Used to explain and hide controls; the server decides. */
export function useMarketCapabilities(): { capabilities: MarketCapabilities | null; error: string | null } {
  const [capabilities, setCapabilities] = useState<MarketCapabilities | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void marketFetch<{ commands: MarketCapabilities }>("/capabilities").then((result) => {
      if (!live) return;
      if (result.ok) setCapabilities(result.data.commands);
      else setError(result.message);
    });
    return () => {
      live = false;
    };
  }, []);
  return { capabilities, error };
}

export function useMarketLoad<T>(path: string | null): {
  data: T | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
} {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(path !== null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (path === null) return;
    let live = true;
    setLoading(true);
    setError(null);
    void marketFetch<T>(path).then((result) => {
      if (!live) return;
      if (result.ok) setData(result.data);
      else {
        setData(null);
        setError(result.message);
      }
      setLoading(false);
    });
    return () => {
      live = false;
    };
  }, [path, tick]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  useEffect(() => {
    window.addEventListener(OUTCOME_UNKNOWN_EVENT, reload);
    return () => window.removeEventListener(OUTCOME_UNKNOWN_EVENT, reload);
  }, [reload]);
  return { data, loading, error, reload };
}
