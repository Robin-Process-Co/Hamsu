import { clamdScanner, type AntivirusScanner, type ScanVerdict } from "@hamsu/shared";

/**
 * Antivirus port (architecture.md §6, Decision D-148). A file is released only after a
 * `clean` verdict; anything else, including an unreachable scanner, leaves it in quarantine.
 * The clamd client itself is shared (`@hamsu/shared`); the configuration stays here.
 */
export type { ScanVerdict };
export type DocumentScanner = AntivirusScanner;
export { clamdScanner };

let current: DocumentScanner | null | undefined;

/** `null` when no scanner is configured; documents then stay quarantined. */
export function documentScanner(): DocumentScanner | null {
  if (current === undefined) {
    const host = process.env.CLAMAV_HOST?.trim();
    const port = Number(process.env.CLAMAV_PORT || 3310);
    current = host && Number.isInteger(port) && port > 0 && port < 65536 ? clamdScanner(host, port) : null;
  }
  return current;
}

/** Test seam; `undefined` returns to the environment configuration. */
export function setDocumentScanner(next: DocumentScanner | null | undefined): void {
  current = next;
}
