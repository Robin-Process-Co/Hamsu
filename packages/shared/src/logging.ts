export type LogFields = Record<string, unknown>;

/** Never log passwords, OTPs, TOTP secrets, or reset tokens. */
const REDACT_KEYS = new Set([
  "password",
  "otp",
  "code",
  "totp",
  "token",
  "refresh_token",
  "access_token",
  "authorization",
  "secret",
  "smtp_password",
]);

export function sanitizeForLog(input: unknown): unknown {
  if (input == null || typeof input !== "object") return input;
  if (Array.isArray(input)) return input.map(sanitizeForLog);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (REDACT_KEYS.has(k.toLowerCase())) {
      out[k] = "[REDACTED]";
    } else {
      out[k] = sanitizeForLog(v);
    }
  }
  return out;
}

export function logInfo(service: string, message: string, fields?: LogFields) {
  const traceId = fields?.["trace-id"] ?? fields?.traceId;
  const spanId = fields?.["span-id"] ?? fields?.spanId;
  // eslint-disable-next-line no-console
  console.log(
    JSON.stringify({
      level: "info",
      service,
      message,
      "trace-id": traceId,
      "span-id": spanId,
      fields: fields ? sanitizeForLog(fields) : undefined,
      ts: new Date().toISOString(),
    }),
  );
}
