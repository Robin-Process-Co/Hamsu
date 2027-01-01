import { useCallback, useEffect, useRef, useState } from "react";
import { readUnauthenticated, useHoldRefresh } from "./admin-command";

/**
 * Reads one address of the panel, and again when a held page is checked. Null reads nothing. `parse` and `words` must
 * keep their identity between renders. What an earlier read gave stays while a new one fails, unless access or the
 * record itself is gone; `fresh` is false from the first failure until a later read succeeds, so a page can stop calling
 * the earlier answer current. `codes` has words for an answer whose code says more than its status.
 */
export function useAdminRead<T>(url: string | null, parse: (body: unknown) => T | null, words: { forbidden: string; missing: string; codes?: ReadonlyMap<string, string> }) {
  const [held, setHeld] = useState<{ url: string; data: T } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [fresh, setFresh] = useState(false);
  const latest = useRef(0);
  const newest = useRef<{ read: number; result: Promise<boolean> } | null>(null);
  const answer = useCallback(async (read: number): Promise<boolean> => {
    setFailed(null);
    if (url === null) return true;
    const res = await fetch(url, { cache: "no-store" }).catch(() => null);
    const body: unknown = await res?.json().catch(() => null);
    // A newer read shows its own result, so whoever waits for this one waits for that.
    if (read !== latest.current) return newest.current && newest.current.read !== read ? newest.current.result : res?.ok === true;
    if (res?.status === 401) {
      setFresh(false);
      readUnauthenticated();
      return false;
    }
    const data = res?.ok ? parse(body) : null;
    setFresh(data !== null);
    if (data !== null) setHeld({ url, data });
    else if (res?.status === 403 || res?.status === 404) setHeld(null);
    const code = res && !res.ok ? (body as { code?: unknown } | null)?.code : null;
    const known = typeof code === "string" ? words.codes?.get(code) : undefined;
    setFailed(data !== null ? null : known ?? (res?.status === 403 ? words.forbidden : res?.status === 404 ? words.missing : "اطلاعات تازه خوانده نشد."));
    return data !== null;
  }, [url, parse, words]);
  const load = useCallback((): Promise<boolean> => {
    const read = ++latest.current;
    const result = answer(read);
    newest.current = { read, result };
    return result;
  }, [answer]);
  useHoldRefresh(load);
  useEffect(() => {
    void load();
    return () => { latest.current += 1; };
  }, [load]);
  const data = held && held.url === url ? held.data : null;
  return { data, fresh: fresh && data !== null, failed, load };
}
