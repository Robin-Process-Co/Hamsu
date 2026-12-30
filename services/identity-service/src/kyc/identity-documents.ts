import { createHash, randomUUID } from "crypto";
import { readFileSync } from "fs";
import { ServiceUnavailableException, UnprocessableEntityException } from "@nestjs/common";
import {
  checkFile, clamdScanner, FileCheckUnavailable, FILE_RULES, FileRefused, s3Storage, scannerReport, scannerSettings,
  type AntivirusScanner, type FileType, type ObjectStorage, type SentFile,
} from "@hamsu/shared";
import type { PoolClient } from "pg";
import { query, withTransaction } from "../db";

/**
 * Private files of a verification case (D-086, D-209 item 3). A file is put on record, goes to the private store
 * under a random key and stays in quarantine until a scan finds it clean. Nothing here gives a file out: no route reads one.
 * File names are not kept, and neither a key nor a content reaches a log.
 */

/** Technical determination of 2026-12-29 (D-182), equal to the marketplace limits; the owner can change it. */
export const IDENTITY_DOCUMENT_LIMITS = FILE_RULES.identity_document;
/** Transport ceiling of the upload route, the same as at the edge and at the gateway. It only bounds memory. */
export const IDENTITY_DOCUMENT_TRANSPORT_BYTES = 12 * 1024 * 1024;

export type IdentityFile = SentFile;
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
  const scanner = scannerSettings();
  const settings = {
    endpoint: env("DOCUMENT_S3_ENDPOINT"), bucket: env("DOCUMENT_S3_BUCKET"), accessKey: env("DOCUMENT_S3_ACCESS_KEY"),
    secretKey: secretKey(), region: env("DOCUMENT_S3_REGION") || "us-east-1",
  };
  if (!scanner || !Object.values(settings).every(Boolean)) return null;
  return { storage: s3Storage(settings), scanner: clamdScanner(scanner.host, scanner.port, undefined, scanner.maxSignatureAgeHours) };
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
export async function acceptedFile(file: IdentityFile): Promise<{ pipeline: Pipeline; contentType: FileType }> {
  const pipeline = requireIdentityDocumentPipeline();
  try {
    // Evidence is stored exactly as it was sent, so only the type of the answer is needed.
    const { contentType } = await checkFile("identity_document", file);
    return { pipeline, contentType };
  } catch (err) {
    if (err instanceof FileRefused) throw refused(err.code, err.message);
    if (err instanceof FileCheckUnavailable) throw unavailable();
    throw err;
  }
}

/** What the applicant is told about a file. `scanning`: it arrived, or is arriving, and has no verdict yet. */
export type FileState = "missing" | "scanning" | "clean" | "infected";
export const fileState = (scanStatus: string | undefined): FileState =>
  !scanStatus ? "missing" : scanStatus === "clean" || scanStatus === "infected" ? scanStatus : "scanning";
/** SQL condition on `verification_document d`: the file counts. One that never arrived is as good as none. */
export const FILE_COUNTS = `d.superseded_at IS NULL AND d.scan_status <> 'lost'
  AND (d.scan_status <> 'receiving' OR d.uploaded_at > NOW() - INTERVAL '5 minutes')`;

/** The newest image of the current passport. */
export async function passportImageState(userAccountId: string): Promise<FileState> {
  const { rows } = await query<{ scan_status: string }>(
    `SELECT d.scan_status FROM verification_document d JOIN passport_document p USING (passport_document_id)
     WHERE p.user_account_id = $1 AND p.is_current AND d.document_code = 'passport_image' AND ${FILE_COUNTS}
     ORDER BY d.uploaded_at DESC LIMIT 1`, [userAccountId]);
  return fileState(rows[0]?.scan_status);
}

export type ReceivingFile = { documentId: string; key: string };

/** The record of a file that is about to go to the store, so that the store never holds one nobody knows of. */
export async function beginFile(
  client: PoolClient,
  file: IdentityFile,
  contentType: FileType,
  target: { caseId: string; documentCode: string; passportId: string | null },
): Promise<ReceivingFile> {
  const receiving = { documentId: randomUUID(), key: `identity/${randomUUID()}` };
  await client.query(
    `INSERT INTO verification_document (
       verification_document_id, verification_case_id, passport_document_id, document_code, object_key, content_type, size_bytes, sha256, uploaded_at, scan_status
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW(),'receiving')`,
    [receiving.documentId, target.caseId, target.passportId, target.documentCode, receiving.key, contentType, file.bytes.length, sha256(file.bytes)],
  );
  return receiving;
}

/** Outside every transaction: a store that hangs must hold neither a lock nor a connection of the database. */
export async function storeFile(file: IdentityFile, { pipeline, contentType }: Awaited<ReturnType<typeof acceptedFile>>, { key }: ReceivingFile): Promise<void> {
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

/** What an operator sees of the scan: the scanner's condition, and how many files are in each state. Counts and times only. */
export async function documentScanStatus() {
  const [scanner, { rows }] = await Promise.all([
    scannerReport(scannerSettings()),
    // A row without a digest is the record of evidence that is not a file of this store.
    query<{ scan_status: string; files: number; oldest: Date }>(
      `SELECT scan_status, COUNT(*)::int AS files, MIN(uploaded_at) AS oldest FROM verification_document WHERE sha256 IS NOT NULL GROUP BY scan_status`,
    ),
  ]);
  const files = (state: string) => rows.find((row) => row.scan_status === state)?.files ?? 0;
  const waiting = rows.filter((row) => ["pending", "failed"].includes(row.scan_status)).map((row) => row.oldest.getTime());
  return {
    checkedAt: new Date().toISOString(),
    accepting: identityDocumentPipeline() !== null,
    scanner: { ...scanner, signaturesAt: scanner.signaturesAt?.toISOString() ?? null },
    files: { pending: files("pending"), failed: files("failed"), clean: files("clean"), infected: files("infected") },
    oldestWaitingAt: waiting.length ? new Date(Math.min(...waiting)).toISOString() : null,
  };
}
