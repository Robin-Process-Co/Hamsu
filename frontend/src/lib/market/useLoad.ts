import { useRouter } from "next/router";
import { useCallback, useEffect, useRef, useState } from "react";
import { isMarketApiError } from "./api";

export type LoadState<T> = { data: T | null; error: unknown; loading: boolean; reload: () => Promise<void> };

/**
 * Loads one resource and reloads on demand. A 401 follows the existing session-expiry
 * redirect; any other failure is shown, never treated as "no data".
 */
export function useLoad<T>(loader: (() => Promise<T>) | null, deps: unknown[]): LoadState<T> {
  const router = useRouter();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(loader !== null);
  const run = useRef(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stable = useCallback(loader ?? (async () => null as T), deps);

  const reload = useCallback(async () => {
    if (!loader) return;
    const id = ++run.current;
    setLoading(true);
    try {
      const next = await stable();
      if (id !== run.current) return;
      setData(next);
      setError(null);
    } catch (err) {
      if (id !== run.current) return;
      if (isMarketApiError(err) && err.code === "UNAUTHORIZED") {
        void router.replace("/auth/login?expired=1");
        return;
      }
      setError(err);
    } finally {
      if (id === run.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stable, router]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { data, error, loading, reload };
}
