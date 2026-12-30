/**
 * Support side of secure attachments (D-173, D-178): ownership, file policy, quarantine,
 * scan state and download authorization. Storage and scanning are ports for the shared
 * clients; while they are unbound, every operation is refused. No upload route exists.
 *
 * As for marketplace documents (D-148), no storage address reaches a browser: this service
 * signs its own five-minute link and returns the bytes itself.
 */
import { createHash, createHmac, randomUUID, timingSafeEqual } from "crypto";
import { readFileSync } from "fs";
import { query, withTransaction } from "../infra/db";
import { conflict, forbidden, notFound, unavailable } from "../infra/errors";
import { customerTicket } from "../support/tickets";
import { checkUpload, MAX_FILES_PER_TICKET, type Upload } from "./file-policy";
import { withUploadSlot } from "./upload-slots";

export type ScanResult = {
  verdict: "clean" | "infected" | "error";
  /** The signature database version, or null while the scanner client cannot tell. */
  signatureVersion: string | null;
};

export type AttachmentPorts = {
  put(objectKey: string, bytes: Buffer): Promise<void>;
  get(objectKey: string): Promise<Buffer>;
  /** Removing an object that is not there succeeds. */
  delete(objectKey: string): Promise<void>;
  scan(bytes: Buffer): Promise<ScanResult>;
};

export const DOWNLOAD_TTL_SECONDS = 300;
export const RESCAN_DAYS = 30;
/** A scan claimed longer ago belongs to a stopped worker or a failed attempt. */
const RESCAN_RETRY_SECONDS = 600;

let ports: AttachmentPorts | null = null;
export const setAttachmentPorts = (value: AttachmentPorts | null) => {
  ports = value;
};
export const attachmentPorts = (): AttachmentPorts | null => ports;

function bound(): AttachmentPorts {
  if (!ports) throw unavailable("ATTACHMENTS_NOT_CONFIGURED", "Attachments are not available");
  return ports;
}

const scanFailed: ScanResult = { verdict: "error", signatureVersion: null };

/** Stores the history row and moves the file: only a clean verdict releases it. */
async function recordScan(attachmentId: string, result: ScanResult): Promise<"clean" | "rejected" | "quarantined" | "unchanged"> {
  return withTransaction(async (db) => {
    await db.query(
      "INSERT INTO support_attachment_scan (scan_id, attachment_id, verdict, signature_version) VALUES ($1, $2, $3, $4)",
      [randomUUID(), attachmentId, result.verdict, result.signatureVersion],
    );
    // An error keeps the old verdict and its age, so an overdue file stays blocked.
    if (result.verdict === "error") return "unchanged";
    const status = result.verdict === "clean" ? "clean" : "rejected";
    await db.query(
      `UPDATE support_attachment SET status = $2, scanned_at = clock_timestamp(), signature_version = $3, rescan_claimed_at = NULL
        WHERE attachment_id = $1 AND status <> 'rejected'`,
      [attachmentId, status, result.signatureVersion],
    );
    return status;
  });
}

export async function storeAttachment(accountId: string, ticketId: string, upload: Upload): Promise<{ id: string; status: string }> {
  const io = bound();
  await customerTicket(undefined, accountId, ticketId);
  return withUploadSlot(accountId, async () => {
    // Inside the slot, so one account cannot queue many files for parsing.
    const file = await checkUpload(upload);
    const id = randomUUID();
    const key = `support/quarantine/${id}`;
    // The ticket row is locked, so concurrent uploads cannot both take the fifth place.
    await withTransaction(async (db) => {
      const ticket = await customerTicket(db, accountId, ticketId, true);
      if (ticket.status === "resolved" || ticket.status === "closed") throw conflict("TICKET_NOT_OPEN", "Reopen the ticket first");
      const held = (await query<{ n: number }>(
        "SELECT COUNT(*)::int AS n FROM support_attachment WHERE ticket_id = $1 AND status <> 'rejected'", [ticketId], db,
      ))[0].n;
      if (held >= MAX_FILES_PER_TICKET) throw conflict("FILE_COUNT_LIMIT", "A ticket holds at most five files");
      await db.query(
        `INSERT INTO support_attachment (attachment_id, ticket_id, uploader_account_id, object_key, content_sha256, size_bytes,
           status, file_name, content_type)
         VALUES ($1, $2, $3, $4, $5, $6, 'quarantined', $7, $8)`,
        [id, ticketId, accountId, key, createHash("sha256").update(upload.bytes).digest("hex"), upload.bytes.length,
          file.fileName, file.contentType],
      );
    });
    try {
      await io.put(key, upload.bytes);
    } catch {
      await query("DELETE FROM support_attachment WHERE attachment_id = $1", [id]);
      throw unavailable("ATTACHMENT_STORAGE_UNAVAILABLE", "The file could not be stored");
    }
    const result = await recordScan(id, await io.scan(upload.bytes).catch(() => scanFailed));
    return { id, status: result === "unchanged" ? "quarantined" : result };
  });
}

