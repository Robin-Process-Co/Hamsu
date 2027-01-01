import { readFileSync } from "node:fs";
import { clamdScanner, s3Storage, scannerSettings, type AntivirusScanner, type ObjectStorage } from "@hamsu/shared";
import { unavailable } from "./errors";

/**
 * Private object storage and antivirus scanner for payment receipts (Decisions D-086, D-300).
 * The clients are shared (`@hamsu/shared`); the settings have the same names as in
 * opportunity-service. Without a complete storage configuration, or without a scanner, every
 * upload is refused: there is no fallback to local disk, to a public bucket or to "not scanned".
 */
let storage: ObjectStorage | null | undefined;
let scanner: AntivirusScanner | null | undefined;

function secret(): string {
  const file = process.env.DOCUMENT_S3_SECRET_KEY_FILE?.trim();
  if (!file) return process.env.DOCUMENT_S3_SECRET_KEY?.trim() ?? "";
  try {
    return readFileSync(file, "utf8").trim();
  } catch {
    return "";
  }
}

/** The configured store. An incomplete configuration is read again at the next call: the secret file may arrive after the start. */
export function receiptStorage(): ObjectStorage {
  if (storage === undefined || storage === null) {
    const endpoint = process.env.DOCUMENT_S3_ENDPOINT?.trim();
    const bucket = process.env.DOCUMENT_S3_BUCKET?.trim();
    const accessKey = process.env.DOCUMENT_S3_ACCESS_KEY?.trim();
    const secretKey = secret();
    const made = endpoint && bucket && accessKey && secretKey && /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)
      ? s3Storage({ endpoint, bucket, accessKey, secretKey, region: process.env.DOCUMENT_S3_REGION?.trim() || "us-east-1" })
      : null;
    if (!made) throw unavailable("RECEIPT_STORAGE_UNAVAILABLE", "Receipt storage is not available");
    storage = made;
  }
  return storage;
}

/** The scanner, or a refusal: a receipt is never stored without a clean verdict. */
export function receiptScanner(): AntivirusScanner {
  if (scanner === undefined) {
    const settings = scannerSettings();
    scanner = settings ? clamdScanner(settings.host, settings.port, undefined, settings.maxSignatureAgeHours) : null;
  }
  if (!scanner) throw unavailable("RECEIPT_SCAN_UNAVAILABLE", "Receipts cannot be scanned now");
  return scanner;
}

/** Test seams; `undefined` returns to the environment configuration. */
export function setReceiptStorage(next: ObjectStorage | undefined): void {
  storage = next;
}
export function setReceiptScanner(next: AntivirusScanner | null | undefined): void {
  scanner = next;
}
