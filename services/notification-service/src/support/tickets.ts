/**
 * Customer support: an asynchronous conversation between a customer and the platform team.
 *
 * A personal ticket is reachable by the account that created it. An organization ticket is
 * reachable by its creator or an explicitly added account, and only while identity-service
 * confirms that the account still represents the organization; membership, a shared trading
 * party or a registration number grant nothing. Operators write only on tickets assigned to
 * them. Internal notes never appear in a customer answer. Nothing here changes an identity
 * decision, an account, a payment or a marketplace record.
 *
 * `operatorId` must come from a verified operator token (D-161); no Admin route is open yet.
 */
import { masked } from "../reports/figures";
import { randomUUID } from "crypto";
import type { PoolClient } from "pg";
import { query, withTransaction, type Db } from "../infra/db";
import { badRequest, conflict, forbidden, notFound } from "../infra/errors";
import { audit } from "../admin/audit";
import { slaState, PRIORITIES, type Priority } from "./calendar";
import { ticketEscalations } from "./escalation";
import { applyTargets, policyVersion } from "./policy";
import { represents } from "./representation";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A resolved ticket can be reopened this long after its resolution (D-178). */
export const REOPEN_DAYS = 7;

export type Status = "new" | "in_progress" | "waiting_for_customer" | "resolved" | "closed";

/** Candidate transitions. A closed ticket changes only by reopening. */
const NEXT: Record<Status, Status[]> = {
  new: ["in_progress", "waiting_for_customer", "resolved"],
  in_progress: ["waiting_for_customer", "resolved"],
  waiting_for_customer: ["in_progress", "resolved"],
  resolved: ["in_progress", "closed"],
  closed: [],
};

/** Inclusive: the boundary instant itself still reopens. Both times are server times. */
export const withinReopenWindow = (resolvedAt: Date, now: Date): boolean =>
  now.getTime() <= resolvedAt.getTime() + REOPEN_DAYS * 24 * 3600 * 1000;

function text(value: unknown, max: number, field: string): string {
  const out = typeof value === "string" ? value.trim() : "";
  if (!out || out.length > max) throw badRequest("VALIDATION_FAILED", `${field} must be 1 to ${max} characters`);
  return out;
}

function uuid(value: unknown, field: string): string {
  if (typeof value !== "string" || !UUID_RE.test(value)) throw badRequest("VALIDATION_FAILED", `${field} must be a UUID`);
  return value.toLowerCase();
}

export type Ticket = {
  ticket_id: string; number: string; subject: string; status: Status; creator_account_id: string;
  organization_ref: string | null; assignee_operator_id: string | null; row_version: number;
  resolved_at: Date | null; now: Date;
};

const COLUMNS = `ticket_id, number, subject, status, creator_account_id, organization_ref, assignee_operator_id,
  row_version, resolved_at, clock_timestamp() AS now`;

/** The ticket if this account may reach it now; otherwise it does not exist for them. */
export async function customerTicket(db: Db | undefined, accountId: string, ticketId: string, lock = false): Promise<Ticket> {
  const row = UUID_RE.test(ticketId) && (await query<Ticket & { granted: boolean }>(
    `SELECT ${COLUMNS},
            EXISTS (SELECT 1 FROM support_ticket_access a WHERE a.ticket_id = t.ticket_id
                     AND a.account_id = $2 AND a.revoked_at IS NULL) AS granted
       FROM customer_ticket t WHERE ticket_id = $1 ${lock ? "FOR UPDATE" : ""}`,
    [ticketId, accountId], db,
  ))[0];
  if (!row) throw notFound();
  const mine = row.creator_account_id === accountId;
  const allowed = row.organization_ref === null
    ? mine
    : (mine || row.granted) && await represents(accountId, row.organization_ref);
  if (!allowed) throw notFound();
  return row;
}

async function assigned(db: Db | undefined, operatorId: string, ticketId: string, lock = false): Promise<Ticket> {
  const row = UUID_RE.test(ticketId) && (await query<Ticket>(
    `SELECT ${COLUMNS} FROM customer_ticket WHERE ticket_id = $1 AND assignee_operator_id = $2 ${lock ? "FOR UPDATE" : ""}`,
    [ticketId, operatorId], db,
  ))[0];
  if (!row) throw notFound();
  return row;
}

