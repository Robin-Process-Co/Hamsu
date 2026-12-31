import { Controller, Get, Header, Headers } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { documentScanner } from "../documents/scanner";
import { getPool, query } from "../infra/db";
import { requireServiceCaller } from "../infra/service-caller";

/** Counts and times only: no file, no name, no party and no opportunity. Times are UTC, ISO 8601. */
export type DocumentScanState = {
  /** Files in quarantine that have no verdict yet: scan state `pending` or `failed`. */
  waiting_files: number;
  /** When the oldest of them was uploaded. */
  oldest_waiting_at: string | null;
  /** The newest verdict, `clean` or `infected`. */
  last_verdict_at: string | null;
  /** Whether this service has a scanner to ask. Without one every file waits. */
  scanner_configured: boolean;
};

export async function documentScanState(): Promise<DocumentScanState> {
  const [row] = await query<{ waiting: string; oldest: Date | null; verdict: Date | null }>(
    `SELECT (SELECT count(*) FROM document WHERE scan_status IN ('pending', 'failed')) AS waiting,
            (SELECT min(uploaded_at) FROM document WHERE scan_status IN ('pending', 'failed')) AS oldest,
            (SELECT max(scanned_at) FROM document WHERE scan_status IN ('clean', 'infected')) AS verdict`,
    [], getPool());
  return {
    waiting_files: Number(row.waiting),
    oldest_waiting_at: row.oldest ? row.oldest.toISOString() : null,
    last_verdict_at: row.verdict ? row.verdict.toISOString() : null,
    scanner_configured: documentScanner() !== null,
  };
}

/**
 * The scan state of the marketplace files for the service that watches the malware scanner
 * (Decision D-343). Internal network only; Kong routes nothing here.
 *
 * A service read, not a party's and not an operator's: the caller is a listed client of the service
 * realm with a token for this audience. Closed for everyone until the four settings are given. It
 * changes nothing.
 */
@ApiTags("internal-document-scan")
@ApiBearerAuth("bearer")
@Controller("internal/document-scan")
export class InternalDocumentScanController {
  @Get("state")
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    operationId: "documentScanState",
    summary: "How many marketplace files wait for a verdict, and when the last verdict was given",
    description:
      "Audience: internal, service caller (audience hamsu-document-scan-read, client svc-identity-service). 200 { waiting_files, oldest_waiting_at, last_verdict_at, scanner_configured }: counts and UTC times only. 503 SERVICE_CALLER_UNCONFIGURED until the four DOCUMENT_SCAN_READ_* settings exist; 401 without a valid token for this audience; 403 for any other client.",
  })
  async state(@Headers("authorization") authorization: string | undefined): Promise<DocumentScanState> {
    await requireServiceCaller(
      {
        issuer: process.env.DOCUMENT_SCAN_READ_OIDC_ISSUER, jwksUrl: process.env.DOCUMENT_SCAN_READ_JWKS_URL,
        audience: process.env.DOCUMENT_SCAN_READ_AUDIENCE, clients: process.env.DOCUMENT_SCAN_READ_CLIENTS,
      },
      authorization,
    );
    return documentScanState();
  }
}
