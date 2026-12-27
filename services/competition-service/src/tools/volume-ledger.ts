import { readFileSync } from "fs";
import { executeHistoricalImport, planHistoricalImport, reconcileLedger } from "../competition/volume-ledger";
import { closePool, getPool } from "../infra/db";

/**
 * Operator tool for the settled-volume ledger (Decision D-169). Run inside the service
 * image against the service database.
 *
 *   reconcile                     read-only comparison of the ledger with its sources
 *   plan [--exclude-file F]       dry run of the historical import; prints the report and its SHA-256
 *   import --approved-report-sha256 H --approval-reference R [--exclude-file F]
 *                                 writes exactly the rows of the approved report
 *
 * `plan` and `reconcile` write nothing. `import` refuses to run unless the data still
 * produces the report whose hash the owner approved; an import against live data needs
 * that explicit approval first. The exclude file lists, one per line, the opportunities
 * reviewed as synthetic or test records.
 */
function option(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function excluded(args: string[]): string[] {
  const file = option(args, "--exclude-file");
  if (!file) return [];
  return readFileSync(file, "utf8").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
}

async function main(): Promise<number> {
  const [command, ...args] = process.argv.slice(2);
  if (command === "reconcile") {
    console.log(JSON.stringify(await reconcileLedger(getPool()), null, 2));
    return 0;
  }
  if (command === "plan") {
    console.log(JSON.stringify({ mode: "dry-run", ...(await planHistoricalImport(getPool(), excluded(args))) }, null, 2));
    return 0;
  }
  if (command === "import") {
    const approvedReportSha256 = option(args, "--approved-report-sha256");
    const approvalReference = option(args, "--approval-reference");
    if (!approvedReportSha256 || !approvalReference) {
      console.error("import needs --approved-report-sha256 and --approval-reference; run `plan` first and obtain approval of its report");
      return 2;
    }
    console.log(JSON.stringify(await executeHistoricalImport({ approvedReportSha256, approvalReference, excludeOpportunityIds: excluded(args) }), null, 2));
    return 0;
  }
  console.error("usage: volume-ledger <reconcile | plan | import> [options]");
  return 2;
}

main()
  .catch((err) => {
    console.error(JSON.stringify({ error: String((err as Error).message || err), code: (err as { code?: string }).code ?? null }));
    return 1;
  })
  .then(async (code) => {
    await closePool().catch(() => undefined);
    process.exit(code);
  });