async function history(
  db: PoolClient, ticketId: string, action: "assign" | "status" | "reopen" | "access_grant" | "access_revoke" | "classify",
  actorKind: "customer" | "operator", actorId: string,
  change: { from?: Status; to?: Status; subjectId?: string; reason?: string } = {},
): Promise<void> {
  await db.query(
    `INSERT INTO customer_ticket_history (history_id, ticket_id, action, actor_kind, actor_id, from_status, to_status, subject_id, reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [randomUUID(), ticketId, action, actorKind, actorId, change.from ?? null, change.to ?? null,
      change.subjectId ?? null, change.reason ?? null],
  );
}

/** A repeated client key returns the message already stored. */
async function addMessage(
  db: PoolClient, ticketId: string, kind: "customer" | "operator", authorId: string,
  body: string, clientKey: string, internal: boolean,
): Promise<{ id: string; added: boolean }> {
  const inserted = await query<{ message_id: string }>(
    `INSERT INTO customer_ticket_message (message_id, ticket_id, author_kind, author_id, internal, body, client_key)
     VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (ticket_id, author_id, client_key) DO NOTHING RETURNING message_id`,
    [randomUUID(), ticketId, kind, authorId, internal, body, clientKey], db,
  );
  if (inserted.length) return { id: inserted[0].message_id, added: true };
  const existing = await query<{ message_id: string }>(
    "SELECT message_id FROM customer_ticket_message WHERE ticket_id = $1 AND author_id = $2 AND client_key = $3",
    [ticketId, authorId, clientKey], db,
  );
  return { id: existing[0].message_id, added: false };
}

/** Keeps the resolution and closure times in step with the status. */
const touch = (db: PoolClient, ticketId: string, status: Status) => db.query(
  `UPDATE customer_ticket SET status = $2, row_version = row_version + 1, updated_at = clock_timestamp(),
          resolved_at = CASE WHEN $2 = 'resolved' THEN COALESCE(resolved_at, clock_timestamp())
                             WHEN $2 = 'closed' THEN resolved_at END,
          closed_at = CASE WHEN $2 = 'closed' THEN clock_timestamp() END
    WHERE ticket_id = $1`,
  [ticketId, status],
);

export async function createTicket(
  accountId: string,
  input: { subject?: unknown; body?: unknown; clientKey?: unknown; organizationRef?: unknown },
): Promise<string> {
  const subject = text(input.subject, 200, "subject");
  const body = text(input.body, 4000, "body");
  const clientKey = uuid(input.clientKey, "clientKey");
  const organization = input.organizationRef === undefined || input.organizationRef === null
    ? null : uuid(input.organizationRef, "organizationRef");
  // A caller-supplied organization is only a request; the identity owner decides.
  if (organization && !await represents(accountId, organization)) {
    throw forbidden("ORGANIZATION_NOT_REPRESENTED", "You cannot open a ticket for this organization");
  }
  return withTransaction(async (db) => {
    const created = await query<{ ticket_id: string; created_at: Date }>(
      `INSERT INTO customer_ticket (ticket_id, creator_account_id, organization_ref, subject, status, client_key)
       VALUES ($1, $2, $3, $4, 'new', $5) ON CONFLICT (creator_account_id, client_key) DO NOTHING RETURNING ticket_id, created_at`,
      [randomUUID(), accountId, organization, subject, clientKey], db,
    );
    if (!created.length) {
      return (await query<{ ticket_id: string }>(
        "SELECT ticket_id FROM customer_ticket WHERE creator_account_id = $1 AND client_key = $2",
        [accountId, clientKey], db,
      ))[0].ticket_id;
    }
    await addMessage(db, created[0].ticket_id, "customer", accountId, body, clientKey, false);
    // Without a published policy a ticket has no target, and nothing is promised.
    const policy = await policyVersion(db, null);
    if (policy) await applyTargets(db, created[0].ticket_id, created[0].created_at, "normal", policy);
    return created[0].ticket_id;
  });
}

export async function customerReply(
  accountId: string, ticketId: string, input: { body?: unknown; clientKey?: unknown },
): Promise<string> {
  const body = text(input.body, 4000, "body");
  const clientKey = uuid(input.clientKey, "clientKey");
  return withTransaction(async (db) => {
    const ticket = await customerTicket(db, accountId, ticketId, true);
    if (ticket.status === "resolved" || ticket.status === "closed") {
      throw conflict("TICKET_NOT_OPEN", "Reopen the ticket or open a new one");
    }
    const message = await addMessage(db, ticketId, "customer", accountId, body, clientKey, false);
    if (message.added) await touch(db, ticketId, ticket.status === "waiting_for_customer" ? "in_progress" : ticket.status);
    return message.id;
  });
}

/** Refused unless the ticket was resolved within the window; the assignee is kept. */
export async function reopenTicket(accountId: string, ticketId: string, input: { reason?: unknown }): Promise<void> {
  const reason = text(input.reason, 500, "reason");
  await withTransaction(async (db) => {
    const ticket = await customerTicket(db, accountId, ticketId, true);
    if (!ticket.resolved_at || (ticket.status !== "resolved" && ticket.status !== "closed")) {
      throw conflict("TICKET_NOT_RESOLVED", "Only a resolved ticket can be reopened");
    }
    if (!withinReopenWindow(ticket.resolved_at, ticket.now)) {
      throw conflict("REOPEN_WINDOW_EXPIRED", "The reopening time has passed; open a new ticket");
    }
    const status: Status = ticket.assignee_operator_id ? "in_progress" : "new";
    await touch(db, ticketId, status);
    await history(db, ticketId, "reopen", "customer", accountId, { from: ticket.status, to: status, reason });
  });
}

export async function listOwnTickets(accountId: string) {
  const rows = await query<{
    id: string; reference: string; subject: string; status: Status; organizationRef: string | null;
    unread: number; createdAt: Date; updatedAt: Date;
  }>(
    `SELECT t.ticket_id AS id, 'T-' || t.number AS reference, t.subject, t.status, t.organization_ref AS "organizationRef",
            (SELECT COUNT(*)::int FROM customer_ticket_message m
              WHERE m.ticket_id = t.ticket_id AND NOT m.internal AND m.author_kind = 'operator'
                AND m.seq > COALESCE((SELECT r.seq FROM support_ticket_read r
                                       WHERE r.ticket_id = t.ticket_id AND r.reader_id = $1), 0)) AS unread,
            t.created_at AS "createdAt", t.updated_at AS "updatedAt"
       FROM customer_ticket t
      WHERE t.creator_account_id = $1
         OR EXISTS (SELECT 1 FROM support_ticket_access a
                     WHERE a.ticket_id = t.ticket_id AND a.account_id = $1 AND a.revoked_at IS NULL)
      ORDER BY t.number DESC LIMIT 100`,
    [accountId],
  );
  const current = new Map<string, boolean>();
  for (const ref of new Set(rows.map((r) => r.organizationRef))) {
    if (ref) current.set(ref, await represents(accountId, ref));
  }
  return rows.filter((r) => !r.organizationRef || current.get(r.organizationRef));
}

const after = (value: string) => {
  if (!/^\d{1,15}$/.test(value)) throw badRequest("VALIDATION_FAILED", "after must be a sequence number");
  return value;
};

/** `since` is the last sequence the client has, so a reconnecting client loses nothing. */
export async function ownConversation(accountId: string, ticketId: string, since = "0") {
  after(since);
  const ticket = await customerTicket(undefined, accountId, ticketId);
  // Operator identities stay on the Admin side: only the kind of author is returned.
  const messages = await query(
    `SELECT seq::int AS seq, author_kind AS "from", body, created_at AS "createdAt"
       FROM customer_ticket_message WHERE ticket_id = $1 AND NOT internal AND seq > $2 ORDER BY seq LIMIT 200`,
    [ticketId, since],
  );
  return {
    id: ticket.ticket_id, reference: `T-${ticket.number}`, subject: ticket.subject, status: ticket.status,
    canReopen: !!ticket.resolved_at && (ticket.status === "resolved" || ticket.status === "closed")
      && withinReopenWindow(ticket.resolved_at, ticket.now),
    messages,
  };
}

/** Remembers the last message a reader has seen. It only moves forward. */
async function markSeen(ticketId: string, readerId: string, seq: unknown): Promise<void> {
  const value = after(String(seq));
  await query(
    `INSERT INTO support_ticket_read (ticket_id, reader_id, seq)
     SELECT $1, $2, LEAST($3::bigint, COALESCE(MAX(seq), 0)) FROM customer_ticket_message WHERE ticket_id = $1
     ON CONFLICT (ticket_id, reader_id) DO UPDATE SET seq = GREATEST(support_ticket_read.seq, EXCLUDED.seq)`,
    [ticketId, readerId, value],
  );
}

export async function markRead(accountId: string, ticketId: string, seq: unknown): Promise<void> {
  await customerTicket(undefined, accountId, ticketId);
  await markSeen(ticketId, accountId, seq);
}

export async function operatorMarkRead(operatorId: string, ticketId: string, seq: unknown): Promise<void> {
  await assigned(undefined, operatorId, ticketId);
  await markSeen(ticketId, operatorId, seq);
}

type SlaRow = {
  priority: Priority; category: string | null; first_response_due_at: Date | null; first_response_at_risk_at: Date | null;
  first_responded_at: Date | null; resolution_due_at: Date | null; resolution_at_risk_at: Date | null;
  resolved_at: Date | null; now: Date;
};

const SLA_COLUMNS = `t.priority, t.category, t.first_response_due_at, t.first_response_at_risk_at, t.first_responded_at,
  t.resolution_due_at, t.resolution_at_risk_at, t.resolved_at, clock_timestamp() AS now`;

/** Targets are for operators only; no customer answer carries them. */
function withSla<T extends SlaRow>(row: T) {
  const {
    first_response_due_at: firstDue, first_response_at_risk_at: firstRisk, first_responded_at: firstDone,
    resolution_due_at: resolveDue, resolution_at_risk_at: resolveRisk, resolved_at: resolved, now, ...rest
  } = row;
  return {
    ...rest,
    firstResponse: firstDue ? { dueAt: firstDue, state: slaState(firstDue, firstRisk!, firstDone, now) } : null,
    resolution: resolveDue ? { dueAt: resolveDue, state: slaState(resolveDue, resolveRisk!, resolved, now) } : null,
  };
}

/**
 * Sets priority and category. A new priority is counted again from the ticket's creation
 * under the policy version the ticket already has, never under a newer one.
 */
export async function classifyTicket(
  operatorId: string, ticketId: string, input: { priority?: unknown; category?: unknown }, expectedVersion: number,
): Promise<void> {
  const priority = input.priority as Priority;
  if (!PRIORITIES.includes(priority)) throw badRequest("VALIDATION_FAILED", "priority is critical, high, normal or low");
  const category = input.category === null || input.category === undefined || input.category === ""
    ? null : text(input.category, 40, "category");
  await withTransaction(async (db) => {
    const ticket = (await query<{
      row_version: number; status: Status; priority: Priority; category: string | null;
      sla_policy_version: number | null; created_at: Date;
    }>(
      `SELECT row_version, status, priority, category, sla_policy_version, created_at FROM customer_ticket
        WHERE ticket_id = $1 FOR UPDATE`, [uuid(ticketId, "ticketId")], db,
    ))[0];
    if (!ticket || ticket.row_version !== expectedVersion || ticket.status === "closed") {
      throw conflict("VERSION_CONFLICT", "The ticket changed, is closed or does not exist");
    }
    const policy = ticket.sla_policy_version === null ? null : await policyVersion(db, ticket.sla_policy_version);
    if (category !== null && category !== ticket.category) {
      // A ticket from before the first publication is classified with the current categories.
      const source = policy ?? await policyVersion(db, null);
      if (!source?.document.categories.some((c) => c.key === category && c.active)) {
        throw badRequest("VALIDATION_FAILED", "Unknown or disabled category");
      }
    }
    await db.query(
      `UPDATE customer_ticket SET priority = $2, category = $3, row_version = row_version + 1,
              updated_at = clock_timestamp() WHERE ticket_id = $1`, [ticketId, priority, category],
    );
    if (policy && priority !== ticket.priority) await applyTargets(db, ticketId, ticket.created_at, priority, policy);
    await history(db, ticketId, "classify", "operator", operatorId, { reason: `${ticket.priority} -> ${priority}` });
    await audit(db, operatorId, "ticket.classify", "customer_ticket", ticketId, { priority, category });
  });
}

/** Manual only: nothing assigns a ticket by itself. */
export async function assignTicket(operatorId: string, ticketId: string, assigneeId: string, expectedVersion: number): Promise<void> {
  const assignee = uuid(assigneeId, "assigneeId");
  await withTransaction(async (db) => {
    const changed = await query(
      `UPDATE customer_ticket SET assignee_operator_id = $2, row_version = row_version + 1, updated_at = clock_timestamp()
        WHERE ticket_id = $1 AND row_version = $3 AND status <> 'closed' RETURNING ticket_id`,
      [ticketId, assignee, expectedVersion], db,
    );
    if (!changed.length) throw conflict("VERSION_CONFLICT", "The ticket changed, is closed or does not exist");
    await history(db, ticketId, "assign", "operator", operatorId, { subjectId: assignee });
    await audit(db, operatorId, "ticket.assign", "customer_ticket", ticketId, { assignee });
  });
}

/**
 * Adds or removes one account on one organization ticket. No route exposes it: who may
 * grant this access is not decided.
 */
export async function setTicketAccess(operatorId: string, ticketId: string, accountId: string, granted: boolean): Promise<void> {
  const account = uuid(accountId, "accountId");
  await withTransaction(async (db) => {
    const ticket = (await query<{ organization_ref: string | null }>(
      "SELECT organization_ref FROM customer_ticket WHERE ticket_id = $1 FOR UPDATE", [ticketId], db,
    ))[0];
    if (!ticket) throw notFound();
    if (!ticket.organization_ref) throw conflict("NOT_ORGANIZATION_TICKET", "A personal ticket has one reader");
    if (granted && !await represents(account, ticket.organization_ref)) {
      throw forbidden("ORGANIZATION_NOT_REPRESENTED", "The account does not represent this organization");
    }
    await db.query(
      granted
        ? `INSERT INTO support_ticket_access (ticket_id, account_id, granted_by) VALUES ($1, $2, $3)
           ON CONFLICT (ticket_id, account_id) DO UPDATE SET revoked_at = NULL, granted_by = EXCLUDED.granted_by,
             granted_at = clock_timestamp()`
        : `UPDATE support_ticket_access SET revoked_at = clock_timestamp()
            WHERE ticket_id = $1 AND account_id = $2 AND revoked_at IS NULL AND $3::uuid IS NOT NULL`,
      [ticketId, account, operatorId],
    );
    const action = granted ? "access_grant" : "access_revoke";
    await history(db, ticketId, action, "operator", operatorId, { subjectId: account });
    await audit(db, operatorId, `ticket.${action}`, "customer_ticket", ticketId, { account });
  });
}

export async function operatorMessage(
  operatorId: string, ticketId: string, input: { body?: unknown; clientKey?: unknown; internal?: boolean },
): Promise<string> {
  const body = text(input.body, 4000, "body");
  const clientKey = uuid(input.clientKey, "clientKey");
  return withTransaction(async (db) => {
    const ticket = await assigned(db, operatorId, ticketId, true);
    if (ticket.status === "closed") throw conflict("TICKET_NOT_OPEN", "This ticket is closed");
    const internal = input.internal === true;
    const message = await addMessage(db, ticketId, "operator", operatorId, body, clientKey, internal);
    if (message.added && !internal) {
      await db.query(
        "UPDATE customer_ticket SET first_responded_at = COALESCE(first_responded_at, clock_timestamp()) WHERE ticket_id = $1",
        [ticketId],
      );
      await touch(db, ticketId, ticket.status === "new" ? "in_progress" : ticket.status);
    }
    return message.id;
  });
}

export async function setTicketStatus(operatorId: string, ticketId: string, status: Status, expectedVersion: number): Promise<void> {
  await withTransaction(async (db) => {
    const ticket = await assigned(db, operatorId, ticketId, true);
    if (ticket.row_version !== expectedVersion) throw conflict("VERSION_CONFLICT", "The ticket changed");
    if (!NEXT[ticket.status].includes(status)) throw conflict("INVALID_TRANSITION", "This status change is not possible");
    if (ticket.status === "resolved" && status !== "closed" && !withinReopenWindow(ticket.resolved_at!, ticket.now)) {
      throw conflict("REOPEN_WINDOW_EXPIRED", "The reopening time has passed");
    }
    await touch(db, ticketId, status);
    await history(db, ticketId, "status", "operator", operatorId, { from: ticket.status, to: status });
    await audit(db, operatorId, "ticket.status", "customer_ticket", ticketId, { from: ticket.status, to: status });
  });
}

/** An operator reads only tickets assigned to them; no queue exists to widen that. */
export async function listAssignedTickets(operatorId: string) {
  const rows = await query<SlaRow & Record<string, unknown>>(
    `SELECT t.ticket_id AS id, 'T-' || t.number AS reference, t.subject, t.status, t.row_version AS version,
            t.assignee_operator_id AS "assigneeId",
            (SELECT COUNT(*)::int FROM customer_ticket_message m
              WHERE m.ticket_id = t.ticket_id AND m.author_kind = 'customer'
                AND m.seq > COALESCE((SELECT r.seq FROM support_ticket_read r
                                       WHERE r.ticket_id = t.ticket_id AND r.reader_id = $1), 0)) AS unread,
            t.updated_at AS "updatedAt", ${SLA_COLUMNS}
       FROM customer_ticket t WHERE t.assignee_operator_id = $1 ORDER BY t.updated_at DESC LIMIT 100`,
    [operatorId],
  );
  return rows.map(withSla);
}

/** What an assigner needs: no subject and no message, because assigning grants no reading. */
export async function listUnassignedTickets() {
  const rows = await query<SlaRow & Record<string, unknown>>(
    `SELECT t.ticket_id AS id, 'T-' || t.number AS reference, t.status, t.row_version AS version,
            t.created_at AS "createdAt", ${SLA_COLUMNS}
       FROM customer_ticket t WHERE t.assignee_operator_id IS NULL AND t.status <> 'closed' ORDER BY t.number LIMIT 100`,
  );
  return rows.map(withSla);
}

export async function operatorConversation(operatorId: string, ticketId: string) {
  const ticket = await assigned(undefined, operatorId, ticketId);
  const messages = await query(
    `SELECT seq::int AS seq, author_kind AS "from", internal, body, created_at AS "createdAt"
       FROM customer_ticket_message WHERE ticket_id = $1 ORDER BY seq LIMIT 200`,
    [ticketId],
  );
  const events = await query(
    `SELECT action, actor_kind AS "actorKind", actor_id AS "actorId", from_status AS "from", to_status AS "to",
            subject_id AS "subjectId", reason, occurred_at AS "occurredAt"
       FROM customer_ticket_history WHERE ticket_id = $1 ORDER BY occurred_at, history_id LIMIT 200`,
    [ticketId],
  );
  const sla = withSla((await query<SlaRow>(`SELECT ${SLA_COLUMNS} FROM customer_ticket t WHERE t.ticket_id = $1`, [ticketId]))[0]);
  return {
    ...sla,
    id: ticket.ticket_id, reference: `T-${ticket.number}`, subject: ticket.subject, status: ticket.status,
    version: ticket.row_version, messages, history: events, escalations: await ticketEscalations(ticket.ticket_id),
  };
}

/** Counts only: a report never carries ticket content. */
export async function ticketCounts() {
  const rows = await query<{ status: string; count: number; unassigned: number }>(
    `SELECT status, COUNT(*)::int AS count, COUNT(*) FILTER (WHERE assignee_operator_id IS NULL)::int AS unassigned
       FROM customer_ticket GROUP BY status ORDER BY status`,
  );
  // Small groups as in the report figures (D-357): one to four is answered as "<5".
  return rows.map((row) => ({ status: row.status, count: masked(row.count), unassigned: masked(row.unassigned) }));
}