/**
 * Scans what is due: clean files older than 30 days or scanned with other signatures, and
 * quarantined files whose scan never finished. Several instances may run.
 */
export async function rescanDue(currentSignatureVersion: string | null = null, limit = 10): Promise<number> {
  const io = bound();
  // The newest version any scan reported is current: downloads require it, so files scanned
  // before it are due at once, not after 30 days.
  const current = currentSignatureVersion ?? (await query<{ signature_version: string }>(
    "SELECT signature_version FROM support_attachment_scan WHERE signature_version IS NOT NULL ORDER BY scanned_at DESC LIMIT 1",
  ))[0]?.signature_version ?? null;
  const due = await query<{ attachment_id: string; object_key: string }>(
    `UPDATE support_attachment SET rescan_claimed_at = clock_timestamp()
      WHERE attachment_id IN (
        SELECT attachment_id FROM support_attachment
         WHERE status <> 'rejected'
           AND (rescan_claimed_at IS NULL OR rescan_claimed_at <= clock_timestamp() - make_interval(secs => $1))
           AND (status = 'quarantined'
                OR scanned_at <= clock_timestamp() - make_interval(days => $2)
                OR ($3::text IS NOT NULL AND signature_version IS DISTINCT FROM $3))
         ORDER BY scanned_at NULLS FIRST LIMIT $4 FOR UPDATE SKIP LOCKED)
      RETURNING attachment_id, object_key`,
    [RESCAN_RETRY_SECONDS, RESCAN_DAYS, current, limit],
  );
  for (const file of due) {
    const result = await io.get(file.object_key).then((bytes) => io.scan(bytes)).catch(() => scanFailed);
    await recordScan(file.attachment_id, result);
  }
  return due.length;
}

export type Viewer = { kind: "customer" | "operator"; id: string };

/**
 * Checked on every request: access to the ticket now, a clean verdict, and a verdict that is
 * neither older than 30 days nor from signatures older than the newest ones seen.
 */
async function releasable(viewer: Viewer, attachmentId: string) {
  const row = /^[0-9a-f-]{36}$/i.test(attachmentId) ? (await query<{
    ticket_id: string; object_key: string; file_name: string; content_type: string;
    assignee_operator_id: string | null; current: boolean;
  }>(
    `SELECT a.ticket_id, a.object_key, a.file_name, a.content_type, t.assignee_operator_id,
            a.scanned_at > clock_timestamp() - make_interval(days => $2)
            AND a.signature_version IS NOT DISTINCT FROM COALESCE(
              (SELECT s.signature_version FROM support_attachment_scan s
                WHERE s.signature_version IS NOT NULL ORDER BY s.scanned_at DESC LIMIT 1), a.signature_version) AS current
       FROM support_attachment a JOIN customer_ticket t ON t.ticket_id = a.ticket_id
      WHERE a.attachment_id = $1 AND a.status = 'clean'`,
    [attachmentId, RESCAN_DAYS],
  ))[0] : undefined;
  if (!row) throw notFound();
  if (viewer.kind === "customer") await customerTicket(undefined, viewer.id, row.ticket_id);
  else if (row.assignee_operator_id !== viewer.id) throw notFound();
  if (!row.current) throw conflict("RESCAN_PENDING", "The file is waiting for its security scan");
  return row;
}

/** Delivered as a file, so the key never appears in the container configuration. */
function signingKey(): string {
  try {
    return readFileSync(process.env.SUPPORT_DOWNLOAD_SIGNING_KEY_FILE ?? "", "utf8").trim();
  } catch {
    return "";
  }
}

function signature(viewer: Viewer, attachmentId: string, expires: number): Buffer {
  const key = signingKey();
  if (key.length < 32) throw unavailable("ATTACHMENTS_NOT_CONFIGURED", "Downloads are not available");
  return createHmac("sha256", key).update(`${attachmentId}|${viewer.kind}|${viewer.id}|${expires}`).digest();
}

export async function issueDownload(viewer: Viewer, attachmentId: string): Promise<{ expires: number; signature: string }> {
  await releasable(viewer, attachmentId);
  const expires = Math.floor(Date.now() / 1000) + DOWNLOAD_TTL_SECONDS;
  return { expires, signature: signature(viewer, attachmentId, expires).toString("base64url") };
}

export async function readDownload(
  viewer: Viewer, attachmentId: string, expires: number, given: string,
): Promise<{ fileName: string; contentType: string; bytes: Buffer }> {
  const expected = signature(viewer, attachmentId, expires);
  const actual = Buffer.from(String(given), "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw forbidden("DOWNLOAD_LINK_INVALID", "This download link is not valid");
  }
  if (!(expires * 1000 >= Date.now())) throw forbidden("DOWNLOAD_LINK_EXPIRED", "This download link has expired");
  const row = await releasable(viewer, attachmentId);
  return { fileName: row.file_name, contentType: row.content_type, bytes: await bound().get(row.object_key) };
}
