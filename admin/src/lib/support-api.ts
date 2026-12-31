import type { AdminSession } from "./admin-auth-service";
import { sendIdentityCommand } from "./kyc-command-client";
import { SYSTEM_MONITORING_VIEW } from "./scan-status";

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

/** Condition of the malware scan of identity files. Sent only after the Admin backend checked current `system_monitoring:view`. */
export function readDocumentScanStatus(session: AdminSession): Promise<{ status: number; body: unknown }> {
  return sendIdentityCommand(session, `${identityBase()}/internal/identity/document-scan/status`, {
    method: "GET", permission: SYSTEM_MONITORING_VIEW, sensitive: false,
  });
}
