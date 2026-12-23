/**
 * Exact decimal helpers for prices and quantities.
 *
 * Amounts travel and are compared as decimal strings; binary floating point is never used,
 * so what the participant sees is exactly what the server will evaluate. The server remains
 * the authority for every rule; these helpers only prepare and explain input.
 */

const PERSIAN_ZERO = 0x06f0;
const ARABIC_ZERO = 0x0660;

/** Converts Persian and Arabic-Indic digits and separators to ASCII and drops grouping marks. */
export function normalizeDigits(input: string): string {
  let out = "";
  for (const ch of input) {
    const code = ch.codePointAt(0)!;
    if (code >= PERSIAN_ZERO && code <= PERSIAN_ZERO + 9) out += String(code - PERSIAN_ZERO);
    else if (code >= ARABIC_ZERO && code <= ARABIC_ZERO + 9) out += String(code - ARABIC_ZERO);
    else if (ch === "٫" || ch === "/") out += ".";
    else if (ch === "٬" || ch === "," || ch === "،" || ch === " " || ch === "\u200c") continue;
    else out += ch;
  }
  return out.trim();
}

const DECIMAL_RE = /^\d{1,30}(\.\d{1,18})?$/;

/** Canonical decimal string (no leading zeros, no trailing fractional zeros) or null. */
export function parseDecimal(input: string): string | null {
  const text = normalizeDigits(input);
  if (!DECIMAL_RE.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  const w = whole.replace(/^0+(?=\d)/, "");
  const f = fraction.replace(/0+$/, "");
  return f ? `${w}.${f}` : w;
}

type Scaled = { value: bigint; scale: number };

function scaled(text: string): Scaled {
  const [whole, fraction = ""] = text.split(".");
  return { value: BigInt(whole + fraction), scale: fraction.length };
}

function align(a: string, b: string): [bigint, bigint, number] {
  const x = scaled(a);
  const y = scaled(b);
  const scale = Math.max(x.scale, y.scale);
  return [x.value * BigInt(10) ** BigInt(scale - x.scale), y.value * BigInt(10) ** BigInt(scale - y.scale), scale];
}

function unscale(value: bigint, scale: number): string {
  const negative = value < BigInt(0);
  const digits = (negative ? -value : value).toString().padStart(scale + 1, "0");
  const whole = digits.slice(0, digits.length - scale);
  const fraction = scale ? digits.slice(digits.length - scale).replace(/0+$/, "") : "";
  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

/** -1, 0 or 1. Both arguments must be canonical decimals. */
export function compareDecimal(a: string, b: string): number {
  const [x, y] = align(a, b);
  return x < y ? -1 : x > y ? 1 : 0;
}

export function addDecimal(a: string, b: string): string {
  const [x, y, scale] = align(a, b);
  return unscale(x + y, scale);
}

export function subtractDecimal(a: string, b: string): string {
  const [x, y, scale] = align(a, b);
  return unscale(x - y, scale);
}

export function multiplyDecimal(a: string, b: string): string {
  const x = scaled(a);
  const y = scaled(b);
  return unscale(x.value * y.value, x.scale + y.scale);
}

/** True when `value - origin` is a whole number of `step`s (the price and quantity grids). */
export function isOnGrid(value: string, origin: string, step: string): boolean {
  const [v, o, scale1] = align(value, origin);
  const diff = unscale(v - o, scale1).replace(/^-/, "");
  const [d, s] = align(diff, step);
  return s !== BigInt(0) && d % s === BigInt(0);
}

/**
 * Locale presentation of a decimal string: grouping and digits only, never rounding.
 * Persian uses Persian digits with "٬" and "٫"; English uses "," and ".".
 */
export function formatDecimal(value: string | null | undefined, locale: string): string {
  if (value === null || value === undefined || value === "") return "—";
  const negative = value.startsWith("-");
  const [whole, fraction] = (negative ? value.slice(1) : value).split(".");
  const fa = locale === "fa";
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, fa ? "٬" : ",");
  const text = `${negative ? "-" : ""}${grouped}${fraction ? `${fa ? "٫" : "."}${fraction}` : ""}`;
  return fa ? text.replace(/\d/g, (d) => String.fromCodePoint(PERSIAN_ZERO + Number(d))) : text;
}

/**
 * A score for reading: at most two decimal places, rounded half up from the exact decimal
 * string. Presentation only (owner decision, TASK 14J): ranking and tie-breaking always use
 * the exact value on the server, and the exact value stays available to the viewer.
 */
export function roundDecimal(value: string, places: number): string {
  const negative = value.startsWith("-");
  const [whole, fraction = ""] = (negative ? value.slice(1) : value).split(".");
  if (fraction.length <= places) return value;
  const kept = BigInt(whole + fraction.slice(0, places)) + (fraction.charCodeAt(places) >= 53 ? BigInt(1) : BigInt(0));
  const text = unscale(kept, places);
  return negative && /[1-9]/.test(text) ? `-${text}` : text;
}

export function formatScore(value: string | null | undefined, locale: string): string {
  return value ? formatDecimal(roundDecimal(value, 2), locale) : "—";
}

/** Digits of a whole number in the page language, without grouping (years, days, clock fields). */
export function localDigits(value: number, locale: string, minLength = 1): string {
  const text = String(Math.trunc(value)).padStart(minLength, "0");
  return locale === "fa" ? text.replace(/\d/g, (d) => String.fromCodePoint(PERSIAN_ZERO + Number(d))) : text;
}

export function formatInteger(value: number, locale: string): string {
  return formatDecimal(String(Math.trunc(value)), locale);
}
