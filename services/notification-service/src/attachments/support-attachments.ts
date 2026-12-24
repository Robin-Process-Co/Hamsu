/**
 * Support side of secure attachments (D-173 point 6): ownership, quarantine state and
 * download authorization. Storage and scanning are ports for the shared adapters; none is
 * implemented here. No upload route exists, and types and limits are not approved.
 */
import { createHash, randomUUID } from "crypto";
import { query } from "../infra/db";
import { notFound, unavailable } from "../infra/errors";

export type AttachmentPorts = {
  put(objectKey: string, bytes: Buffer): Promise<void>;
  /** `error` covers an unreachable scanner: the object stays quarantined. */
  scan(bytes: Buffer): Promise<"clean" | "infected" | "error">;
  signedUrl(objectKey: string, ttlSeconds: number): Promise<string>;
};

export const DOWNLOAD_TTL_SECONDS = 300;

let ports: AttachmentPorts | null = null;
export const setAttachmentPorts = (value: AttachmentPorts | null) => {
  ports = value;
};

function bound(): AttachmentPorts {
  if (!ports) throw unavailable("ATTACHMENTS_NOT_CONFIGURED", "Attachments are not available");
  return ports;
}

export async function storeAttachment(accountId: string, ticketId: string, bytes: Buffer): Promise<{ id: string; status: string }> {
  const io = bound();
  const owned = await query("SELECT 1 FROM customer_ticket WHERE ticket_id = $1 AND creator_account_id = $2", [ticketId, accountId]);
  if (!owned.length) throw notFound();
  const id = randomUUID();
  const key = `support/quarantine/${id}`;
  await io.put(key, bytes);
  await query(
    `INSERT INTO support_attachment (attachment_id, ticket_id, uploader_account_id, object_key, content_sha256, size_bytes, status)
     VALUES ($1, $2, $3, $4, $5, $6, 'quarantined')`,
    [id, ticketId, accountId, key, createHash("sha256").update(bytes).digest("hex"), bytes.length],
  );
  const verdict = await io.scan(bytes).catch(() => "error" as const);
  const status = verdict === "clean" ? "clean" : verdict === "infected" ? "rejected" : "quarantined";
  if (status !== "quarantined") {
    await query("UPDATE support_attachment SET status = $2, scanned_at = clock_timestamp() WHERE attachment_id = $1", [id, status]);
  }
  return { id, status };
}

/** Authorization is checked on every request; only a clean object ever gets a link. */
export async function downloadLink(
  viewer: { kind: "customer" | "operator"; id: string }, attachmentId: string,
): Promise<string> {
  const column = viewer.kind === "customer" ? "t.creator_account_id" : "t.assignee_operator_id";
  const row = (await query<{ object_key: string }>(
    `SELECT a.object_key FROM support_attachment a JOIN customer_ticket t ON t.ticket_id = a.ticket_id
      WHERE a.attachment_id = $1 AND ${column} = $2 AND a.status = 'clean'`,
    [attachmentId, viewer.id],
  ))[0];
  if (!row) throw notFound();
  return bound().signedUrl(row.object_key, DOWNLOAD_TTL_SECONDS);
}
