import { useCallback, useEffect, useRef, useState } from "react";
import { sessionEnded, useHoldRefresh } from "@/lib/auth/sessionHold";
import { isMarketApiError } from "./api";

export type LoadState<T> = { data: T | null; error: unknown; loading: boolean; reload: () => Promise<boolean> };

/** No answer proves what happened to a command: the state is read again before the user may repeat it. */
export const isOutcomeUnknown = (error: unknown): boolean => isMarketApiError(error) && (error.code === "NETWORK" || error.status >= 500);

/** A refusal, as opposed to a refresh that merely failed: data already shown must be taken away. */
export const isRefusal = (error: unknown): boolean => isMarketApiError(error) && error.status >= 400 && error.status < 500 && error.status !== 429;

/**
 * Loads one resource and reloads on demand; `reload` tells whether an answer was received. A 401
 * follows `sessionEnded`; any other failure is shown, never treated as "no data".
 */
export function useLoad<T>(loader: (() => Promise<T>) | null, deps: unknown[]): LoadState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(loader !== null);
  const run = useRef(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stable = useCallback(loader ?? (async () => null as T), deps);

  const reload = useCallback(async () => {
    if (!loader) return true;
    const id = ++run.current;
    setLoading(true);
    try {
      const next = await stable();
      if (id !== run.current) return true;
      setData(next);
      setError(null);
      return true;
    } catch (err) {
      if (id !== run.current) return false;
      if (isMarketApiError(err) && err.code === "UNAUTHORIZED") {
        sessionEnded();
        return false;
      }
      setError(err);
      return isRefusal(err); // a refusal is an answer; the page takes its data away
    } finally {
      if (id === run.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stable]);

  useHoldRefresh(reload);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { data, error, loading, reload };
}
