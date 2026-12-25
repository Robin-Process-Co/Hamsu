import { useCallback, useEffect, useRef, useState } from "react";
import { CONFIG_TEXT } from "./config-i18n";
import { commandsHeld, outcomeUnknown, readStarted, readerGone } from "./outcome-gate";

export type ConfigResult<T> = { ok: true; data: T } | { ok: false; status: number; code: string | null };

/** Every list and record on the page reads again. */
const OUTCOME_UNKNOWN_EVENT = "hamsu:config-outcome-unknown";
/** Failures of a write after which the page cannot know whether the change was made. */
const UNKNOWN_CODES = new Set(["COMMAND_OUTCOME_UNKNOWN", "PUBLICATION_OUTCOME_UNKNOWN", "PUBLICATION_STATE_INCONSISTENT"]);
const hasText = (code: string | null) => code !== null && `err_${code}` in CONFIG_TEXT.fa;

/**
 * One same-origin call to the Admin configuration API. A lost session returns to the login page.
 * A write whose answer did not arrive, or proves nothing, is reported as an unknown outcome and
 * never as a failure; after it no further write is sent until the page has read the present state.
 */
export async function configFetch<T>(path: string, init?: { body: unknown }): Promise<ConfigResult<T>> {
  if (!init) return request<T>(path);
  if (commandsHeld()) return { ok: false, status: 409, code: "READ_PENDING" };
  const result = await request<T>(path, init);
  if (!result.ok && result.code !== null && UNKNOWN_CODES.has(result.code)) {
    outcomeUnknown();
    window.dispatchEvent(new Event(OUTCOME_UNKNOWN_EVENT));
  }
  return result;
}

async function request<T>(path: string, init?: { body: unknown }): Promise<ConfigResult<T>> {
  let res: Response;
  try {
    res = await fetch(`/api/config${path}`, {
      method: init ? "POST" : "GET",
      // A write is never followed to another address.
      redirect: init ? "manual" : "follow",
      headers: init ? { "Content-Type": "application/json" } : undefined,
      body: init ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    // The browser cannot tell whether a write reached the panel before the connection failed.
    return { ok: false, status: 0, code: init ? "COMMAND_OUTCOME_UNKNOWN" : "NETWORK" };
  }
  if (init && res.type === "opaqueredirect") return { ok: false, status: 0, code: "COMMAND_OUTCOME_UNKNOWN" };
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.status === 401) {
    window.location.assign("/login");
    return { ok: false, status: 401, code: "UNAUTHORIZED" };
  }
  if (!res.ok) {
    const code = typeof body.code === "string" ? body.code : null;
    // A server error that names no known refusal (a proxy, a crash after the commit) proves nothing about a write.
    if (init && res.status >= 500 && !hasText(code)) return { ok: false, status: res.status, code: "COMMAND_OUTCOME_UNKNOWN" };
    return { ok: false, status: res.status, code };
  }
  return { ok: true, data: body as T };
}

export function useConfigLoad<T>(path: string | null): { data: T | null; loading: boolean; error: { status: number; code: string | null } | null; reload: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(path !== null);
  const [error, setError] = useState<{ status: number; code: string | null } | null>(null);
  const [tick, setTick] = useState(0);
  const reader = useRef({}).current;
  useEffect(() => () => readerGone(reader), [reader]);
  useEffect(() => {
    if (path === null) {
      readerGone(reader);
      return;
    }
    let live = true;
    // After an unknown outcome, writes wait until this read has succeeded again.
    const succeeded = readStarted(reader);
    setLoading(true);
    setError(null);
    void configFetch<T>(path).then((result) => {
      if (!live) return;
      if (result.ok) {
        succeeded();
        setData(result.data);
      } else setError({ status: result.status, code: result.code });
      setLoading(false);
    });
    return () => {
      live = false;
    };
  }, [path, tick, reader]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  useEffect(() => {
    window.addEventListener(OUTCOME_UNKNOWN_EVENT, reload);
    return () => window.removeEventListener(OUTCOME_UNKNOWN_EVENT, reload);
  }, [reload]);
  return { data, loading, error, reload };
}
