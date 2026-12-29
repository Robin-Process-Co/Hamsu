import { readFileSync } from "node:fs";
import { s3Storage, type ObjectStorage } from "@hamsu/shared";
import { unavailable } from "../infra/errors";

/**
 * Private object storage for documents (Decision D-086: the S3 API). Objects are reached
 * only through this service; no object URL is ever given to a browser (Decision D-148).
 * The client itself is shared (`@hamsu/shared`); the configuration and the limits stay here.
 */
export type DocumentStorage = ObjectStorage;

let current: DocumentStorage | null | undefined;

/** A secret from the file that `<name>_FILE` names, or from `name` itself. Empty when neither is readable. */
export function documentSecret(name: "DOCUMENT_S3_SECRET_KEY" | "DOCUMENT_URL_SIGNING_KEY"): string {
  const file = process.env[`${name}_FILE`]?.trim();
  if (!file) return process.env[name]?.trim() ?? "";
  try {
    return readFileSync(file, "utf8").trim();
  } catch {
    return "";
  }
}

/**
 * The configured store. Without a complete configuration every upload and download is
 * refused with 503: there is no fallback to local disk or to a public bucket. An incomplete one is read
 * again at the next call, because the secret file may be delivered after the start.
 */
export function documentStorage(): DocumentStorage {
  let storage = current;
  if (storage === undefined) {
    const endpoint = process.env.DOCUMENT_S3_ENDPOINT?.trim();
    const bucket = process.env.DOCUMENT_S3_BUCKET?.trim();
    const accessKey = process.env.DOCUMENT_S3_ACCESS_KEY?.trim();
    const secretKey = documentSecret("DOCUMENT_S3_SECRET_KEY");
    storage = endpoint && bucket && accessKey && secretKey && /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)
      ? s3Storage({ endpoint, bucket, accessKey, secretKey, region: process.env.DOCUMENT_S3_REGION?.trim() || "us-east-1" })
      : null;
    if (storage) current = storage;
  }
  if (!storage) throw unavailable("DOCUMENT_STORAGE_UNAVAILABLE", "Document storage is not available");
  return storage;
}

/** Test seam; `undefined` returns to the environment configuration. */
export function setDocumentStorage(next: DocumentStorage | null | undefined): void {
  current = next;
}
