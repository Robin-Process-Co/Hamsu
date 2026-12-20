import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import type { NextRouter } from "next/router";
import { useRouter } from "next/router";

export type AdminAccessPhase = "loading" | "ready" | "error";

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

/** Drops cached navigation context. Call on logout before leaving the shell. */
export function clearAdminAccess(): void {
  generation += 1;
  inflight = null;
  publish(EMPTY);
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
        publish(EMPTY);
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
        publish(EMPTY);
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
      publish({
        phase: "ready",
        username: typeof me.username === "string" ? me.username : null,
        permissions,
        isSingletonSuperAdmin: me.isSuperAdmin === true,
        retrying: false,
      });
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
export function useAdminAccess(): AdminAccessSnapshot & { retry: () => void } {
  const router = useRouter();
  const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const routerRef = useRef(router);
  routerRef.current = router;

  useEffect(() => {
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

  return { ...state, retry };
}
