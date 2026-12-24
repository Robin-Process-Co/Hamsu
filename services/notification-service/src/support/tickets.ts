/**
 * Customer support tickets and their conversation.
 *
 * Customers reach only tickets their own account created; organization membership or a
 * shared trading party gives no access. Operators write only on tickets assigned to them,
 * whatever keys they hold. Internal notes never appear in a customer answer. Nothing here
 * changes an identity decision, an account, a payment or a marketplace record.
 *
 * `operatorId` must come from a verified operator token (D-161); no Admin route exists yet.
 */
import { randomUUID } from "crypto";
import type { PoolClient } from "pg";
import { query, withTransaction } from "../infra/db";
import { badRequest, conflict, notFound } from "../infra/errors";
import { audit } from "../admin/audit";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Status = "new" | "in_progress" | "waiting_for_customer" | "resolved" | "closed";

/** Candidate transitions. */
const NEXT: Record<Status, Status[]> = {
  new: ["in_progress", "waiting_for_customer", "resolved"],
  in_progress: ["waiting_for_customer", "resolved"],
  waiting_for_customer: ["in_progress", "resolved"],
  resolved: ["in_progress", "closed"],
  closed: [],
};

function text(value: unknown, max: number, field: string): string {
  const out = typeof value === "string" ? value.trim() : "";
  if (!out || out.length > max) throw badRequest("VALIDATION_FAILED", `${field} must be 1 to ${max} characters`);
  return out;
}

function uuid(value: unknown, field: string): string {
  if (typeof value !== "string" || !UUID_RE.test(value)) throw badRequest("VALIDATION_FAILED", `${field} must be a UUID`);
  return value.toLowerCase();
}

type Ticket = { ticket_id: string; status: Status; assignee_operator_id: string | null; row_version: number };

