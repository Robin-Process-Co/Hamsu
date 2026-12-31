import { clamdScanner, scannerSettings, type AntivirusScanner, type ScanVerdict } from "@hamsu/shared";

/**
 * Antivirus port (architecture.md §6, Decision D-148). A file is released only after a
 * `clean` verdict; anything else, including an unreachable scanner, leaves it in quarantine.
 * The clamd client itself is shared (`@hamsu/shared`); the configuration stays here.
 */
export type { ScanVerdict };
export type DocumentScanner = AntivirusScanner;
export { clamdScanner };

let current: DocumentScanner | null | undefined;

/**
 * `null` when no scanner is configured; documents then stay quarantined. The settings are the shared
 * ones: host, port and the greatest age of the signatures, which has no default. Without a decided
 * age there is no scanner, because old signatures would call new malware clean.
 */
export function documentScanner(): DocumentScanner | null {
  if (current === undefined) {
    const settings = scannerSettings();
    current = settings ? clamdScanner(settings.host, settings.port, undefined, settings.maxSignatureAgeHours) : null;
  }
  return current;
}

/** Test seam; `undefined` returns to the environment configuration. */
export function setDocumentScanner(next: DocumentScanner | null | undefined): void {
  current = next;
}
