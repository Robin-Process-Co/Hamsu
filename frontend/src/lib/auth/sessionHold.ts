import { useEffect, useRef, useSyncExternalStore } from "react";

/**
 * What a signed-in page does when the server says the session ended.
 *
 * A page without typed text goes to the sign-in page. A page with a form that opted in stays open and
 * is held: typed text lives in component memory only and is never written to storage, cookies or a
 * URL, no command is sent, and nothing is replayed. The hold ends when the same account signed in
 * again, the state was read again and the user says so.
 *
 * - `ended`: the session ended.
 * - `review`: the same account is signed in, the state is fresh, and the user has not confirmed yet.
 */
export type HoldPhase = "none" | "ended" | "review";

let phase: HoldPhase = "none";
let goToSignIn: (() => void) | null = null;
const listeners = new Set<() => void>();
/** Forms with typed text, and whether the form itself asks before the page is left. */
const typedForms = new Map<symbol, boolean>();

/** Forms whose text goes with the session (identity data), but not without a question before that. */
const askingForms = new Set<symbol>();

/** True while text would be lost without a question by leaving the page. */
export const hasUnguardedText = (): boolean => askingForms.size > 0 || [...typedForms.values()].includes(false);

/** Re-reads one resource of the page. False when no authoritative answer was received. */
type Refresher = () => Promise<boolean>;
const refreshers = new Set<Refresher>();

function enter(next: HoldPhase): void {
  if (phase === next) return;
  phase = next;
  listeners.forEach((listener) => listener());
}

export const isHeld = (): boolean => phase !== "none";
export const releaseHold = (): void => enter("none");
export const askForReview = (): void => enter("review");

/** True after this page load has seen a signed-in account. */
let sessionSeen = false;
export const noteSession = (signedIn: boolean): void => {
  sessionSeen = signedIn;
};

/**
 * The sign-in page after a 401. It says that a session ended only when one was seen here; anyone
 * else is asked to sign in. Any value of `expired` keeps the page from starting sign-in by itself.
 */
export const signInPath = (): string => `/auth/login?expired=${sessionSeen ? "1" : "0"}`;

/** A read or a command was answered with 401. Never called for a network failure. */
export function sessionEnded(): void {
  if (phase !== "none" || typedForms.size > 0) enter("ended");
  else if (goToSignIn) goToSignIn();
  else window.location.assign(signInPath());
}

export function useHoldPhase(): HoldPhase {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => phase,
    () => "none",
  );
}

/** The shell says how its page goes to sign-in. */
export function useSignInRedirect(redirect: () => void): void {
  useEffect(() => {
    goToSignIn = redirect;
    return () => {
      if (goToSignIn === redirect) goToSignIn = null;
    };
  }, [redirect]);
}

/**
 * Declares that this form holds typed text that may outlive the session. Forms opt in one by one: a
 * form with a password, code, identity data or a file must never call this. `asksItself` is for a form
 * with its own question before leaving; for the others the shell asks (useLeaveGuard).
 */
export function useKeepsTypedText(typed: boolean, asksItself = false): void {
  useEffect(() => {
    if (!typed) return;
    const form = Symbol("typed form");
    typedForms.set(form, asksItself);
    return () => void typedForms.delete(form);
  }, [typed, asksItself]);
}

/**
 * The shell asks before this form's text is lost by leaving the page. Unlike useKeepsTypedText the text
 * does not outlive the session, so a form with identity data may use this.
 */
export function useAsksBeforeLeaving(typed: boolean): void {
  useEffect(() => {
    if (!typed) return;
    const form = Symbol("asking form");
    askingForms.add(form);
    return () => void askingForms.delete(form);
  }, [typed]);
}

/** Registers how a component reads its data again before a held page may send commands. */
export function useHoldRefresh(refresh: Refresher): void {
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    const run = () => latest.current();
    refreshers.add(run);
    return () => void refreshers.delete(run);
  }, []);
}

export const refreshHeldPage = async (): Promise<boolean> =>
  (await Promise.all([...refreshers].map((run) => run().catch(() => false)))).every(Boolean);

const SIGN_OUT_CHANNEL = "hamsu-main-sign-out";

/** Tells the other tabs that the user signed out, so they drop typed text. Carries no data. */
export function announceSignOut(): void {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(SIGN_OUT_CHANNEL);
  channel.postMessage(null);
  channel.close();
}

export function listenForSignOut(onSignOut: () => void): () => void {
  if (typeof BroadcastChannel === "undefined") return () => undefined;
  const channel = new BroadcastChannel(SIGN_OUT_CHANNEL);
  channel.onmessage = onSignOut;
  return () => channel.close();
}
