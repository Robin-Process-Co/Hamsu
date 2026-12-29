import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import type { NextRouter } from "next/router";
import { useRouter } from "next/router";
import { clearHold, currentHold, holdSignedOut, keepsPage, leaveForSession, refreshHeldPage } from "./admin-command";

/** `leaving`: the operator changed or signed out. The page shows nothing more until the next one has loaded. */
export type AdminAccessPhase = "loading" | "ready" | "error" | "leaving";

export type AdminAccessSnapshot = {
  phase: AdminAccessPhase;
  username: string | null;
  permissions: readonly string[];
  isSingletonSuperAdmin: boolean;
  retrying: boolean;
};

const EMPTY: AdminAccessSnapshot = {
  phase: "loading",
  username: null,
  permissions: [],
  isSingletonSuperAdmin: false,
  retrying: false,
};

let snapshot: AdminAccessSnapshot = EMPTY;
const listeners = new Set<() => void>();
let inflight: Promise<void> | null = null;
let generation = 0;
/** Operator whose data and typed text this page holds. */
let operator: string | null = null;

function emit(): void {
  listeners.forEach((listener) => listener());
}

function publish(next: AdminAccessSnapshot): void {
  snapshot = next;
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): AdminAccessSnapshot {
  return snapshot;
}

function getServerSnapshot(): AdminAccessSnapshot {
  return EMPTY;
}

/** Drops cached navigation context and hides the page. Call on logout before leaving the shell. */
export function clearAdminAccess(): void {
  generation += 1;
  inflight = null;
  operator = null;
  clearHold();
  leaveForSession();
  publish({ ...EMPTY, phase: "leaving" });
}

let signOutChannel: BroadcastChannel | null = null;

/** Other open Admin pages of this browser learn of an explicit sign-out and drop their text. */
function listenForSignOut(): void {
  if (signOutChannel || typeof BroadcastChannel === "undefined") return;
  signOutChannel = new BroadcastChannel("hamsu-admin-sign-out");
  signOutChannel.onmessage = () => {
    clearAdminAccess();
    window.location.replace("/login");
  };
}

/** Call after the server confirmed an explicit sign-out. The message carries no data. */
export function announceSignOut(): void {
  signOutChannel?.postMessage("signed_out");
}

function readPermissions(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  if (!value.every((item) => typeof item === "string")) return null;
  return value;
}

function fetchAccess(
  getRouter: () => NextRouter,
  mode: "initial" | "refresh" | "retry",
): Promise<void> {
  if (mode === "initial" && snapshot.phase === "ready") return Promise.resolve();
  // A page that is being left must not show its records again, whoever is signed in now.
  if (mode !== "initial" && snapshot.phase === "leaving") return Promise.resolve();
  if (inflight && mode !== "retry") return inflight;
  const token = ++generation;
  if (mode === "retry") {
    publish({
      ...snapshot,
      retrying: true,
    });
  } else if (mode === "initial") {
    publish({
      phase: "loading",
      username: null,
      permissions: [],
      isSingletonSuperAdmin: false,
      retrying: false,
    });
  }
  const run = (async () => {
    try {
      const res = await fetch("/api/auth/me", { cache: "no-store" });
      if (token !== generation) return;
      if (res.status === 401) {
        if (keepsPage()) {
          holdSignedOut();
          return;
        }
        operator = null;
        leaveForSession();
        publish({ ...EMPTY, phase: "leaving" });
        void getRouter().replace("/login");
        return;
      }
      if (!res.ok) {
        publish({ ...EMPTY, phase: "error" });
        return;
      }
      const body: unknown = await res.json();
      if (token !== generation) return;
      if (!body || typeof body !== "object") {
        publish({ ...EMPTY, phase: "error" });
        return;
      }
      const me = body as Record<string, unknown>;
      if (me.state === "setup_password" || me.state === "setup_totp") {
        // It may be another account than the one whose records this page shows.
        clearAdminAccess();
        void getRouter().replace(
          me.state === "setup_password" ? "/setup/password" : "/setup/totp",
        );
        return;
      }
      if (me.state !== "active") {
        publish({ ...EMPTY, phase: "error" });
        return;
      }
      const permissions = readPermissions(me.permissions);
      if (!permissions || typeof me.isSuperAdmin !== "boolean") {
        publish({ ...EMPTY, phase: "error" });
        return;
      }
      const username = typeof me.username === "string" ? me.username : null;
      if (operator !== null && username !== operator) {
        // Another account signed in from a different tab. A full load drops this page's memory.
        clearAdminAccess();
        window.location.replace("/");
        return;
      }
      operator = username;
      publish({
        phase: "ready",
        username,
        permissions,
        isSingletonSuperAdmin: me.isSuperAdmin === true,
        retrying: false,
      });
      if (currentHold().phase === "signed_out") void refreshHeldPage();
    } catch {
      if (token !== generation) return;
      publish({ ...EMPTY, phase: "error", username: snapshot.username, retrying: false });
    }
  })();
  // Keep the same promise in `inflight`. A `.finally()` wrapper is a different
  // promise, and comparing against it left the first read stuck forever so a
  // later focus refresh never reached the server.
  inflight = run;
  void run.finally(() => {
    if (inflight === run) inflight = null;
  });
  return run;
}

/**
 * Shared Admin session snapshot for shell and landing.
 * Protected destinations stay hidden while loading and after a failed read.
 */
export function useAdminAccess(): AdminAccessSnapshot & { retry: () => void; recheck: () => void } {
  const router = useRouter();
  const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const routerRef = useRef(router);
  routerRef.current = router;

  useEffect(() => {
    listenForSignOut();
    void fetchAccess(() => routerRef.current, "initial");
    const onFocus = () => {
      void fetchAccess(() => routerRef.current, "refresh");
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  const retry = useCallback(() => {
    void fetchAccess(() => routerRef.current, "retry");
  }, []);

  /** Checks the operator again, then re-reads a held page. */
  const recheck = useCallback(() => {
    void fetchAccess(() => routerRef.current, "refresh").then(() => {
      const { phase } = currentHold();
      if (snapshot.phase === "ready" && (phase === "unknown" || phase === "stale")) void refreshHeldPage();
    });
  }, []);

  return { ...state, retry, recheck };
}