async function lock(db: PoolClient, ticketId: string, where: string, owner: string): Promise<Ticket> {
  const row = UUID_RE.test(ticketId) && (await query<Ticket>(
    `SELECT ticket_id, status, assignee_operator_id, row_version FROM customer_ticket
      WHERE ticket_id = $1 AND ${where} = $2 FOR UPDATE`,
    [ticketId, owner], db,
  ))[0];
  if (!row) throw notFound();
  return row;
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

const touch = (db: PoolClient, ticketId: string, status: Status) => db.query(
  "UPDATE customer_ticket SET status = $2, row_version = row_version + 1, updated_at = clock_timestamp() WHERE ticket_id = $1",
  [ticketId, status],
);

export async function createTicket(
  accountId: string,
  input: { subject?: unknown; body?: unknown; clientKey?: unknown },
): Promise<string> {
  const subject = text(input.subject, 200, "subject");
  const body = text(input.body, 4000, "body");
  const clientKey = uuid(input.clientKey, "clientKey");
  return withTransaction(async (db) => {
    const created = await query<{ ticket_id: string }>(
      `INSERT INTO customer_ticket (ticket_id, creator_account_id, subject, status, client_key)
       VALUES ($1, $2, $3, 'new', $4) ON CONFLICT (creator_account_id, client_key) DO NOTHING RETURNING ticket_id`,
      [randomUUID(), accountId, subject, clientKey], db,
    );
    if (!created.length) {
      return (await query<{ ticket_id: string }>(
        "SELECT ticket_id FROM customer_ticket WHERE creator_account_id = $1 AND client_key = $2",
        [accountId, clientKey], db,
      ))[0].ticket_id;
    }
    await addMessage(db, created[0].ticket_id, "customer", accountId, body, clientKey, false);
    return created[0].ticket_id;
  });
}

/** A reply to a resolved or closed ticket is refused until a reopening rule is approved. */
export async function customerReply(
  accountId: string, ticketId: string, input: { body?: unknown; clientKey?: unknown },
): Promise<string> {
  const body = text(input.body, 4000, "body");
  const clientKey = uuid(input.clientKey, "clientKey");
  return withTransaction(async (db) => {
    const ticket = await lock(db, ticketId, "creator_account_id", accountId);
    if (ticket.status === "resolved" || ticket.status === "closed") {
      throw conflict("TICKET_NOT_OPEN", "This ticket no longer accepts replies");
    }
    const message = await addMessage(db, ticketId, "customer", accountId, body, clientKey, false);
    if (message.added) await touch(db, ticketId, ticket.status === "waiting_for_customer" ? "in_progress" : ticket.status);
    return message.id;
  });
}

export async function listOwnTickets(accountId: string) {
  return query(
    `SELECT ticket_id AS id, 'T-' || number AS reference, subject, status, created_at AS "createdAt", updated_at AS "updatedAt"
       FROM customer_ticket WHERE creator_account_id = $1 ORDER BY number DESC LIMIT 100`,
    [accountId],
  );
}

/** `after` is the last sequence the client has, so a reconnecting client loses nothing. */
export async function ownConversation(accountId: string, ticketId: string, after = "0") {
  if (!/^\d{1,15}$/.test(after)) throw badRequest("VALIDATION_FAILED", "after must be a sequence number");
  const ticket = UUID_RE.test(ticketId) && (await query(
    `SELECT ticket_id AS id, 'T-' || number AS reference, subject, status FROM customer_ticket
      WHERE ticket_id = $1 AND creator_account_id = $2`,
    [ticketId, accountId],
  ))[0];
  if (!ticket) throw notFound();
  // Operator identities stay on the Admin side: only the kind of author is returned.
  const messages = await query(
    `SELECT seq::int AS seq, author_kind AS "from", body, created_at AS "createdAt"
       FROM customer_ticket_message WHERE ticket_id = $1 AND NOT internal AND seq > $2 ORDER BY seq LIMIT 200`,
    [ticketId, after],
  );
  return { ...ticket, messages };
}

export async function assignTicket(operatorId: string, ticketId: string, assigneeId: string, expectedVersion: number): Promise<void> {
  const assignee = uuid(assigneeId, "assigneeId");
  await withTransaction(async (db) => {
    const changed = await query(
      `UPDATE customer_ticket SET assignee_operator_id = $2, row_version = row_version + 1, updated_at = clock_timestamp()
        WHERE ticket_id = $1 AND row_version = $3 AND status <> 'closed' RETURNING ticket_id`,
      [ticketId, assignee, expectedVersion], db,
    );
    if (!changed.length) throw conflict("VERSION_CONFLICT", "The ticket changed, is closed or does not exist");
    await audit(db, operatorId, "ticket.assign", "customer_ticket", ticketId, { assignee });
  });
}

export async function operatorMessage(
  operatorId: string, ticketId: string, input: { body?: unknown; clientKey?: unknown; internal?: boolean },
): Promise<string> {
  const body = text(input.body, 4000, "body");
  const clientKey = uuid(input.clientKey, "clientKey");
  return withTransaction(async (db) => {
    const ticket = await lock(db, ticketId, "assignee_operator_id", operatorId);
    if (ticket.status === "closed") throw conflict("TICKET_NOT_OPEN", "This ticket is closed");
    const internal = input.internal === true;
    const message = await addMessage(db, ticketId, "operator", operatorId, body, clientKey, internal);
    if (message.added && !internal) {
      await touch(db, ticketId, ticket.status === "new" ? "in_progress" : ticket.status);
    }
    return message.id;
  });
}

export async function setTicketStatus(operatorId: string, ticketId: string, status: Status, expectedVersion: number): Promise<void> {
  await withTransaction(async (db) => {
    const ticket = await lock(db, ticketId, "assignee_operator_id", operatorId);
    if (ticket.row_version !== expectedVersion) throw conflict("VERSION_CONFLICT", "The ticket changed");
    if (!NEXT[ticket.status].includes(status)) throw conflict("INVALID_TRANSITION", "This status change is not possible");
    await touch(db, ticketId, status);
    await audit(db, operatorId, "ticket.status", "customer_ticket", ticketId, { from: ticket.status, to: status });
  });
}

/** An operator reads only tickets assigned to them; no queue exists to widen that. */
export async function listAssignedTickets(operatorId: string) {
  return query(
    `SELECT ticket_id AS id, 'T-' || number AS reference, subject, status, row_version AS version,
            updated_at AS "updatedAt"
       FROM customer_ticket WHERE assignee_operator_id = $1 ORDER BY updated_at DESC LIMIT 100`,
    [operatorId],
  );
}

/** What an assigner needs: no subject and no message, because assigning grants no reading. */
export async function listUnassignedTickets() {
  return query(
    `SELECT ticket_id AS id, 'T-' || number AS reference, status, row_version AS version, created_at AS "createdAt"
       FROM customer_ticket WHERE assignee_operator_id IS NULL AND status <> 'closed' ORDER BY number LIMIT 100`,
  );
}

export async function operatorConversation(operatorId: string, ticketId: string) {
  const ticket = UUID_RE.test(ticketId) && (await query(
    `SELECT ticket_id AS id, 'T-' || number AS reference, subject, status, row_version AS version
       FROM customer_ticket WHERE ticket_id = $1 AND assignee_operator_id = $2`,
    [ticketId, operatorId],
  ))[0];
  if (!ticket) throw notFound();
  const messages = await query(
    `SELECT seq::int AS seq, author_kind AS "from", internal, body, created_at AS "createdAt"
       FROM customer_ticket_message WHERE ticket_id = $1 ORDER BY seq LIMIT 200`,
    [ticketId],
  );
  return { ...ticket, messages };
}

/** Counts only: a report never carries ticket content. */
export async function ticketCounts() {
  return query(
    `SELECT status, COUNT(*)::int AS count, COUNT(*) FILTER (WHERE assignee_operator_id IS NULL)::int AS unassigned
       FROM customer_ticket GROUP BY status ORDER BY status`,
  );
}
