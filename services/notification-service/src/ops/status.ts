/** States and counts for a monitor outside this service. No content and no identifiers. */
import { query } from "../infra/db";

let consumerConnected = false;
export const setConsumerConnected = (value: boolean): void => {
  consumerConnected = value;
};

let marketConsumerConnected = false;
export const setMarketConsumerConnected = (value: boolean): void => {
  marketConsumerConnected = value;
};

export async function beat(worker: "delivery"): Promise<void> {
  await query(
    `INSERT INTO worker_heartbeat (worker, beat_at) VALUES ($1, clock_timestamp())
     ON CONFLICT (worker) DO UPDATE SET beat_at = EXCLUDED.beat_at`,
    [worker],
  );
}

export async function operationalStatus() {
  const row = (await query<{ beat: number | null; due: number; oldest: number | null; unknown: number }>(
    `SELECT (SELECT EXTRACT(EPOCH FROM clock_timestamp() - beat_at)::int FROM worker_heartbeat WHERE worker = 'delivery') AS beat,
            COUNT(*) FILTER (WHERE status = 'pending' AND next_attempt_at <= clock_timestamp())::int AS due,
            EXTRACT(EPOCH FROM clock_timestamp() - MIN(next_attempt_at)
              FILTER (WHERE status = 'pending' AND next_attempt_at <= clock_timestamp()))::int AS oldest,
            COUNT(*) FILTER (WHERE status = 'unknown')::int AS unknown
       FROM notification_record WHERE channel = 'sms' OR (channel = 'email' AND $1)`,
    [process.env.NOTIFICATION_EMAIL_ENABLED === "true"],
  ))[0];
  const deferred = (await query<{ n: number }>("SELECT COUNT(*)::int AS n FROM market_deferred_event"))[0].n;
  return {
    consumerConnected, deliveryHeartbeatAgeSeconds: row.beat, dueDeliveries: row.due,
    oldestDueSeconds: row.oldest, unknownDeliveries: row.unknown,
    // Null while the marketplace notices are switched off.
    marketConsumerConnected: process.env.NOTIFICATION_MARKET_NOTICES_ENABLED === "true" ? marketConsumerConnected : null,
    deferredMarketEvents: deferred,
  };
}
