import { createHash, randomBytes, randomUUID } from "crypto";
import { readFileSync } from "fs";
import { ServiceUnavailableException, UnprocessableEntityException } from "@nestjs/common";
import { attachmentType, clamdScanner, s3Storage, type AntivirusScanner, type AttachmentType, type ObjectStorage } from "@hamsu/shared";
import type { PoolClient } from "pg";
import { query, withTransaction } from "../db";

/**
 * Private files of a verification case (D-086, D-209 item 3). A file is put on record, goes to the private store
 * under a random key and stays in quarantine until a scan finds it clean. Nothing here gives a file out: no route reads one.
 * File names are not kept, and neither a key nor a content reaches a log.
 */

/** Technical determination of 2026-12-29 (D-182), equal to the marketplace limits; the owner can change it. */
export const IDENTITY_DOCUMENT_LIMITS = {
  types: ["application/pdf", "image/jpeg", "image/png"] as readonly AttachmentType[],
  maxBytes: 10_485_760,
};
/** Transport ceiling of the upload route, the same as at the edge and at the gateway. It only bounds memory. */
export const IDENTITY_DOCUMENT_TRANSPORT_BYTES = 12 * 1024 * 1024;

export type IdentityFile = { bytes: Buffer; declaredType: string };
type Pipeline = { storage: ObjectStorage; scanner: AntivirusScanner };

let override: Pipeline | null | undefined;

/** Test seam; `undefined` returns to the environment configuration. */
export function setIdentityDocumentPipeline(next: Pipeline | null | undefined): void {
  override = next;
}

function secretKey(): string {
  try {
    return readFileSync(process.env.DOCUMENT_S3_SECRET_KEY_FILE?.trim() ?? "", "utf8").trim();
  } catch {
    return "";
  }
}

/**
 * The store and the scanner together, or `null` when either is not configured. Read at each use, because the
 * secret file may be delivered after the start.
 */
export function identityDocumentPipeline(): Pipeline | null {
  if (override !== undefined) return override;
  const env = (name: string) => process.env[name]?.trim() ?? "";
  const host = env("CLAMAV_HOST");
  const port = Number(env("CLAMAV_PORT") || 3310);
  const settings = {
    endpoint: env("DOCUMENT_S3_ENDPOINT"), bucket: env("DOCUMENT_S3_BUCKET"), accessKey: env("DOCUMENT_S3_ACCESS_KEY"),
    secretKey: secretKey(), region: env("DOCUMENT_S3_REGION") || "us-east-1",
  };
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535 || !Object.values(settings).every(Boolean)) return null;
  return { storage: s3Storage(settings), scanner: clamdScanner(host, port) };
}

const unavailable = () =>
  new ServiceUnavailableException({ code: "DOCUMENT_STORAGE_UNAVAILABLE", message: "Files are not accepted at the moment. Nothing was changed." });
const refused = (code: string, message: string) => new UnprocessableEntityException({ code, message, field: "image" });

/** Refuses while files are not accepted. */
export function requireIdentityDocumentPipeline(): Pipeline {
  const pipeline = identityDocumentPipeline();
  if (!pipeline) throw unavailable();
  return pipeline;
}

/** Refuses a file that could never leave quarantine, and one whose content is not what its sender says. */
export function acceptedFile(file: IdentityFile): { pipeline: Pipeline; contentType: AttachmentType } {
  const pipeline = requireIdentityDocumentPipeline();
  if (file.bytes.length > IDENTITY_DOCUMENT_LIMITS.maxBytes) throw refused("DOCUMENT_TOO_LARGE", "The file is larger than the permitted size");
  const contentType = attachmentType(file.bytes);
  if (!contentType || !IDENTITY_DOCUMENT_LIMITS.types.includes(contentType) || contentType !== file.declaredType.split(";")[0].trim().toLowerCase()) {
    throw refused("DOCUMENT_TYPE_NOT_ALLOWED", "Only PDF, JPG and PNG files whose content matches their type are accepted");
  }
  return { pipeline, contentType };
}

export type ReceivingFile = { documentId: string; key: string };

