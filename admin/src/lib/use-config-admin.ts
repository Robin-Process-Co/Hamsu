import { useCallback, useEffect, useState } from "react";

export type ConfigResult<T> = { ok: true; data: T } | { ok: false; status: number; code: string | null };

/** One same-origin call to the Admin configuration API. A lost session returns to the login page. */
export async function configFetch<T>(path: string, init?: { body: unknown }): Promise<ConfigResult<T>> {
  let res: Response;
  try {
    res = await fetch(`/api/config${path}`, {
      method: init ? "POST" : "GET",
      headers: init ? { "Content-Type": "application/json" } : undefined,
      body: init ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    return { ok: false, status: 0, code: "NETWORK" };
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.status === 401) {
    window.location.assign("/login");
    return { ok: false, status: 401, code: "UNAUTHORIZED" };
  }
  if (!res.ok) return { ok: false, status: res.status, code: typeof body.code === "string" ? body.code : null };
  return { ok: true, data: body as T };
}

export function useConfigLoad<T>(path: string | null): { data: T | null; loading: boolean; error: { status: number; code: string | null } | null; reload: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(path !== null);
  const [error, setError] = useState<{ status: number; code: string | null } | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (path === null) return;
    let live = true;
    setLoading(true);
    setError(null);
    void configFetch<T>(path).then((result) => {
      if (!live) return;
      if (result.ok) setData(result.data);
      else setError({ status: result.status, code: result.code });
      setLoading(false);
    });
    return () => {
      live = false;
    };
  }, [path, tick]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { data, loading, error, reload };
}
