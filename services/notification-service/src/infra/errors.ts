import { HttpException } from "@nestjs/common";

/** Business error with a stable machine code. The body never carries contact data. */
export class DomainError extends HttpException {
  constructor(readonly code: string, message: string, status: number) {
    super({ code, message }, status);
  }
}

export const badRequest = (code: string, message: string) => new DomainError(code, message, 400);
export const unauthorized = (message = "Session required") => new DomainError("UNAUTHORIZED", message, 401);
export const forbidden = (code: string, message: string) => new DomainError(code, message, 403);
export const notFound = (message = "Not found") => new DomainError("NOT_FOUND", message, 404);
export const conflict = (code: string, message: string) => new DomainError(code, message, 409);
export const unavailable = (code: string, message: string) => new DomainError(code, message, 503);
