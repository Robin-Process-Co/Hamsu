/**
 * Rules for a selfie recorded in the page, apart from the component so that they can be tested without a camera.
 * The server decides whether a video is accepted; these values only keep a recording well inside its limits
 * (5 MB, 60 seconds, H.264 in MP4 or VP8/VP9 in WebM).
 */

/** A recording ends by itself after this time. */
export const SELFIE_SECONDS = 20;
/** With {@link SELFIE_SECONDS} this gives about 3.8 MB. It is a wish: the browser may write somewhat more or less. */
export const SELFIE_BITS_PER_SECOND = 1_500_000;

/** The largest file that the server takes. */
export const SELFIE_MAX_BYTES = 5 * 1024 * 1024;
/** Time to look into the camera between the click and the recording. */
export const SELFIE_COUNTDOWN_SECONDS = 3;

/** MP4 names its codec here because a browser may otherwise put one into it that is refused. */
const KINDS = ["video/mp4;codecs=avc1.42E01E", "video/mp4;codecs=avc1", "video/webm;codecs=vp8", "video/webm;codecs=vp9"];

export type SelfieProblem = "denied" | "missing" | "inUse" | "failed" | "interrupted" | "tooLarge";
export type SelfieAdvice = "short" | "dark" | "bright";

/** Advice only, from our own estimate: the limits of the identity check are not published, so nothing is refused here. */
const SHORT_BELOW_MS = 3000;
const DARK_BELOW = 45;
const BRIGHT_ABOVE = 225;

/** What the person may want to do better. `brightness`: samples of the picture from 0 (black) to 255 (white). */
export function selfieAdvice(durationMs: number, brightness: readonly number[]): SelfieAdvice | null {
  if (durationMs < SHORT_BELOW_MS) return "short";
  if (!brightness.length) return null;
  const middle = [...brightness].sort((a, b) => a - b)[Math.floor(brightness.length / 2)];
  return middle < DARK_BELOW ? "dark" : middle > BRIGHT_ABOVE ? "bright" : null;
}

/** The mean brightness of the pixels of a canvas (RGBA). */
export function brightnessOf(pixels: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i + 3 < pixels.length; i += 4) sum += 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2];
  return pixels.length ? sum / (pixels.length / 4) : 0;
}

/** The first accepted kind that this browser can write, or null. */
export function selfieKind(isSupported: (kind: string) => boolean): string | null {
  return KINDS.find((kind) => isSupported(kind)) ?? null;
}

/** The kind this browser records, or null where the page cannot record and only a file can be chosen. */
export function recordableKind(): string | null {
  if (typeof window === "undefined" || typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) return null;
  return selfieKind((kind) => MediaRecorder.isTypeSupported(kind));
}

/** The recording as a file, with the plain type of its container; null when nothing was recorded. */
export function selfieFile(parts: Blob[], kind: string): File | null {
  const type = kind.split(";")[0].trim().toLowerCase();
  const file = new File(parts, type === "video/mp4" ? "selfie.mp4" : "selfie.webm", { type });
  return file.size > 0 ? file : null;
}

/** Why the camera did not open, from the name of the browser's error. */
export function selfieProblem(error: unknown): SelfieProblem {
  const name = error instanceof Error ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "denied";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "missing";
  if (name === "NotReadableError" || name === "AbortError") return "inUse";
  return "failed";
}
