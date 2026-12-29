import { useCallback, useEffect, useRef, useState } from "react";
import { readUnauthenticated, sendAdminCommand, useHoldRefresh } from "./admin-command";
import { marketErrorLabel, marketReadErrorLabel } from "./market-admin-labels";

export type MarketCapabilities = Record<string, { keyApproved: boolean; granted: boolean }>;

export type MarketResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; code: string | null; message: string };

/**
 * One same-origin call to the Admin marketplace API, or to the full `/api/` path it is given. A command is sent once; after a lost session
 * or an unknown outcome the page is held (lib/admin-command.ts), so typed text is not lost.
 */
export async function marketFetch<T>(path: string, init?: { method?: "POST"; body?: unknown }): Promise<MarketResult<T>> {
  const url = path.startsWith("/api/") ? path : `/api/marketplace${path}`;
  if (init?.method === "POST") {
    const reply = await sendAdminCommand(url, init.body);
    if (reply.kind === "ok") return { ok: true, data: reply.body as T };
    if (reply.kind === "busy") return { ok: false, status: 409, code: null, message: reply.message };
    if (reply.kind === "held") return { ok: false, status: 0, code: null, message: reply.message };
    return { ok: false, status: reply.status, code: reply.code, message: reply.message ?? marketErrorLabel(reply.code, reply.status) };
  }
  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    return { ok: false, status: 0, code: null, message: marketReadErrorLabel(null, 0) };
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.status === 401) {
    readUnauthenticated();
    return { ok: false, status: 401, code: "UNAUTHORIZED", message: "" };
  }
  if (!res.ok) {
    const code = typeof body.code === "string" ? body.code : null;
    return { ok: false, status: res.status, code, message: marketReadErrorLabel(code, res.status) };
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
  useHoldRefresh(async () => {
    const result = await marketFetch<{ commands: MarketCapabilities }>("/capabilities");
    if (result.ok) setCapabilities(result.data.commands);
    return result.ok;
  });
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
  /** Only the latest read counts: an older one may show the state from before a command. */
  const latest = useRef(0);
  useEffect(() => {
    if (path === null) return;
    const read = ++latest.current;
    setLoading(true);
    setError(null);
    void marketFetch<T>(path).then((result) => {
      if (read !== latest.current) return;
      if (result.ok) setData(result.data);
      else if (result.status !== 401) {
        setData(null);
        setError(result.message);
      }
      setLoading(false);
    });
    return () => {
      latest.current += 1;
    };
  }, [path, tick]);
  // A held page keeps its data, and so its forms, unless the resource is refused or gone. Any failed
  // read proves nothing about the command, so the page stays held.
  useHoldRefresh(async () => {
    if (path === null) return true;
    const read = ++latest.current;
    const result = await marketFetch<T>(path);
    if (read !== latest.current) return false; // the page moved on; that read decides
    setLoading(false);
    if (result.ok) {
      setData(result.data);
      setError(null);
      return true;
    }
    const gone = result.status === 403 || result.status === 404;
    if (gone) setData(null);
    if (gone || (data === null && result.status !== 401)) setError(result.message);
    return false;
  });
  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { data, loading, error, reload };
}
