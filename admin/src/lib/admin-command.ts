import { useEffect, useRef, useSyncExternalStore } from "react";
import { commandOutcome } from "./command-outcome";

/**
 * Admin commands from the browser, and the hold that follows a lost session or an unknown outcome.
 *
 * Covered: the marketplace, KYC and configuration commands, which are sent with `sendAdminCommand`.
 * Permission grants and the SMTP and Finnotech settings have their own requests; a hold does not stop them.
 *
 * While a hold is active `sendAdminCommand` sends nothing. The page stays mounted, so
 * typed text lives in component memory only and is never written to storage, cookies or a URL.
 * Nothing is replayed: the hold ends when the operator has read the refreshed state and says so.
 * After an unknown outcome this holds on every page of the panel until the page that sent the
 * command has read its state again: leaving the page proves nothing about the command.
 * Known limit: the hold is memory of one browser tab. A reload, or another tab, does not have it.
 *
 * - `signed_out`: the Admin session ended; a command was refused, or a read found it.
 * - `unknown`: the command may have been executed.
 * - `stale`: the operator is signed in, and the state of the page is still being read again.
 * - `review`: the state is fresh and waits for the operator's confirmation.
 */
export type HoldPhase = "none" | "signed_out" | "unknown" | "stale" | "review";
/**
 * `asked` counts reasons to bring the notice back into focus. `unknownAt` is the page whose command
 * has an unknown outcome; it stays set through a new sign-in, until the operator's confirmation.
 */
export type Hold = { phase: HoldPhase; busy: boolean; failed: boolean; asked: number; unknownAt: string | null };

const NONE: Hold = { phase: "none", busy: false, failed: false, asked: 0, unknownAt: null };
let hold: Hold = NONE;
const listeners = new Set<() => void>();
/**
 * Re-reads one resource of the page. True only when its state was received: a refused or missing
 * resource (403, 404) does not show what became of a command.
 */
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

/** Counts readings of a held page. Only the latest one may end a hold, and none after the page was left. */
let reading = 0;

/** Set from the moment the session or its operator ended this page until the page is gone. */
let sessionLeft = false;

/**
 * Call before every way out that the end of the session, or another operator, forces. Text that is
 * still typed goes with the page (Decision D-181, item 6), so nothing may ask to stay on it.
 */
export function leaveForSession(): void {
  sessionLeft = true;
}

/** True while the page is being left because its session or operator ended. */
export const isLeavingForSession = (): boolean => sessionLeft;

/** The page is left. Its hold ends with it, except that an unknown outcome stays unknown. */
export function leaveHeldPage(): void {
  sessionLeft = false;
  reading += 1;
  if (hold.unknownAt === null) clearHold();
  else setHold({ phase: "unknown", busy: false, failed: false });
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

/** Each registration is its own reader: it is run once per registration and removed alone. */
export function addRefresher(run: Refresher): () => void {
  const reader: Refresher = () => run();
  refreshers.add(reader);
  return () => void refreshers.delete(reader);
}

/** Registers how this component re-reads its data before a held page may send commands again. */
export function useHoldRefresh(refresh: Refresher): void {
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => addRefresher(() => latest.current()), []);
}

const refreshPage = async (): Promise<boolean> =>
  (await Promise.all([...refreshers].map((run) => run().catch(() => false)))).every(Boolean);
/** An unknown outcome is not settled by a page on which nothing was read. */
const hasEvidence = (): boolean => hold.unknownAt === null || refreshers.size > 0;

