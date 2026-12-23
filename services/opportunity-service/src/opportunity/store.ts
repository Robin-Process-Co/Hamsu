import { randomUUID } from "crypto";
import type { PoolClient } from "pg";
import { query, type Db } from "../infra/db";
import { conflict } from "../infra/errors";
import { enqueueEvent } from "../infra/outbox";
import { scheduleJob } from "../infra/jobs";
import { SELECT_COLUMNS, parameterPayload, type OpportunityRow, type OpportunityState } from "./model";

export const ACTIVATE_JOB = "opportunity_activate";
export const END_JOB = "opportunity_end";

export type TransitionActor = {
  type: "organizer" | "admin" | "system";
  id: string | null;
  correlationId?: string | null;
};

export async function loadOpportunity(db: Db, id: string, forUpdate = false): Promise<OpportunityRow | null> {
  const rows = await query<OpportunityRow>(
    `SELECT ${SELECT_COLUMNS} FROM opportunity WHERE opportunity_id = $1${forUpdate ? " FOR UPDATE" : ""}`,
    [id],
    db,
  );
  return rows[0] ?? null;
}

export async function dbNow(db: Db): Promise<Date> {
  const rows = await query<{ now: Date }>("SELECT date_trunc('milliseconds', clock_timestamp()) AS now", [], db);
  return rows[0].now;
}

export async function recordHistory(
  db: PoolClient,
  opportunityId: string,
  from: OpportunityState | null,
  to: OpportunityState,
  actor: TransitionActor,
  reason: string | null,
): Promise<void> {
  // opportunity-publishing.md "Audit logging": every status change is recorded.
  await query(
    `INSERT INTO opportunity_state_history
       (history_id, opportunity_id, from_state, to_state, actor_type, actor_id, reason, correlation_id, occurred_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, clock_timestamp())`,
    [randomUUID(), opportunityId, from, to, actor.type, actor.id, reason, actor.correlationId ?? null],
    db,
  );
}

/**
 * Moves a locked opportunity row to `to`, with optional extra column assignments, and
 * writes the history row. The database trigger refuses any transition that
 * state-machines.md §4 does not list, so a mistake here cannot corrupt the lifecycle.
 */
export async function transition(
  db: PoolClient,
  row: OpportunityRow,
  to: OpportunityState,
  actor: TransitionActor,
  reason: string | null,
  extra: Record<string, unknown> = {},
): Promise<OpportunityRow> {
  const columns = Object.keys(extra);
  const assignments = columns.map((column, i) => `, ${column} = $${i + 4}`).join("");
  const rows = await query<OpportunityRow>(
    `UPDATE opportunity
        SET state = $2, row_version = row_version + 1, updated_at = clock_timestamp()${assignments}
      WHERE opportunity_id = $1 AND state = $3
      RETURNING ${SELECT_COLUMNS}`,
    [row.opportunity_id, to, row.state, ...columns.map((column) => extra[column])],
    db,
  );
  if (!rows[0]) throw conflict("STATE_CHANGED", "The opportunity changed; reload and retry");
  await recordHistory(db, row.opportunity_id, row.state, to, actor, reason);
  return rows[0];
}

/** Emits `opportunity.published` and schedules activation at the scheduled start. */
export async function announcePublished(db: PoolClient, row: OpportunityRow, actor: TransitionActor): Promise<void> {
  await enqueueEvent(db, {
    eventType: "opportunity.published",
    aggregateId: row.opportunity_id,
    actorId: actor.type === "system" ? "system" : actor.id,
    correlationId: actor.correlationId ?? null,
    payload: parameterPayload(row),
  });
  await scheduleJob(db, { jobType: ACTIVATE_JOB, aggregateId: row.opportunity_id, runAt: row.start_time! });
}
