import { useCallback, useEffect, useRef, useState } from "react";
import { isOutcomeUnknown, marketErrorLabel, marketReadErrorLabel } from "./market-admin-labels";
import { awaitsRead, commandsHeld, outcomeUnknown, readStarted, readerGone } from "./outcome-gate";

export type MarketCapabilities = Record<string, { keyApproved: boolean; granted: boolean }>;

export type MarketResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; code: string | null; message: string };

/** Every list and record on the page reads again. */
const OUTCOME_UNKNOWN_EVENT = "hamsu:command-outcome-unknown";
let sending = false;

/**
 * One same-origin call to the Admin marketplace API. A lost session returns to the login page.
 * Commands go one at a time, never again by themselves, and after an unknown outcome only once the
 * page has read the present state.
 */
export async function marketFetch<T>(path: string, init?: { method?: "POST"; body?: unknown }): Promise<MarketResult<T>> {
  if (init?.method !== "POST") return request<T>(path);
  if (sending) return { ok: false, status: 409, code: null, message: "درخواست قبلی هنوز در حال ارسال است." };
  if (commandsHeld()) {
    return { ok: false, status: 409, code: null, message: "نتیجهٔ درخواست قبلی نامشخص است و وضعیت فعلی هنوز خوانده نشده است. این درخواست ارسال نشد؛ صفحه را دوباره بارگذاری کنید." };
  }
  sending = true;
  try {
    const result = await request<T>(path, init);
    if (!result.ok && isOutcomeUnknown(result.code, result.status)) {
      outcomeUnknown();
      window.dispatchEvent(new Event(OUTCOME_UNKNOWN_EVENT));
    }
    return result;
  } finally {
    sending = false;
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
    return { ok: false, status: 0, code: null, message: (init ? marketErrorLabel : marketReadErrorLabel)(null, 0) };
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.status === 401) {
    window.location.assign("/login");
    return { ok: false, status: 401, code: "UNAUTHORIZED", message: "" };
  }
  if (!res.ok) {
    const code = typeof body.code === "string" ? body.code : null;
    return { ok: false, status: res.status, code, message: (init ? marketErrorLabel : marketReadErrorLabel)(code, res.status) };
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
  const reader = useRef({}).current;
  useEffect(() => () => readerGone(reader), [reader]);
  useEffect(() => {
    if (path === null) {
      readerGone(reader);
      return;
    }
    let live = true;
    const succeeded = readStarted(reader);
    setLoading(true);
    setError(null);
    void marketFetch<T>(path).then((result) => {
      if (!live) return;
      if (result.ok) {
        succeeded();
        setData(result.data);
      } else {
        // The form with its own warning goes away with the data, so the warning is repeated here.
        const warning = awaitsRead(reader) ? `${marketErrorLabel("COMMAND_OUTCOME_UNKNOWN", 0)} ` : "";
        setData(null);
        setError(warning + result.message);
      }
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
