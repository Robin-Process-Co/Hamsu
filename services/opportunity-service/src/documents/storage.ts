import { s3Storage, type ObjectStorage } from "@hamsu/shared";
import { unavailable } from "../infra/errors";

/**
 * Private object storage for documents (Decision D-086: the S3 API). Objects are reached
 * only through this service; no object URL is ever given to a browser (Decision D-148).
 * The client itself is shared (`@hamsu/shared`); the configuration and the limits stay here.
 */
export type DocumentStorage = ObjectStorage;

let current: DocumentStorage | null | undefined;

/**
 * The configured store. Without a complete configuration every upload and download is
 * refused with 503: there is no fallback to local disk or to a public bucket.
 */
export function documentStorage(): DocumentStorage {
  if (current === undefined) {
    const endpoint = process.env.DOCUMENT_S3_ENDPOINT?.trim();
    const bucket = process.env.DOCUMENT_S3_BUCKET?.trim();
    const accessKey = process.env.DOCUMENT_S3_ACCESS_KEY?.trim();
    const secretKey = process.env.DOCUMENT_S3_SECRET_KEY?.trim();
    current = endpoint && bucket && accessKey && secretKey && /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)
      ? s3Storage({ endpoint, bucket, accessKey, secretKey, region: process.env.DOCUMENT_S3_REGION?.trim() || "us-east-1" })
      : null;
  }
  if (!current) throw unavailable("DOCUMENT_STORAGE_UNAVAILABLE", "Document storage is not available");
  return current;
}

/** Test seam; `undefined` returns to the environment configuration. */
export function setDocumentStorage(next: DocumentStorage | null | undefined): void {
  current = next;
}
