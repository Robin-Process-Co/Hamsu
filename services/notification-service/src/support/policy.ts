/**
 * Versioned support policy: draft, then publication by a second operator. No version is
 * created by code, so no ticket has a target until operators publish one.
 */
import type { PoolClient } from "pg";
import { audit } from "../admin/audit";
import { query, withTransaction, type Db } from "../infra/db";
import { badRequest, conflict } from "../infra/errors";
import { DEFAULT_TARGETS, dueAt, parsePolicy, PolicyError, PRIORITIES, targetsFor, type Priority, type SupportPolicy } from "./calendar";

export type PolicyVersion = { version: number; document: SupportPolicy; authoredBy: string; publishedAt: Date | null };

const COLUMNS = `version, document, authored_by AS "authoredBy", published_at AS "publishedAt"`;
const lock = (db: PoolClient) => db.query("SELECT pg_advisory_xact_lock(hashtext('support.policy'))");

export async function readPolicy() {
  const rows = await query<PolicyVersion & { status: string }>(
    `SELECT ${COLUMNS}, status FROM support_policy_version WHERE status IN ('active', 'draft')`,
  );
  return {
    active: rows.find((r) => r.status === "active") ?? null,
    draft: rows.find((r) => r.status === "draft") ?? null,
    defaults: DEFAULT_TARGETS,
  };
}

/** `expectedVersion` is the draft the writer started from, 0 when there was none. */
export async function savePolicyDraft(operatorId: string, input: unknown, expectedVersion: number): Promise<number> {
  let document: SupportPolicy;
  try {
    document = parsePolicy(input);
    // A calendar that cannot produce every target is refused now, not when a ticket arrives.
    for (const priority of PRIORITIES) targetsFor(new Date(), priority, document);
  } catch (err) {
    if (err instanceof PolicyError) throw badRequest("VALIDATION_FAILED", err.message);
    throw err;
  }
  return withTransaction(async (db) => {
    await lock(db);
    const draft = (await query<{ version: number }>("SELECT version FROM support_policy_version WHERE status = 'draft'", [], db))[0];
    if ((draft?.version ?? 0) !== expectedVersion) throw conflict("VERSION_CONFLICT", "The draft changed");
    await db.query("UPDATE support_policy_version SET status = 'retired' WHERE status = 'draft'");
    const version = (await query<{ next: number }>(
      "SELECT COALESCE(MAX(version), 0) + 1 AS next FROM support_policy_version", [], db,
    ))[0].next;
    await db.query(
      "INSERT INTO support_policy_version (version, document, status, authored_by) VALUES ($1, $2::jsonb, 'draft', $3)",
      [version, JSON.stringify(document), operatorId],
    );
    await audit(db, operatorId, "support_policy.draft", "support_policy", String(version));
    return version;
  });
}

export async function publishPolicy(operatorId: string, version: number): Promise<void> {
  await withTransaction(async (db) => {
    await lock(db);
    const draft = (await query<PolicyVersion>(
      `SELECT ${COLUMNS} FROM support_policy_version WHERE status = 'draft' AND version = $1`, [version], db,
    ))[0];
    if (!draft) throw conflict("VERSION_CONFLICT", "The draft changed");
    if (draft.authoredBy.toLowerCase() === operatorId.toLowerCase()) {
      throw conflict("SELF_PUBLICATION", "Another operator must publish this draft");
    }
    const group = draft.document.escalation.groupId;
    if (group && !(await query("SELECT 1 FROM recipient_group WHERE group_id = $1 AND active", [group], db)).length) {
      throw conflict("ESCALATION_GROUP_UNAVAILABLE", "The escalation group does not exist or is disabled");
    }
    await db.query("UPDATE support_policy_version SET status = 'retired' WHERE status = 'active'");
    await db.query(
      `UPDATE support_policy_version SET status = 'active', published_by = $2, published_at = clock_timestamp()
        WHERE version = $1`, [version, operatorId],
    );
    await audit(db, operatorId, "support_policy.publish", "support_policy", String(version));
  });
}

export async function policyVersion(db: Db, version: number | null): Promise<PolicyVersion | null> {
  const rows = await query<PolicyVersion>(
    version === null
      ? `SELECT ${COLUMNS} FROM support_policy_version WHERE status = 'active'`
      : `SELECT ${COLUMNS} FROM support_policy_version WHERE version = $1`,
    version === null ? [] : [version], db,
  );
  return rows[0] ?? null;
}

/** Writes the targets of one ticket, counted from its creation under one policy version. */
export async function applyTargets(db: PoolClient, ticketId: string, createdAt: Date, priority: Priority, policy: PolicyVersion) {
  const due = targetsFor(createdAt, priority, policy.document);
  const target = policy.document.targets[priority];
  const atRisk = (minutes: number | null) => minutes === null ? null
    : dueAt(createdAt, Math.ceil((minutes * policy.document.escalation.atPercent) / 100), target.clock, policy.document);
  await db.query(
    `UPDATE customer_ticket SET sla_policy_version = $2, first_response_due_at = $3, first_response_at_risk_at = $4,
            resolution_due_at = $5, resolution_at_risk_at = $6 WHERE ticket_id = $1`,
    [ticketId, policy.version, due.firstResponseDueAt, atRisk(target.firstResponseMinutes),
      due.resolutionDueAt, atRisk(target.resolutionMinutes)],
  );
}
