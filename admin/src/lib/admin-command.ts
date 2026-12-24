import { useEffect, useRef, useSyncExternalStore } from "react";
import { commandOutcome } from "./command-outcome";

/**
 * Admin commands from the browser, and the hold that follows a lost session or an unknown outcome.
 *
 * While a hold is active no command is sent, from any form of the page. The page stays mounted, so
 * typed text lives in component memory only and is never written to storage, cookies or a URL.
 * Nothing is replayed: the hold ends when the operator has read the refreshed state and says so.
 *
 * - `signed_out`: the Admin session ended; a command was refused, or a read found it.
 * - `unknown`: the command may have been executed.
 * - `stale`: the operator is signed in, and the state of the page is still being read again.
 * - `review`: the state is fresh and waits for the operator's confirmation.
 */
export type HoldPhase = "none" | "signed_out" | "unknown" | "stale" | "review";
/** `asked` counts reasons to bring the notice back into focus. */
export type Hold = { phase: HoldPhase; busy: boolean; failed: boolean; asked: number };

const NONE: Hold = { phase: "none", busy: false, failed: false, asked: 0 };
let hold: Hold = NONE;
const listeners = new Set<() => void>();
/** Re-reads one resource of the page. False when no authoritative answer was received. */
type Refresher = () => Promise<boolean>;
const refreshers = new Set<Refresher>();

function setHold(change: Partial<Hold>): void {
  hold = { ...hold, ...change };
  listeners.forEach((listener) => listener());
}

function enter(phase: HoldPhase): void {
  setHold({ phase, busy: false, failed: false, asked: hold.asked + 1 });
}

export const currentHold = (): Hold => hold;

/** Ends the hold: after the operator's confirmation, at sign-out, or when the page is left. */
export function clearHold(): void {
  if (hold.phase !== "none") setHold(NONE);
}

/** Records that a page read or a session check found the session ended on a page that stays open. */
export function holdSignedOut(): void {
  if (hold.phase === "signed_out") setHold({ busy: false, failed: true });
  else enter("signed_out");
}

export function useCommandHold(): Hold {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => hold,
    () => NONE,
  );
}

/** Registers how this component re-reads its data before a held page may send commands again. */
export function useHoldRefresh(refresh: Refresher): void {
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    const run = () => latest.current();
    refreshers.add(run);
    return () => void refreshers.delete(run);
  }, []);
}

const refreshPage = async (): Promise<boolean> =>
  (await Promise.all([...refreshers].map((run) => run().catch(() => false)))).every(Boolean);

/** Reads the page's state again, then asks for the operator's review. Called for a valid session only. */
export async function refreshHeldPage(): Promise<void> {
  if (hold.phase === "none" || hold.busy) return;
  setHold({ phase: hold.phase === "signed_out" ? "stale" : hold.phase, busy: true, failed: false });
  const started = hold.phase;
  const fresh = await refreshPage();
  if (hold.phase !== started) return; // left the page, or the session ended meanwhile
  if (fresh) enter("review");
  else setHold({ busy: false, failed: true });
}

const typedForms = new Set<symbol>();

/**
 * Declares that this form holds typed text that may outlive the session. The page then stays open
 * after an expiry that a read finds, instead of going to sign-in. Forms opt in one by one: a form
 * with a password, code, token or key must never call this.
 */
export function useKeepsTypedText(typed: boolean): void {
  useEffect(() => {
    if (!typed) return;
    const form = Symbol("typed form");
    typedForms.add(form);
    return () => void typedForms.delete(form);
  }, [typed]);
}

/** True when leaving for the sign-in page would lose text that may be kept. */
export const keepsPage = (): boolean => hold.phase !== "none" || typedForms.size > 0;

/** A page read was answered with 401. A page that keeps text stays; any other page goes to sign-in. */
export function readUnauthenticated(): void {
  if (keepsPage()) holdSignedOut();
  else window.location.assign("/login");
}

async function sessionState(): Promise<"active" | "ended" | "unavailable"> {
  try {
    const res = await fetch("/api/auth/me", { cache: "no-store" });
    return res.ok ? "active" : res.status === 401 ? "ended" : "unavailable";
  } catch {
    return "unavailable";
  }
}

export type CommandReply =
  | { kind: "ok"; body: Record<string, unknown> }
  /** Certainly not executed. `message` is null when the caller should name the code itself. */
  | { kind: "refused"; status: number; code: string | null; message: string | null }
  /** The notice above the page explains it; `message` is empty when that notice is new. */
  | { kind: "held"; message: string };

/** Sends one command, once. It is never repeated here. */
export async function sendAdminCommand(url: string, body?: unknown): Promise<CommandReply> {
  if (hold.phase !== "none") {
    setHold({ asked: hold.asked + 1 });
    return { kind: "held", message: "این درخواست ارسال نشد. ابتدا پیام بالای صفحه را بررسی کنید." };
  }
  let status = 0;
  let answer: Record<string, unknown> = {};
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    status = res.status;
    answer = ((await res.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  } catch {
    // No answer: the command may have arrived.
  }
  const code = typeof answer.code === "string" ? answer.code : null;
  const outcome = commandOutcome(status, code);
  if (outcome === "ok") return { kind: "ok", body: answer };
  if (outcome === "unknown") {
    enter("unknown");
    return { kind: "held", message: "" };
  }
  if (outcome === "unauthenticated") {
    // A target service can also answer 401 while this session is fine, so the session is asked.
    const session = await sessionState();
    if (session === "ended") {
      enter("signed_out");
      return { kind: "held", message: "" };
    }
    return {
      kind: "refused", status, code,
      message: session === "active"
        ? "سرویس مقصد این درخواست را نپذیرفت و درخواست ثبت نشد. نشست شما همچنان معتبر است."
        : "این درخواست ثبت نشد و بررسی نشست شما موقتاً ممکن نیست. کمی بعد دوباره تلاش کنید.",
    };
  }
  // Rights may have been withdrawn: reading them again closes the forms they opened.
  if (status === 403) void refreshPage();
  return { kind: "refused", status, code, message: null };
}
