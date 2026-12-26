import { randomUUID } from "crypto";
import { getPool, query, type Db } from "./db";

export type DomainEvent = {
  eventType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
  /** Authenticated account, `system`, or an anonymous alias (Decision D-065). */
  actorId?: string | null;
  anonymousAlias?: string | null;
  correlationId?: string | null;
  schemaVersion?: number;
};

/**
 * Writes the event in the caller's transaction (architecture.md §3.4). If this insert
 * fails the business change rolls back with it, which is the fail-closed behaviour
 * Decision D-083 requires for audited mutations.
 */
export async function enqueueEvent(db: Db, event: DomainEvent): Promise<string> {
  const eventId = randomUUID();
  await query(
    `INSERT INTO outbox_message
       (outbox_id, event_id, aggregate_id, event_type, schema_version, payload, headers, status, created_at)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, 'pending', clock_timestamp())`,
    [
      randomUUID(),
      eventId,
      event.aggregateId,
      event.eventType,
      event.schemaVersion ?? 1,
      JSON.stringify(event.payload),
      JSON.stringify({
        actor_id: event.actorId ?? null,
        anonymous_alias: event.anonymousAlias ?? null,
        correlation_id: event.correlationId ?? null,
      }),
    ],
    db,
  );
  return eventId;
}

export type Envelope = {
  event_id: string;
  event_type: string;
  timestamp: string;
  aggregate_id: string;
  actor_id: string | null;
  anonymous_alias: string | null;
  correlation_id: string | null;
  schema_version: number;
  payload: Record<string, unknown>;
};

export type Publisher = (envelope: Envelope) => Promise<void>;

/**
 * Publishes pending rows in creation order. A row is marked published only after the
 * broker accepted it; a crash in between republishes it, so consumers must be idempotent
 * (at-least-once, architecture.md §3.2).
 *
 * Order is kept per aggregate (one invoice): a pass takes only the oldest pending row of each
 * invoice, so an event the broker cannot route (`EVENT_UNROUTABLE`) holds back the later rows of
 * its own invoice only. Events whose last attempt was refused as unroutable come after all others, so held invoices
 * cannot fill the batch and keep the others waiting; otherwise the order is that of creation. Any other failure says that the connection cannot be trusted: the pass ends, so
 * its transaction and row locks are not kept open for one time limit per row.
 */
export async function publishPending(publish: Publisher, batchSize = 50): Promise<number> {
  const client = await getPool().connect();
  let sent = 0;
  try {
    await client.query("BEGIN");
    const rows = await query<{
      outbox_id: string;
      event_id: string;
      aggregate_id: string;
      event_type: string;
      schema_version: number;
      payload: Record<string, unknown>;
      headers: { actor_id?: string | null; anonymous_alias?: string | null; correlation_id?: string | null } | null;
      created_at: Date;
    }>(
      `SELECT outbox_id, event_id, aggregate_id, event_type, schema_version, payload, headers, created_at
         FROM outbox_message o
        WHERE o.status = 'pending'
          AND NOT EXISTS (
            SELECT 1 FROM outbox_message earlier
             WHERE earlier.aggregate_id = o.aggregate_id AND earlier.status = 'pending'
               AND (earlier.created_at, earlier.outbox_id) < (o.created_at, o.outbox_id))
        ORDER BY (o.last_error LIKE 'EVENT_UNROUTABLE%') IS TRUE, o.created_at, o.outbox_id
        LIMIT $1
        FOR UPDATE OF o SKIP LOCKED`,
      [batchSize],
      client,
    );
    for (const row of rows) {
      try {
        await publish({
          event_id: row.event_id,
          event_type: row.event_type,
          timestamp: row.created_at.toISOString(),
          aggregate_id: row.aggregate_id,
          actor_id: row.headers?.actor_id ?? null,
          anonymous_alias: row.headers?.anonymous_alias ?? null,
          correlation_id: row.headers?.correlation_id ?? null,
          schema_version: row.schema_version,
          payload: row.payload,
        });
        await client.query(
          `UPDATE outbox_message
              SET status = 'published', published_at = clock_timestamp(), attempt_count = attempt_count + 1
            WHERE outbox_id = $1`,
          [row.outbox_id],
        );
        sent++;
      } catch (err) {
        await client.query(
          `UPDATE outbox_message SET attempt_count = attempt_count + 1, last_error = $2 WHERE outbox_id = $1`,
          [row.outbox_id, String((err as Error).message || err).slice(0, 500)],
        );
        // An unroutable event concerns its own invoice only; anything else ends the pass.
        if (!String((err as Error)?.message ?? err).startsWith("EVENT_UNROUTABLE")) break;
      }
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  return sent;
}
