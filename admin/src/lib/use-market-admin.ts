import { useCallback, useEffect, useState } from "react";
import { marketErrorLabel } from "./market-admin-labels";

export type MarketCapabilities = Record<string, { keyApproved: boolean; granted: boolean }>;

export type MarketResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; code: string | null; message: string };

/** One same-origin call to the Admin marketplace API. A lost session returns to the login page. */
export async function marketFetch<T>(path: string, init?: { method?: "POST"; body?: unknown }): Promise<MarketResult<T>> {
  let res: Response;
  try {
    res = await fetch(`/api/marketplace${path}`, {
      method: init?.method ?? "GET",
      headers: init?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    return { ok: false, status: 0, code: null, message: "ارتباط با پنل برقرار نشد. تغییری انجام نشد." };
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.status === 401) {
    window.location.assign("/login");
    return { ok: false, status: 401, code: "UNAUTHORIZED", message: "" };
  }
  if (!res.ok) {
    const code = typeof body.code === "string" ? body.code : null;
    return { ok: false, status: res.status, code, message: marketErrorLabel(code, res.status) };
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
  return { data, loading, error, reload };
}
