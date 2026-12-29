/**
 * Retention (D-178): delivery records 180 days after they reached a final state (the send
 * records of access codes and test messages among them; those of result-confirmation codes are
 * evidence (D-291) and are not deleted until their period is decided), support
 * tickets two years after closure. A hold stops deletion. Nothing runs unless
 * RETENTION_CLEANUP_ENABLED is "true". Administrative audit, incidents and every record of
 * another domain are outside both periods.
 *
 * Support tickets hold documents, so their cleanup is also closed by DOCUMENT_DELETION_APPROVED.
 *
 * `unknown` deliveries are not final: they wait for reconciliation and are kept.
 */
import { randomUUID } from "crypto";
import type { PoolClient } from "pg";
import { query, withTransaction } from "../infra/db";
import { badRequest, notFound } from "../infra/errors";
import { audit } from "../admin/audit";
import { attachmentPorts } from "../attachments/support-attachments";

export const DELIVERY_RETENTION_DAYS = 180;
export const SUPPORT_RETENTION_YEARS = 2;
/**
 * D-278: no document is deleted until the retention policy and the execution procedure are approved.
 * A constant and not a setting: no environment value can open it, only a reviewed change that names
 * the approval. That change must also make the cleanup read the published retention.support_months:
 * SUPPORT_RETENTION_YEARS would delete after 24 months although a longer period is in force.
 */
export const DOCUMENT_DELETION_APPROVED: boolean = false;

/** The cleanups that may run now. Empty while the switch is off. */
export function permittedCleanups(): Array<[name: string, run: () => Promise<number>]> {
  if (process.env.RETENTION_CLEANUP_ENABLED !== "true") return [];
  const permitted: Array<[string, () => Promise<number>]> = [["delivery_retention", () => cleanDeliveryRecords()]];
  if (DOCUMENT_DELETION_APPROVED) permitted.push(["ticket_retention", () => cleanClosedTickets()]);
  return permitted;
}

const BATCH = 500;
const MAX_BATCHES = 20;

const logRun = (db: PoolClient, policy: "delivery" | "support", cutoff: Date, deleted: number) => db.query(
  "INSERT INTO retention_run (run_id, policy, cutoff, deleted) VALUES ($1, $2, $3, $4)",
  [randomUUID(), policy, cutoff, deleted],
);

/** One transaction per batch: a failure leaves whole records, and a repeat continues. */
export async function cleanDeliveryRecords(batch = BATCH): Promise<number> {
  let total = 0;
  for (let i = 0; i < MAX_BATCHES; i++) {
    const deleted = await withTransaction(async (db) => {
      const cutoff = (await query<{ at: Date }>(
        "SELECT clock_timestamp() - make_interval(days => $1) AS at", [DELIVERY_RETENTION_DAYS], db,
      ))[0].at;
      const ids = (await query<{ notification_id: string }>(
        `SELECT notification_id FROM notification_record n
          WHERE status IN ('accepted', 'delivered', 'failed', 'expired', 'cancelled') AND updated_at < $1
            AND NOT EXISTS (SELECT 1 FROM retention_hold h WHERE h.released_at IS NULL
                  AND ((h.target_type = 'notification' AND h.target_id = n.notification_id::text)
                    OR (h.target_type = 'incident' AND h.target_id = n.incident_id)))
          ORDER BY updated_at LIMIT $2 FOR UPDATE SKIP LOCKED`,
        [cutoff, batch], db,
      )).map((r) => r.notification_id);
      if (!ids.length) return 0;
      for (const table of ["in_app_inbox_item", "delivery_attempt", "notification_record"]) {
        await db.query(`DELETE FROM ${table} WHERE notification_id = ANY($1::uuid[])`, [ids]);
      }
      await logRun(db, "delivery", cutoff, ids.length);
      return ids.length;
    });
    total += deleted;
    if (deleted < batch) break;
  }
  return total + await cleanSmsSends(batch);
}

