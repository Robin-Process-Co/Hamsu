import { randomUUID } from "crypto";
import type { PoolClient } from "pg";
import { query } from "./admin-db";

export async function writeAdminAudit(input: {
  adminActorId: string;
  action: string;
  status: "success" | "failure" | "denied" | "incomplete" | "challenge";
  targetResourceId?: string | null;
  ipAddress?: string | null;
  detail?: Record<string, unknown> | null;
  /** Writes the record in the caller's transaction, so that the change and its record exist together. */
  client?: PoolClient;
}): Promise<void> {
  // Never accept secret-bearing fields into detail.
  const safeDetail = input.detail
    ? Object.fromEntries(
        Object.entries(input.detail).filter(
          ([k]) =>
            !/password|secret|totp|token|credential/i.test(k),
        ),
      )
    : null;
  const sql =
    `INSERT INTO admin_panel_audit (
      panel_audit_id, timestamp, admin_actor_id, action, target_resource_id, ip_address, status, detail
    ) VALUES ($1, NOW(), $2, $3, $4, $5, $6, $7::jsonb)`;
  const values = [
    randomUUID(),
    input.adminActorId,
    input.action,
    input.targetResourceId ?? null,
    input.ipAddress ?? null,
    input.status,
    safeDetail ? JSON.stringify(safeDetail) : null,
  ];
  await (input.client ? input.client.query(sql, values) : query(sql, values));
}

/**
 * For the record of something already done outside this database. Its loss must not turn a success
 * into a reported failure; it goes to the log instead.
 */
export function reportLostRecord(action: string): () => void {
  return () => console.error(JSON.stringify({ level: "error", service: "admin-panel", event: "admin_audit_write_failed", action }));
}
