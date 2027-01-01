/**
 * The service's published events: written in the transaction of the change, sent after it and marked
 * published only once the broker took them. At-least-once: consumers are idempotent.
 */
import { closeBrokerConnection, eventPublisher, keepSender, logError } from "@hamsu/shared";
import { query, withTransaction } from "./db";

const EXCHANGE = "hamsu.domain";
const CONNECT_TIMEOUT_MS = 10_000;

export type Envelope = {
  event_id: string; event_type: string; timestamp: string; aggregate_id: string; actor_id: null;
  anonymous_alias: null; correlation_id: null; schema_version: number; payload: Record<string, unknown>;
};

/** Oldest first; stops at the first event that cannot be sent, which stays pending. */
export async function publishPending(publish: (envelope: Envelope) => Promise<void>): Promise<number> {
  let sent = 0;
  let failure: { error: unknown } | null = null;
  await withTransaction(async (db) => {
    // One sender at a time, so that the order holds.
    const [{ locked }] = await query<{ locked: boolean }>("SELECT pg_try_advisory_xact_lock(hashtext('outbox_message.sender')) AS locked", [], db);
    if (!locked) return;
    const rows = await query<{ outbox_id: string; event_id: string; aggregate_id: string; event_type: string; schema_version: number; payload: Record<string, unknown>; created_at: Date }>(
      "SELECT outbox_id, event_id, aggregate_id, event_type, schema_version, payload, created_at FROM outbox_message WHERE status = 'pending' ORDER BY created_at, outbox_id LIMIT 50 FOR UPDATE",
      [], db,
    );
    for (const row of rows) {
      try {
        await publish({
          event_id: row.event_id, event_type: row.event_type, timestamp: row.created_at.toISOString(), aggregate_id: row.aggregate_id,
          actor_id: null, anonymous_alias: null, correlation_id: null, schema_version: row.schema_version, payload: row.payload,
        });
      } catch (error) {
        await db.query("UPDATE outbox_message SET attempt_count = attempt_count + 1 WHERE outbox_id = $1", [row.outbox_id]);
        failure = { error };
        return;
      }
      await db.query(
        "UPDATE outbox_message SET status = 'published', published_at = clock_timestamp(), attempt_count = attempt_count + 1 WHERE outbox_id = $1",
        [row.outbox_id],
      );
      sent++;
    }
  });
  if (failure) throw (failure as { error: unknown }).error;
  return sent;
}

const OVERDUE_MINUTES = 5;
let warnedAt = 0;

/** Says in the log, every few minutes, that published events are still waiting for a queue or the broker. */
export async function warnOverdueEvents(): Promise<number> {
  const [{ waiting }] = await query<{ waiting: number }>(
    "SELECT COUNT(*)::int AS waiting FROM outbox_message WHERE status = 'pending' AND created_at < clock_timestamp() - make_interval(mins => $1)",
    [OVERDUE_MINUTES],
  );
  if (waiting && Date.now() - warnedAt >= OVERDUE_MINUTES * 60_000) {
    warnedAt = Date.now();
    logError("notification-service", "outbox_events_waiting", { waiting });
  }
  return waiting;
}

export async function createPublisher(url: string) {
  // Loaded lazily so unit tests never need a broker.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const connection = await require("amqplib").connect(url, { timeout: CONNECT_TIMEOUT_MS, clientProperties: { connection_name: "notification outbox" } });
  connection.on("error", () => undefined);
  try {
    const channel = await connection.createConfirmChannel();
    channel.on("error", () => undefined);
    await channel.assertExchange(EXCHANGE, "topic", { durable: true });
    return { publish: eventPublisher(channel, EXCHANGE), close: () => closeBrokerConnection(connection, channel) };
  } catch (err) {
    await closeBrokerConnection(connection, null);
    throw err;
  }
}

export function outboxSender(url: string): { tick: () => Promise<void>; close: () => Promise<void> } {
  return keepSender(() => createPublisher(url), (publisher) => publishPending(publisher.publish), { pollMs: 2000 });
}