/** An unknown outcome, and a send that never got its answer, are not final: they are kept. */
async function cleanSmsSends(batch: number): Promise<number> {
  let total = 0;
  for (const [table, key, only] of [
    ["sms_access_code_send", "message_key", "kind = 'access_code' AND"], ["sms_test_send", "test_id", ""],
  ]) {
    for (let i = 0; i < MAX_BATCHES; i++) {
      const deleted = await withTransaction(async (db) => {
        const cutoff = (await query<{ at: Date }>(
          "SELECT clock_timestamp() - make_interval(days => $1) AS at", [DELIVERY_RETENTION_DAYS], db,
        ))[0].at;
        const { rowCount } = await db.query(
          `DELETE FROM ${table} WHERE ${key} IN (
             SELECT ${key} FROM ${table} WHERE ${only} outcome IN ('accepted', 'refused', 'unavailable') AND created_at < $1
              ORDER BY created_at LIMIT $2 FOR UPDATE SKIP LOCKED)`,
          [cutoff, batch],
        );
        if (rowCount) await logRun(db, "delivery", cutoff, rowCount);
        return rowCount ?? 0;
      });
      total += deleted;
      if (deleted < batch) break;
    }
  }
  return total;
}

/**
 * A reopened ticket has no closure time until it is closed again. A ticket with files waits
 * while the storage is unbound. Stored objects go first; removing one twice is harmless.
 */
export async function cleanClosedTickets(batch = 50): Promise<number> {
  return withTransaction(async (db) => {
    const cutoff = (await query<{ at: Date }>(
      "SELECT clock_timestamp() - make_interval(years => $1) AS at", [SUPPORT_RETENTION_YEARS], db,
    ))[0].at;
    const io = attachmentPorts();
    const ids = (await query<{ ticket_id: string }>(
      `SELECT ticket_id FROM customer_ticket t
        WHERE status = 'closed' AND closed_at < $1
          AND NOT EXISTS (SELECT 1 FROM retention_hold h
                           WHERE h.released_at IS NULL AND h.target_type = 'ticket' AND h.target_id = t.ticket_id::text)
          AND ($3 OR NOT EXISTS (SELECT 1 FROM support_attachment a WHERE a.ticket_id = t.ticket_id))
        ORDER BY closed_at LIMIT $2 FOR UPDATE SKIP LOCKED`,
      [cutoff, batch, io !== null], db,
    )).map((r) => r.ticket_id);
    if (!ids.length) return 0;
    const files = await query<{ object_key: string }>(
      "SELECT object_key FROM support_attachment WHERE ticket_id = ANY($1::uuid[])", [ids], db,
    );
    for (const file of files) await io!.delete(file.object_key);
    await db.query(
      `DELETE FROM support_attachment_scan WHERE attachment_id IN
         (SELECT attachment_id FROM support_attachment WHERE ticket_id = ANY($1::uuid[]))`, [ids],
    );
    for (const table of ["support_attachment", "customer_ticket_message", "customer_ticket_history",
      "support_ticket_read", "support_ticket_access", "support_escalation", "customer_ticket"]) {
      await db.query(`DELETE FROM ${table} WHERE ticket_id = ANY($1::uuid[])`, [ids]);
    }
    await logRun(db, "support", cutoff, ids.length);
    return ids.length;
  });
}

/** Legal or security hold. No route exposes it: no permission is assigned to it yet. */
export async function placeHold(
  operatorId: string, targetType: "notification" | "incident" | "ticket", targetId: string, reason: string,
): Promise<string> {
  const why = String(reason).trim();
  if (!why || why.length > 500) throw badRequest("VALIDATION_FAILED", "reason must be 1 to 500 characters");
  const id = randomUUID();
  await withTransaction(async (db) => {
    await db.query(
      "INSERT INTO retention_hold (hold_id, target_type, target_id, reason, created_by) VALUES ($1, $2, $3, $4, $5)",
      [id, targetType, targetId, why, operatorId],
    );
    await audit(db, operatorId, "retention.hold", targetType, targetId);
  });
  return id;
}

export async function releaseHold(operatorId: string, holdId: string): Promise<void> {
  await withTransaction(async (db) => {
    const released = await query<{ target_type: string; target_id: string }>(
      `UPDATE retention_hold SET released_at = clock_timestamp() WHERE hold_id = $1 AND released_at IS NULL
        RETURNING target_type, target_id`, [holdId], db,
    );
    if (!released.length) throw notFound();
    await audit(db, operatorId, "retention.release", released[0].target_type, released[0].target_id);
  });
}
