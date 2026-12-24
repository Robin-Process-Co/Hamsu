/**
 * At most two uploads of an account at once (D-178). The slots are rows, so the limit holds
 * across sessions and instances; a slot left by a stopped upload expires.
 */
import { randomUUID } from "crypto";
import { query, withTransaction } from "../infra/db";
import { conflict } from "../infra/errors";

export const MAX_CONCURRENT_UPLOADS = 2;
/** Longer than a 5 MiB upload and its scan can take (the scanner times out at 60 seconds). */
const LEASE_SECONDS = 600;

export async function withUploadSlot<T>(accountId: string, work: () => Promise<T>): Promise<T> {
  const slot = randomUUID();
  await withTransaction(async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`upload:${accountId}`]);
    await db.query("DELETE FROM support_upload_slot WHERE account_id = $1 AND expires_at <= clock_timestamp()", [accountId]);
    const held = (await query<{ n: number }>(
      "SELECT COUNT(*)::int AS n FROM support_upload_slot WHERE account_id = $1", [accountId], db,
    ))[0].n;
    if (held >= MAX_CONCURRENT_UPLOADS) throw conflict("UPLOAD_LIMIT_REACHED", "Two uploads are already running");
    await db.query(
      `INSERT INTO support_upload_slot (slot_id, account_id, expires_at)
       VALUES ($1, $2, clock_timestamp() + make_interval(secs => $3))`,
      [slot, accountId, LEASE_SECONDS],
    );
  });
  try {
    return await work();
  } finally {
    // A failed release is covered by the lease.
    await query("DELETE FROM support_upload_slot WHERE slot_id = $1", [slot]).catch(() => undefined);
  }
}
