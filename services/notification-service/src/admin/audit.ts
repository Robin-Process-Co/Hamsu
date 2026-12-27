import { randomUUID } from "crypto";
import type { PoolClient } from "pg";

/** Operational audit of this service. Details name fields, never contact values or message text. */
export async function audit(
  db: PoolClient, operatorId: string, action: string, targetType: string, targetId: string, details: object = {},
): Promise<void> {
  await db.query(
    `INSERT INTO communication_audit (audit_id, actor_operator_id, action, target_type, target_id, details)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [randomUUID(), operatorId, action, targetType, targetId, JSON.stringify(details)],
  );
}
