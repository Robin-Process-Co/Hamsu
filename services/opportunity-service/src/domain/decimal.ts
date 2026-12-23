/**
 * Exact rational arithmetic for prices, quantities and scores.
 *
 * competition-rules.md §10.5 requires ranking on exact values, with no epsilon and no
 * display rounding. Decimal division is not exact, so every value is kept as a reduced
 * fraction of two integers. JavaScript numbers are never used for these values.
 */
export class Frac {
  private constructor(
    readonly n: bigint,
    readonly d: bigint,
  ) {}

  static readonly ZERO = Frac.of(0n);
  static readonly ONE = Frac.of(1n);
  static readonly HUNDRED = Frac.of(100n);

  static of(n: bigint, d: bigint = 1n): Frac {
    if (d === 0n) throw new Error("division by zero");
    if (d < 0n) {
      n = -n;
      d = -d;
    }
    const g = gcd(n < 0n ? -n : n, d);
    return new Frac(n / g, d / g);
  }

  add(o: Frac): Frac {
    return Frac.of(this.n * o.d + o.n * this.d, this.d * o.d);
  }
  sub(o: Frac): Frac {
    return Frac.of(this.n * o.d - o.n * this.d, this.d * o.d);
  }
  mul(o: Frac): Frac {
    return Frac.of(this.n * o.n, this.d * o.d);
  }
  div(o: Frac): Frac {
    if (o.n === 0n) throw new Error("division by zero");
    return Frac.of(this.n * o.d, this.d * o.n);
  }
  /** Exact three-way comparison: -1, 0 or 1. */
  cmp(o: Frac): -1 | 0 | 1 {
    const left = this.n * o.d;
    const right = o.n * this.d;
    return left < right ? -1 : left > right ? 1 : 0;
  }
  eq(o: Frac): boolean {
    return this.n === o.n && this.d === o.d;
  }
  lt(o: Frac): boolean {
    return this.cmp(o) < 0;
  }
  lte(o: Frac): boolean {
    return this.cmp(o) <= 0;
  }
  gt(o: Frac): boolean {
    return this.cmp(o) > 0;
  }
  gte(o: Frac): boolean {
    return this.cmp(o) >= 0;
  }
  isPositive(): boolean {
    return this.n > 0n;
  }
  isInteger(): boolean {
    return this.d === 1n;
  }
  min(o: Frac): Frac {
    return this.lte(o) ? this : o;
  }

  /** Canonical exact form, safe to store and compare as text. */
  toRatio(): string {
    return `${this.n}/${this.d}`;
  }

  /**
   * Exact decimal text when the value has a finite decimal expansion (true for every
   * price and quantity, which enter the system as decimals). Throws otherwise.
   */
  toDecimal(): string {
    let d = this.d;
    let twos = 0;
    let fives = 0;
    while (d % 2n === 0n) {
      d /= 2n;
      twos++;
    }
    while (d % 5n === 0n) {
      d /= 5n;
      fives++;
    }
    if (d !== 1n) throw new Error("value has no finite decimal form");
    return this.toFixedTruncated(Math.max(twos, fives));
  }

  /**
   * Decimal text truncated (not rounded) to `places`. For display projections only;
   * never an input to ranking.
   */
  toFixedTruncated(places: number): string {
    const negative = this.n < 0n;
    const abs = negative ? -this.n : this.n;
    const scaled = (abs * 10n ** BigInt(places)) / this.d;
    const digits = scaled.toString().padStart(places + 1, "0");
    const whole = digits.slice(0, digits.length - places);
    const frac = places > 0 ? digits.slice(digits.length - places).replace(/0+$/, "") : "";
    const text = frac ? `${whole}.${frac}` : whole;
    return negative && scaled !== 0n ? `-${text}` : text;
  }
}

function gcd(a: bigint, b: bigint): bigint {
  while (b !== 0n) {
    [a, b] = [b, a % b];
  }
  return a === 0n ? 1n : a;
}

/**
 * Bounds on accepted input text. They limit request size only; they are not a monetary
 * precision rule (competition-rules.md §10.5 introduces none).
 */
const DECIMAL_RE = /^\d{1,30}(\.\d{1,18})?$/;

/** Parses a non-negative plain decimal string. Returns null for anything else. */
export function parseDecimal(input: unknown): Frac | null {
  if (typeof input !== "string") return null;
  const text = input.trim();
  if (!DECIMAL_RE.test(text)) return null;
  const [whole, frac = ""] = text.split(".");
  return Frac.of(BigInt(whole + frac), 10n ** BigInt(frac.length));
}

/** Parses a value read back from PostgreSQL NUMERIC (always a plain decimal string). */
export function fromNumeric(value: string | null | undefined): Frac | null {
  if (value === null || value === undefined) return null;
  const text = String(value);
  const negative = text.startsWith("-");
  const [whole, frac = ""] = (negative ? text.slice(1) : text).split(".");
  if (!/^\d+$/.test(whole) || !/^\d*$/.test(frac)) {
    throw new Error("unexpected NUMERIC text");
  }
  const parsed = Frac.of(BigInt(whole + frac), 10n ** BigInt(frac.length));
  return negative ? Frac.ZERO.sub(parsed) : parsed;
}

export function mustNumeric(value: string | null | undefined): Frac {
  const parsed = fromNumeric(value);
  if (!parsed) throw new Error("required NUMERIC is null");
  return parsed;
}
