export const LOGO_INTRO_SESSION_KEY = "hamsu.auth.logoIntro.shown";

/** Proposed timing from the auth UI milestone (ms). */
export const LOGO_INTRO_FADE_MS = 400;
export const LOGO_INTRO_HOLD_MS = 150;
export const LOGO_INTRO_OUT_MS = 200;

export function readLogoIntroShown(): boolean {
  try {
    if (typeof window === "undefined") return false;
    return window.sessionStorage.getItem(LOGO_INTRO_SESSION_KEY) === "1";
  } catch {
    return false;
  }
}

export function markLogoIntroShown(): void {
  try {
    if (typeof window === "undefined") return;
    window.sessionStorage.setItem(LOGO_INTRO_SESSION_KEY, "1");
  } catch {
    // Graceful failure: intro may replay if storage is unavailable.
  }
}

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
