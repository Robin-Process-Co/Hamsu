/**
 * A Main account's own notifications. Every query is scoped to the account of the verified
 * session; a shared organization or trading party gives no access to another account's items.
 */
import { query } from "../infra/db";
import { badRequest, notFound } from "../infra/errors";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type InboxItem = {
  id: string;
  subject: string | null;
  body: string;
  eventType: string;
  createdAt: Date;
  readAt: Date | null;
};

/** `cursor` is the id of the last item of the previous page. */
export async function listInbox(
  accountId: string,
  options: { unreadOnly?: boolean; limit?: string; cursor?: string } = {},
): Promise<{ items: InboxItem[]; nextCursor: string | null }> {
  const limit = options.limit === undefined ? 20 : Number(options.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw badRequest("VALIDATION_FAILED", "limit must be 1 to 50");
  if (options.cursor !== undefined && !UUID_RE.test(options.cursor)) throw badRequest("VALIDATION_FAILED", "cursor is not valid");
  const rows = await query<InboxItem>(
    `SELECT i.inbox_item_id AS id, n.subject, n.body, n.event_type AS "eventType", i.created_at AS "createdAt", i.read_at AS "readAt"
       FROM in_app_inbox_item i JOIN notification_record n ON n.notification_id = i.notification_id
      WHERE i.recipient_account_id = $1 AND (NOT $2::boolean OR i.read_at IS NULL)
        AND ($3::uuid IS NULL OR (i.created_at, i.inbox_item_id) <
             (SELECT created_at, inbox_item_id FROM in_app_inbox_item WHERE inbox_item_id = $3 AND recipient_account_id = $1))
      ORDER BY i.created_at DESC, i.inbox_item_id DESC LIMIT $4`,
    [accountId, options.unreadOnly ?? false, options.cursor ?? null, limit + 1],
  );
  const items = rows.slice(0, limit);
  return { items, nextCursor: rows.length > limit ? items[items.length - 1].id : null };
}

export async function unreadCount(accountId: string): Promise<number> {
  return (await query<{ n: number }>(
    "SELECT COUNT(*)::int AS n FROM in_app_inbox_item WHERE recipient_account_id = $1 AND read_at IS NULL",
    [accountId],
  ))[0].n;
}

/** Repeating it keeps the first read time. Another account's item is answered as absent. */
export async function markRead(accountId: string, itemId: string): Promise<void> {
  const found = UUID_RE.test(itemId) && (await query(
    `UPDATE in_app_inbox_item SET read_at = COALESCE(read_at, clock_timestamp())
      WHERE inbox_item_id = $1 AND recipient_account_id = $2 RETURNING inbox_item_id`,
    [itemId, accountId],
  )).length > 0;
  if (!found) throw notFound();
}

export async function markAllRead(accountId: string): Promise<void> {
  await query(
    "UPDATE in_app_inbox_item SET read_at = clock_timestamp() WHERE recipient_account_id = $1 AND read_at IS NULL",
    [accountId],
  );
}