/** The record of a file that is about to go to the store, so that the store never holds one nobody knows of. */
export async function beginFile(
  client: PoolClient,
  file: IdentityFile,
  contentType: AttachmentType,
  target: { caseId: string; documentCode: string; passportId: string | null },
): Promise<ReceivingFile> {
  const receiving = { documentId: randomUUID(), key: `identity/${randomBytes(24).toString("hex")}` };
  await client.query(
    `INSERT INTO verification_document (
       verification_document_id, verification_case_id, passport_document_id, document_code, object_key, content_type, size_bytes, sha256, uploaded_at, scan_status
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW(),'receiving')`,
    [receiving.documentId, target.caseId, target.passportId, target.documentCode, receiving.key, contentType, file.bytes.length, sha256(file.bytes)],
  );
  return receiving;
}

/** Outside every transaction: a store that hangs must hold neither a lock nor a connection of the database. */
export async function storeFile(file: IdentityFile, { pipeline, contentType }: ReturnType<typeof acceptedFile>, { key }: ReceivingFile): Promise<void> {
  await pipeline.storage.put(key, file.bytes, contentType).catch(() => {
    throw unavailable();
  });
}

/** From now on the file is in quarantine and waits for its scan. False when it was given up meanwhile. */
export async function fileStored(client: PoolClient, { documentId }: ReceivingFile): Promise<boolean> {
  const { rowCount } = await client.query(
    `UPDATE verification_document SET scan_status = 'pending', scan_after = NOW()
      WHERE verification_document_id = $1 AND scan_status = 'receiving' AND superseded_at IS NULL`,
    [documentId],
  );
  return rowCount === 1;
}

export async function fileLost({ documentId }: ReceivingFile): Promise<void> {
  await query(`UPDATE verification_document SET scan_status = 'lost' WHERE verification_document_id = $1 AND scan_status = 'receiving'`, [documentId]);
}

/**
 * Gives up files whose request ended without a word, for example because the service stopped. The store answers
 * or is given up after 30 seconds, so after five minutes no request can still be waiting for it.
 */
export async function giveUpStaleFiles(client: PoolClient, passportId: string): Promise<void> {
  await client.query(
    `UPDATE verification_document SET scan_status = 'lost'
      WHERE passport_document_id = $1 AND scan_status = 'receiving' AND uploaded_at < NOW() - INTERVAL '5 minutes'`,
    [passportId],
  );
}

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/**
 * Scans the file that waits longest; `none` when nothing is due. The row stays locked meanwhile, so two copies
 * of the service never scan one file twice. A failure keeps the file in quarantine and is tried again later.
 */
export async function scanNextDocument(): Promise<"none" | "clean" | "infected" | "failed"> {
  const pipeline = identityDocumentPipeline();
  if (!pipeline) return "none";
  return withTransaction(async (client) => {
    const { rows } = await client.query<{ verification_document_id: string; object_key: string; sha256: string }>(
      `SELECT verification_document_id, object_key, sha256 FROM verification_document
        WHERE scan_status IN ('pending', 'failed') AND scan_after <= NOW() AND sha256 IS NOT NULL
        ORDER BY scan_after LIMIT 1 FOR UPDATE SKIP LOCKED`,
    );
    const document = rows[0];
    if (!document) return "none";
    let result: "clean" | "infected" | "failed" = "failed";
    try {
      const bytes = await pipeline.storage.get(document.object_key);
      // A verdict counts only for the bytes that were uploaded.
      if (sha256(bytes) === document.sha256) result = (await pipeline.scanner.scan(bytes)).clean ? "clean" : "infected";
    } catch {
      // Neither the store nor the scanner may decide by its absence.
    }
    await client.query(
      `UPDATE verification_document
          SET scan_status = $2, scan_attempts = scan_attempts + 1,
              scanned_at = CASE WHEN $2 = 'failed' THEN NULL ELSE NOW() END,
              scan_after = NOW() + LEAST(60, POWER(2, LEAST(scan_attempts, 6))) * INTERVAL '1 minute'
        WHERE verification_document_id = $1`,
      [document.verification_document_id, result],
    );
    return result;
  });
}
