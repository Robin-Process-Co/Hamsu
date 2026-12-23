import { useRouter } from "next/router";
import { createContext, createElement, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { fetchSessionMe, isAuthIntegrationError, type SessionMeResponse } from "./api";

/** Minimum gap between focus-triggered refreshes, so tab switching does not flood identity. */
const FOCUS_REFRESH_MS = 15_000;
/** Background retry interval while the last load failed. */
const DEGRADED_RETRY_MS = 20_000;

export type SessionMeState = {
  me: SessionMeResponse | null;
  /** First load has not finished yet. */
  loading: boolean;
  /** No data could be loaded: the browser reports it is offline. */
  offline: boolean;
  /** No data could be loaded because of a service error. */
  failed: boolean;
  /** A later refresh failed; `me` is the last server answer and may be out of date. */
  stale: boolean;
  refreshing: boolean;
  reload: () => Promise<SessionMeResponse | null>;
};

/**
 * Single read path for `GET /api/v1/auth/session/me` in the signed-in Main PWA.
 *
 * Refreshes on mount, after `reload()` (called after each successful verification action),
 * when the window regains focus or becomes visible, and when the browser comes back online.
 * Nothing is written to browser storage: progress lives on the server only. A 401 follows
 * the existing session-expiry redirect; a network failure is never treated as expiry.
 */
export function useSessionMeState(enabled = true): SessionMeState {
  const router = useRouter();
  const [me, setMe] = useState<SessionMeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);
  const [failed, setFailed] = useState(false);
  const [stale, setStale] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const lastLoad = useRef(0);
  const inFlight = useRef<Promise<SessionMeResponse | null> | null>(null);
  const hasData = useRef(false);

  const reload = useCallback((): Promise<SessionMeResponse | null> => {
    if (inFlight.current) return inFlight.current;
    const load = async (): Promise<SessionMeResponse | null> => {
      setRefreshing(true);
      lastLoad.current = Date.now();
      try {
        if (typeof navigator !== "undefined" && navigator.onLine === false) {
          if (hasData.current) setStale(true);
          else setOffline(true);
          return null;
        }
        const next = await fetchSessionMe();
        hasData.current = true;
        setMe(next);
        setOffline(false);
        setFailed(false);
        setStale(false);
        return next;
      } catch (err) {
        if (isAuthIntegrationError(err) && err.code === "UNAUTHORIZED") {
          void router.replace("/auth/login?expired=1");
          return null;
        }
        if (hasData.current) setStale(true);
        else setFailed(true);
        return null;
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    };
    // Cleared in a later microtask, so a load that finishes synchronously (offline) cannot
    // leave a settled promise cached and block every later refresh.
    const run = load().finally(() => {
      if (inFlight.current === run) inFlight.current = null;
    });
    inFlight.current = run;
    return run;
  }, [router]);

  useEffect(() => {
    if (enabled) void reload();
  }, [enabled, reload]);

  useEffect(() => {
    if (!enabled) return;
    function onFocus() {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastLoad.current < FOCUS_REFRESH_MS) return;
      void reload();
    }
    function onOnline() {
      void reload();
    }
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      window.removeEventListener("online", onOnline);
    };
  }, [enabled, reload]);

  // Recover without user action when the `online` event never arrives (some networks and
  // browsers do not fire it): retry quietly while the shown facts are missing or out of date.
  const degraded = stale || offline || failed;
  useEffect(() => {
    if (!enabled || !degraded) return;
    const id = window.setInterval(() => void reload(), DEGRADED_RETRY_MS);
    return () => window.clearInterval(id);
  }, [enabled, degraded, reload]);

  return { me, loading, offline, failed, stale, refreshing, reload };
}

const SessionMeContext = createContext<SessionMeState | null>(null);

/** Shares one `session/me` reader between the authenticated shell and the page inside it. */
export function SessionMeProvider({ value, children }: { value: SessionMeState; children: ReactNode }) {
  return createElement(SessionMeContext.Provider, { value }, children);
}

/**
 * Reads `session/me` from the surrounding shell when there is one; otherwise loads it itself.
 * Either way there is exactly one reader per page.
 */
export function useSessionMe(): SessionMeState {
  const shared = useContext(SessionMeContext);
  const own = useSessionMeState(shared === null);
  return shared ?? own;
}
