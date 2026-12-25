import { HttpException } from "@nestjs/common";

/**
 * Business error with a stable machine code. The body never carries internal entities,
 * party identifiers or stack traces.
 */
export class DomainError extends HttpException {
  constructor(
    readonly code: string,
    message: string,
    status: number,
    readonly details?: Record<string, unknown>,
  ) {
    super({ code, message, ...(details ? { details } : {}) }, status);
  }
}

export const badRequest = (code: string, message: string, details?: Record<string, unknown>) =>
  new DomainError(code, message, 400, details);
export const unauthorized = (message = "Session required") =>
  new DomainError("UNAUTHORIZED", message, 401);
export const forbidden = (code: string, message: string) => new DomainError(code, message, 403);
export const notFound = (message = "Not found") => new DomainError("NOT_FOUND", message, 404);
export const conflict = (code: string, message: string, details?: Record<string, unknown>) =>
  new DomainError(code, message, 409, details);
export const unprocessable = (code: string, message: string, details?: Record<string, unknown>) =>
  new DomainError(code, message, 422, details);
export const unavailable = (code: string, message: string) => new DomainError(code, message, 503);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function requireUuid(value: unknown, field: string): string {
  if (typeof value !== "string" || !UUID_RE.test(value)) {
    throw badRequest("VALIDATION_FAILED", `${field} must be a UUID`);
  }
  return value.toLowerCase();
}
