/**
 * Run once after a database restore, with the service stopped and before any worker starts.
 * A restored record that was still waiting may have been sent after the backup was taken,
 * so it becomes `unknown` and is never sent again. A missed message is preferred to a repeat.
 *
 *   node dist/ops/after-restore.js            counts only
 *   node dist/ops/after-restore.js --confirm  changes the records
 *
 * Broker messages that arrived after the backup are a separate, named step (runbook).
 */
import { audit } from "../admin/audit";
import { closePool, query, withTransaction } from "../infra/db";

/** The audit needs an actor; this step is run by infrastructure, not by an Admin operator. */
const NO_OPERATOR = "00000000-0000-0000-0000-000000000000";

export type RestoreHold = { records: number; codes: number; reminders: number };

const WAITING = "channel <> 'in_app' AND status IN ('pending', 'sending')";
const OPEN_CODE = "consumed_at IS NULL AND invalidated_at IS NULL";
const DUE_REMINDER = "recovered_at IS NULL AND reminder_sent_at IS NULL";

export async function holdRestoredSends(confirm: boolean): Promise<RestoreHold> {
  return withTransaction(async (db) => {
    if (!confirm) {
      return (await query<RestoreHold>(
        `SELECT (SELECT COUNT(*) FROM notification_record WHERE ${WAITING})::int AS records,
                (SELECT COUNT(*) FROM contact_verification WHERE ${OPEN_CODE})::int AS codes,
                (SELECT COUNT(*) FROM incident WHERE ${DUE_REMINDER})::int AS reminders`, [], db,
      ))[0];
    }
    const changed = {
      records: (await db.query(
        `UPDATE notification_record
            SET status = 'unknown', failure_code = 'RESTORED', claimed_at = NULL, updated_at = clock_timestamp()
          WHERE ${WAITING}`,
      )).rowCount ?? 0,
      codes: (await db.query(
        `UPDATE contact_verification SET invalidated_at = clock_timestamp() WHERE ${OPEN_CODE}`,
      )).rowCount ?? 0,
      // The one reminder may already have gone out; it is not sent for these incidents.
      reminders: (await db.query(
        `UPDATE incident SET reminder_sent_at = clock_timestamp() WHERE ${DUE_REMINDER}`,
      )).rowCount ?? 0,
    };
    await audit(db, NO_OPERATOR, "restore.hold_sends", "notification_service", "restore", changed);
    return changed;
  });
}

async function main(): Promise<void> {
  const confirm = process.argv.includes("--confirm");
  try {
    const result = await holdRestoredSends(confirm);
    console.log(JSON.stringify({ applied: confirm, ...result }));
  } finally {
    await closePool();
  }
}

if (require.main === module) {
  main().catch((err: unknown) => {
    // No connection string or row content in the output.
    console.error(`after-restore failed: ${err instanceof Error ? err.name : "error"}`);
    process.exitCode = 1;
  });
}
