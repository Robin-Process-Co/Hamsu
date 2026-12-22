import { createHash } from "crypto";
import { conflict, unavailable } from "./errors";
import { redisCommand } from "./redis";

export type StoredResponse = { status: number; body: unknown };

type Record_ =
  | { state: "in_progress"; fingerprint: string }
  | { state: "completed"; fingerprint: string; response: StoredResponse };

/** Storage seam so tests can interrupt Redis at exact points. Production uses Redis only. */
export type IdempotencyStore = {
  setIfAbsent(key: string, value: string, ttlSeconds: number): Promise<boolean>;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  del(key: string): Promise<void>;
};

export const redisIdempotencyStore: IdempotencyStore = {
  async setIfAbsent(key, value, ttlSeconds) {
    return (await redisCommand(["SET", key, value, "NX", "EX", String(ttlSeconds)])) === "OK";
  },
  get: (key) => redisCommand(["GET", key]),
  async set(key, value, ttlSeconds) {
    await redisCommand(["SET", key, value, "EX", String(ttlSeconds)]);
  },
  async del(key) {
    await redisCommand(["DEL", key]);
  },
};

/** Stable fingerprint of the caller and the request payload. */
export function fingerprint(parts: unknown): string {
  return createHash("sha256").update(canonical(parts)).digest("hex");
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
}

/** Per-operation TTL from configuration (Decision D-062). No value is assumed in code. */
export function idempotencyTtlSeconds(operation: string): number {
  const name = `IDEMPOTENCY_TTL_${operation.toUpperCase()}_SECONDS`;
  const value = Number(process.env[name]);
  if (!Number.isInteger(value) || value <= 0) {
    throw unavailable("IDEMPOTENCY_UNCONFIGURED", `${name} is not configured`);
  }
  return value;
}

export type IdempotentOutcome = { response: StoredResponse; replayed: boolean };

/**
 * Decision D-062. Redis is the authority for idempotency records.
 *
 * - Same key and fingerprint after completion: the original response is replayed.
 * - Same key, different fingerprint: conflict.
 * - Same key while the first execution is still running: conflict.
 * - Redis unreachable before execution: the command is refused and nothing is written.
 * - `execute` fails for a non-business reason: the reservation is released so the caller may retry.
 * - Redis unreachable after `execute` committed: the committed response is still returned
 *   to this caller; the reservation then expires on its own TTL.
 *
 * `execute` returns the response to cache; business rejections are responses too, so a
 * retried rejected request gets the same answer.
 */
export async function runIdempotent(
  store: IdempotencyStore,
  opts: { operation: string; scope: string; key: string; fingerprint: string; ttlSeconds: number },
  execute: () => Promise<StoredResponse>,
): Promise<IdempotentOutcome> {
  const redisKey = `idem:${opts.operation}:${opts.scope}:${opts.key}`;
  const pending: Record_ = { state: "in_progress", fingerprint: opts.fingerprint };

  let reserved: boolean;
  try {
    reserved = await store.setIfAbsent(redisKey, JSON.stringify(pending), opts.ttlSeconds);
  } catch {
    throw unavailable("IDEMPOTENCY_STORE_UNAVAILABLE", "Request could not be safely accepted; retry later");
  }

  if (!reserved) {
    let raw: string | null;
    try {
      raw = await store.get(redisKey);
    } catch {
      throw unavailable("IDEMPOTENCY_STORE_UNAVAILABLE", "Request could not be safely accepted; retry later");
    }
    const existing = raw ? (JSON.parse(raw) as Record_) : null;
    if (!existing) {
      // The record expired between the two calls; the caller may retry.
      throw conflict("IDEMPOTENCY_IN_PROGRESS", "The same request is being processed");
    }
    if (existing.fingerprint !== opts.fingerprint) {
      throw conflict("IDEMPOTENCY_KEY_REUSED", "Idempotency key was used with a different request");
    }
    if (existing.state === "in_progress") {
      throw conflict("IDEMPOTENCY_IN_PROGRESS", "The same request is being processed");
    }
    return { response: existing.response, replayed: true };
  }

  let response: StoredResponse;
  try {
    response = await execute();
  } catch (err) {
    try {
      await store.del(redisKey);
    } catch {
      // Left to expire; a retry sees IDEMPOTENCY_IN_PROGRESS until then.
    }
    throw err;
  }

  const done: Record_ = { state: "completed", fingerprint: opts.fingerprint, response };
  try {
    await store.set(redisKey, JSON.stringify(done), opts.ttlSeconds);
  } catch {
    // The work is committed. Losing the cache write must not lose the acknowledgement.
  }
  return { response, replayed: false };
}
