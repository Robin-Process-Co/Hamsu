/**
 * Documented disruptions of the platform or of SMS (D-325, D-356). One is reported with its closed interval
 * and evidence and then confirmed or rejected. The Super Admin may confirm their own report; anybody else
 * confirms only a report of another operator. A confirmation publishes `confirmation.disruption_validated`
 * with the identifier and the times only; `competition-service` moves deadlines by the verified overlap.
 */
import { randomUUID } from "crypto";
import { query, withTransaction } from "../infra/db";
import { badRequest, conflict, forbidden, notFound } from "../infra/errors";
import { audit } from "../admin/audit";

export const DISRUPTION_VALIDATED = "confirmation.disruption_validated";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A time with its zone: a time without one would be read in the server's. */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

export type Operator = { operatorId: string; superAdmin?: boolean };

function text(value: unknown, field: string): string {
  const out = typeof value === "string" ? value.trim() : "";
  if (!out || out.length > 2000) throw badRequest("VALIDATION_FAILED", `${field} must be 1 to 2000 characters`);
  return out;
}
function instant(value: unknown, field: string): Date {
  const at = typeof value === "string" && INSTANT.test(value) ? new Date(value) : null;
  if (!at || Number.isNaN(at.getTime())) throw badRequest("VALIDATION_FAILED", `${field} must be a time with its zone`);
  return at;
}
function id(value: unknown, field: string): string {
  if (typeof value !== "string" || !UUID.test(value)) throw badRequest("VALIDATION_FAILED", `${field} must be a UUID`);
  return value.toLowerCase();
}

export async function listDisruptions(status?: "reported") {
  return query(
    `SELECT disruption_id AS "disruptionId", scope, started_at AS "startedAt", ended_at AS "endedAt", evidence, reason, status,
            reported_by AS "reportedBy", reported_at AS "reportedAt", decided_by AS "decidedBy", decided_at AS "decidedAt",
            decision_reason AS "decisionReason"
       FROM confirmation_disruption WHERE $1::text IS NULL OR status = $1 ORDER BY reported_at DESC LIMIT 100`,
    [status ?? null],
  );
}

export async function reportDisruption(
  operator: Operator, input: { scope?: unknown; startedAt?: unknown; endedAt?: unknown; evidence?: unknown; reason?: unknown; clientKey?: unknown },
): Promise<{ disruptionId: string }> {
  const { scope } = input;
  if (scope !== "platform" && scope !== "sms") throw badRequest("VALIDATION_FAILED", "scope must be platform or sms");
  const startedAt = instant(input.startedAt, "startedAt");
  const endedAt = instant(input.endedAt, "endedAt");
  // Only a disruption that is over is recorded.
  if (!(endedAt > startedAt) || endedAt.getTime() > Date.now()) {
    throw badRequest("VALIDATION_FAILED", "endedAt must be after startedAt and in the past");
  }
  const evidence = text(input.evidence, "evidence");
  const reason = text(input.reason, "reason");
  const clientKey = id(input.clientKey, "clientKey");
  return withTransaction(async (db) => {
    const disruptionId = randomUUID();
    const added = await query(
      `INSERT INTO confirmation_disruption (disruption_id, scope, started_at, ended_at, evidence, reason, client_key, reported_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (reported_by, client_key) DO NOTHING RETURNING disruption_id`,
      [disruptionId, scope, startedAt, endedAt, evidence, reason, clientKey, operator.operatorId], db,
    );
    if (!added.length) {
      const [known] = await query<{ id: string; same: boolean }>(
        `SELECT disruption_id AS id, (scope, started_at, ended_at, evidence, reason) = ($3, $4::timestamptz, $5::timestamptz, $6, $7) AS same
           FROM confirmation_disruption WHERE reported_by = $1 AND client_key = $2`,
        [operator.operatorId, clientKey, scope, startedAt, endedAt, evidence, reason], db,
      );
      if (!known.same) throw conflict("CLIENT_KEY_REUSED", "clientKey was used for another report");
      return { disruptionId: known.id };
    }
    await audit(db, operator.operatorId, "disruption.report", "confirmation_disruption", disruptionId, { scope });
    return { disruptionId };
  });
}

export async function decideDisruption(
  operator: Operator, disruptionId: unknown, decision: "validated" | "rejected", input: { reason?: unknown },
): Promise<void> {
  const key = id(disruptionId, "disruptionId");
  const reason = text(input.reason, "reason");
  await withTransaction(async (db) => {
    const [row] = await query<{ scope: string; startedAt: Date; endedAt: Date; status: string; reportedBy: string }>(
      `SELECT scope, started_at AS "startedAt", ended_at AS "endedAt", status, reported_by AS "reportedBy"
         FROM confirmation_disruption WHERE disruption_id = $1 FOR UPDATE`, [key], db,
    );
    if (!row) throw notFound("Unknown disruption");
    if (row.status !== "reported") throw conflict("DISRUPTION_ALREADY_DECIDED", "This report was already decided");
    if (decision === "validated" && !operator.superAdmin && row.reportedBy === operator.operatorId) {
      throw forbidden("SECOND_OPERATOR_REQUIRED", "Another operator has to confirm this report");
    }
    const [{ at }] = await query<{ at: Date }>(
      `UPDATE confirmation_disruption SET status = $2, decided_by = $3, decided_at = clock_timestamp(), decision_reason = $4
        WHERE disruption_id = $1 RETURNING decided_at AS at`,
      [key, decision, operator.operatorId, reason], db,
    );
    if (decision === "validated") {
      await db.query(
        `INSERT INTO outbox_message (outbox_id, event_id, aggregate_id, event_type, schema_version, payload)
         VALUES ($1, $2, $3, $4, 1, $5::jsonb)`,
        [randomUUID(), randomUUID(), key, DISRUPTION_VALIDATED, JSON.stringify({
          disruption_id: key, scope: row.scope, started_at: row.startedAt.toISOString(), ended_at: row.endedAt.toISOString(),
          validated_at: at.toISOString(),
        })],
      );
    }
    await audit(db, operator.operatorId, `disruption.${decision}`, "confirmation_disruption", key, { scope: row.scope });
  });
}