/** Reads the page's state again, then asks for the operator's review. Called for a valid session only. */
export async function refreshHeldPage(): Promise<void> {
  if (hold.phase === "none" || hold.busy) return;
  // Another page cannot show what became of the command.
  if (hold.unknownAt !== null && hold.unknownAt !== window.location.pathname) {
    if (hold.phase !== "unknown") enter("unknown");
    return;
  }
  setHold({ phase: hold.phase === "signed_out" ? "stale" : hold.phase, busy: true, failed: false });
  const started = hold.phase;
  const mine = ++reading;
  const fresh = hasEvidence() && (await refreshPage());
  if (mine !== reading || hold.phase !== started) return; // left the page, or the session ended meanwhile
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

/** True when an open form of the page holds typed text. */
export const hasTypedText = (): boolean => typedForms.size > 0;

/** True when leaving for the sign-in page would lose text that may be kept. */
export const keepsPage = (): boolean => hold.phase !== "none" || hasTypedText();

/** A page read was answered with 401. A page that keeps text stays; any other page goes to sign-in. */
export function readUnauthenticated(): void {
  if (keepsPage()) return holdSignedOut();
  leaveForSession();
  window.location.assign("/login");
}

async function sessionState(): Promise<"active" | "ended" | "unavailable"> {
  try {
    const res = await fetch("/api/auth/me", { cache: "no-store", signal: AbortSignal.timeout(SESSION_CHECK_TIMEOUT_MS) });
    return res.ok ? "active" : res.status === 401 ? "ended" : "unavailable";
  } catch {
    return "unavailable";
  }
}

export type CommandReply =
  | { kind: "ok"; body: Record<string, unknown> }
  /** Certainly not executed. `message` is null when the caller should name the code itself. */
  | { kind: "refused"; status: number; code: string | null; message: string | null }
  /** Not sent: another command, perhaps of a page left meanwhile, is still on its way. */
  | { kind: "busy"; message: string }
  /**
   * The notice above the page explains it; `message` is empty when that notice is new. `cause` says
   * what this command met: an earlier hold (it was not sent), the end of the session (it was not
   * executed) or its own unknown outcome, with the code the server gave.
   */
  | { kind: "held"; message: string; cause: "earlier" | "signed_out" | "unknown"; code: string | null };

let sending = false;
/**
 * Longest wait for the answer to a command, above the time limits of the panel's own calls. The
 * command may still be carried out after it, so its outcome is then unknown.
 */
const COMMAND_TIMEOUT_MS = 60_000;
const SESSION_CHECK_TIMEOUT_MS = 15_000;

/** Sends one command, once, and only one at a time. It is never repeated here. */
export async function sendAdminCommand(url: string, body?: unknown): Promise<CommandReply> {
  if (sending) return { kind: "busy", message: "درخواست قبلی هنوز در حال ارسال است و این درخواست ارسال نشد." };
  sending = true;
  try {
    return await sendOnce(url, body);
  } finally {
    sending = false;
  }
}

async function sendOnce(url: string, body: unknown): Promise<CommandReply> {
  if (hold.phase !== "none") {
    setHold({ asked: hold.asked + 1 });
    return { kind: "held", message: "این درخواست ارسال نشد. ابتدا پیام بالای صفحه را بررسی کنید.", cause: "earlier", code: null };
  }
  const sentFrom = window.location.pathname;
  let status = 0;
  let answer: Record<string, unknown> = {};
  try {
    const res = await fetch(url, {
      method: "POST",
      redirect: "manual", // a redirect proves nothing about the command and is not followed
      headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(COMMAND_TIMEOUT_MS),
    });
    status = res.status;
    answer = ((await res.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  } catch {
    // No answer, or none in time: the command may have arrived.
  }
  const code = typeof answer.code === "string" ? answer.code : null;
  const outcome = commandOutcome(status, code);
  if (outcome === "ok") return { kind: "ok", body: answer };
  if (outcome === "unknown") {
    hold = { ...hold, unknownAt: sentFrom };
    enter("unknown");
    void refreshHeldPage();
    return { kind: "held", message: "", cause: "unknown", code };
  }
  if (outcome === "unauthenticated") {
    // A target service can also answer 401 while this session is fine, so the session is asked.
    const session = await sessionState();
    if (session === "ended" && code === "OPERATOR_TOKEN_INVALID") {
      // Not an ordinary expiry: the identity provider no longer accepts this operator. Kept text goes
      // with the authorization (Decision D-181, item 6); a full load drops the page's memory.
      clearHold();
      typedForms.clear();
      leaveForSession();
      window.location.replace("/login?session=refused");
      return { kind: "held", message: "", cause: "signed_out", code };
    }
    if (session === "ended") {
      enter("signed_out");
      return { kind: "held", message: "", cause: "signed_out", code };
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
