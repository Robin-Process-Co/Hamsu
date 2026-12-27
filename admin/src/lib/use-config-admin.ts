import { useCallback, useEffect, useRef, useState } from "react";
import { readUnauthenticated, sendAdminCommand, useHoldRefresh } from "./admin-command";

export type ConfigResult<T> = { ok: true; data: T } | { ok: false; status: number; code: string | null };

/** Unknown outcomes of a publication that have a text of their own (config-i18n). */
const PUBLICATION_UNKNOWN = new Set(["PUBLICATION_OUTCOME_UNKNOWN", "PUBLICATION_STATE_INCONSISTENT"]);
/** Codes after which the change may have been made. The page must not call them a failure. */
export const configOutcomeUnknown = (code: string | null): boolean =>
  code === "COMMAND_OUTCOME_UNKNOWN" || (code !== null && PUBLICATION_UNKNOWN.has(code));

/**
 * One same-origin call to the Admin configuration API. A write goes through the command path of the
 * whole panel (lib/admin-command.ts): sent once, one at a time, and after an unknown outcome or a
 * lost session no other write is sent until the page was read again and the operator confirmed it.
 */
export async function configFetch<T>(path: string, init?: { body: unknown }): Promise<ConfigResult<T>> {
  return init ? write<T>(path, init.body) : read<T>(path);
}

async function write<T>(path: string, body: unknown): Promise<ConfigResult<T>> {
  const reply = await sendAdminCommand(`/api/config${path}`, body);
  const failed = (code: string | null, status = 0): ConfigResult<T> => ({ ok: false, status, code });
  if (reply.kind === "ok") return { ok: true, data: reply.body as T };
  if (reply.kind === "busy") return failed("COMMAND_IN_FLIGHT");
  if (reply.kind === "refused") {
    // 401 with a session that is still valid: config-service did not accept the request.
    return failed(reply.status === 401 ? "COMMAND_AUTH_REQUIRED" : reply.code, reply.status);
  }
  if (reply.cause === "earlier") return failed("READ_PENDING");
  if (reply.cause === "signed_out") return failed("UNAUTHORIZED", 401);
  return failed(reply.code !== null && PUBLICATION_UNKNOWN.has(reply.code) ? reply.code : "COMMAND_OUTCOME_UNKNOWN");
}

async function read<T>(path: string): Promise<ConfigResult<T>> {
  let res: Response;
  try {
    res = await fetch(`/api/config${path}`);
  } catch {
    return { ok: false, status: 0, code: "NETWORK" };
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.status === 401) {
    readUnauthenticated();
    return { ok: false, status: 401, code: "UNAUTHORIZED" };
  }
  if (!res.ok) return { ok: false, status: res.status, code: typeof body.code === "string" ? body.code : null };
  return { ok: true, data: body as T };
}

export function useConfigLoad<T>(path: string | null): { data: T | null; loading: boolean; error: { status: number; code: string | null } | null; reload: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(path !== null);
  const [error, setError] = useState<{ status: number; code: string | null } | null>(null);
  const [tick, setTick] = useState(0);
  /** Only the latest read counts: an older one may show the state from before a command. */
  const latest = useRef(0);
  useEffect(() => {
    if (path === null) return;
    const mine = ++latest.current;
    setLoading(true);
    setError(null);
    void configFetch<T>(path).then((result) => {
      if (mine !== latest.current) return;
      if (result.ok) setData(result.data);
      else setError({ status: result.status, code: result.code });
      setLoading(false);
    });
    return () => {
      latest.current += 1;
    };
  }, [path, tick]);
  // A held page keeps its data, and so its forms, unless it is refused or gone. Any failed read
  // proves nothing about the command, so the page stays held.
  useHoldRefresh(async () => {
    if (path === null) return true;
    const mine = ++latest.current;
    const result = await configFetch<T>(path);
    if (mine !== latest.current) return false; // a newer read decides
    setLoading(false);
    if (result.ok) {
      setData(result.data);
      setError(null);
      return true;
    }
    const gone = result.status === 403 || result.status === 404;
    if (gone) setData(null);
    if (gone || data === null) setError({ status: result.status, code: result.code });
    return false;
  });
  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { data, loading, error, reload };
}
