import { useCallback, useEffect, useRef, useState } from "react";
import { readUnauthenticated, sendAdminCommand, useHoldRefresh } from "../../lib/admin-command";
import { isStale, legalError } from "../../lib/legal-document-view";

const API = "/api/legal-documents";

/** Reads one address of the legal documents, and again when a held page is checked. Null reads nothing. */
export function useLegalRead<T>(path: string | null, parse: (body: unknown) => T | null) {
  const [held, setHeld] = useState<{ path: string; data: T } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const latest = useRef(0);
  const load = useCallback(async (): Promise<boolean> => {
    const read = ++latest.current;
    setFailed(null);
    if (path === null) return true;
    const res = await fetch(API + path, { cache: "no-store" }).catch(() => null);
    const body: unknown = await res?.json().catch(() => null);
    // A newer read shows its own result; this one still proves that the service answered.
    if (read !== latest.current) return res?.ok === true;
    if (res?.status === 401) {
      readUnauthenticated();
      return false;
    }
    const data = res?.ok ? parse(body) : null;
    if (data !== null) setHeld({ path, data });
    else if (res?.status === 403 || res?.status === 404) setHeld(null);
    setFailed(data !== null ? null
      : res?.status === 403 ? "حساب شما مجوز «دیدن متن‌های حقوقی» را ندارد."
        : res?.status === 404 ? "این متن پیدا نشد." : "اطلاعات تازه خوانده نشد.");
    return data !== null;
  }, [path, parse]);
  useHoldRefresh(load);
  useEffect(() => {
    void load();
    return () => { latest.current += 1; };
  }, [load]);
  return { data: held && held.path === path ? held.data : null, failed, load };
}

/** Sends one command. `onStale` runs when the answer shows that the page is behind. */
export function useLegalCommand(onStale: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function send(name: "save" | "submit" | "return" | "publish", body: unknown): Promise<Record<string, unknown> | null> {
    setBusy(true);
    setError(null);
    const reply = await sendAdminCommand(`${API}/${name}`, body);
    setBusy(false);
    if (reply.kind === "ok") return reply.body;
    if (reply.kind !== "refused") {
      setError(reply.message || null);
      return null;
    }
    setError(reply.message ?? legalError(reply.code, reply.status));
    if (isStale(reply.code)) onStale();
    return null;
  }
  return { busy, error, send };
}
