import type { AdminSession } from "./admin-auth-service";
import { sendIdentityCommand } from "./kyc-command-client";

function identityBase(): string {
  return (process.env.IDENTITY_SUPPORT_API_BASE || "http://identity-service:3001").replace(/\/$/, "");
}

/**
 * Admin backend → identity support commands, on the internal network only (Decision D-161).
 * The operator's session token never leaves the Admin backend: each call carries the service
 * token and an operator token that only identity-service accepts.
 */
export function identitySupportCommand(
  session: AdminSession,
  operation: "tickets",
  input: { method: "GET" | "POST"; body?: unknown },
): Promise<{ status: number; body: unknown }> {
  return sendIdentityCommand(session, `${identityBase()}/internal/identity/support/${operation}`, {
    method: input.method,
    body: input.method === "GET" ? undefined : input.body,
    sensitive: input.method !== "GET",
  });
}
