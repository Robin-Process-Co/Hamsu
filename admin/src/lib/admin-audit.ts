import { randomUUID } from "crypto";
import { query } from "./admin-db";

export async function writeAdminAudit(input: {
  adminActorId: string;
  action: string;
  status: "success" | "failure" | "denied" | "incomplete" | "challenge";
  targetResourceId?: string | null;
  ipAddress?: string | null;
  detail?: Record<string, unknown> | null;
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
  await query(
    `INSERT INTO admin_panel_audit (
      panel_audit_id, timestamp, admin_actor_id, action, target_resource_id, ip_address, status, detail
    ) VALUES ($1, NOW(), $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      randomUUID(),
      input.adminActorId,
      input.action,
      input.targetResourceId ?? null,
      input.ipAddress ?? null,
      input.status,
      safeDetail ? JSON.stringify(safeDetail) : null,
    ],
  );
}
