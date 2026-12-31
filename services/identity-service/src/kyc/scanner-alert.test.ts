/** Incidents of the malware scanner (D-343) on an isolated database, with a stand-in for the scanner and the store. */
import { strict as assert } from "assert";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { createServer } from "http";
import type { AddressInfo } from "net";
import { tmpdir } from "os";
import { join } from "path";
import { v4 as uuidv4 } from "uuid";
import { query, withTransaction } from "../db";
import { closePool, resetIdentitySchemaForTests } from "../otp/otp-test-harness";
import { beginFile, fileStored, scanNextDocument, setIdentityDocumentPipeline } from "./identity-documents";
import { marketScanState, type MarketScanState } from "./market-scan-state";
import { ScannerAlertWorker, ScannerWatch, type ScannerCondition } from "./scanner-alert";

const bytes = Buffer.from("synthetic");
let scannerUp = false;
/** What the marketplace answers. */
let market: MarketScanState | null = { waiting: 0, lastVerdictAt: null };
const newWatch = () => new ScannerWatch(async () => market);

async function waitingFile(): Promise<string> {
  const [user, caseId] = [uuidv4(), uuidv4()];
  await query(
    `INSERT INTO user_account (user_account_id, account_category, email, email_verified_at, password_set_at, password_hash,
       registration_lifecycle, status, is_foreign, created_at, updated_at)
     VALUES ($1,'legal_entity_operator',$2,NOW(),NOW(),'x','active_restricted','active',TRUE,NOW(),NOW())`, [user, `${user}@example.test`]);
  await query(
    `INSERT INTO verification_case (verification_case_id, party_type, party_id, user_account_id, case_kind, status, created_at, updated_at)
     VALUES ($1,'legal_entity',$2,$2,'company_kyb','under_review',NOW(),NOW())`, [caseId, user]);
  return withTransaction(async (client) => {
    const file = await beginFile(client, { bytes, declaredType: "application/pdf", filename: "a.pdf" }, "application/pdf",
      { caseId, documentCode: "company_registration", passportId: null });
    assert.equal(await fileStored(client, file), true);
    return file.documentId;
  });
}
const statusOf = async (id: string) =>
  (await query<{ s: string }>(`SELECT scan_status AS s FROM verification_document WHERE verification_document_id = $1`, [id])).rows[0].s;
const told = async () => (await query<{ event_type: string; payload: Record<string, any> }>(
  `SELECT event_type, payload FROM outbox_message ORDER BY created_at`)).rows;

/** The read of the marketplace over real HTTP: anything but a complete, valid answer is unknown. */
async function marketRead() {
  let answer: { status?: number; body: unknown } = { body: null };
  const seen: string[] = [];
  let scope: string | null = "";
  const server = createServer((req, res) => {
    let form = "";
    req.on("data", (chunk) => (form += chunk));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (req.url === "/token") {
        scope = new URLSearchParams(form).get("scope");
        return void res.end(JSON.stringify({ access_token: "synthetic", expires_in: 300 }));
      }
      seen.push(`${req.method} ${req.url} ${req.headers.authorization}`);
      res.statusCode = answer.status ?? 200;
      res.end(JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const folder = mkdtempSync(join(tmpdir(), "scan-"));
  writeFileSync(join(folder, "secret"), "synthetic");
  try {
    assert.equal(await marketScanState(), null, "not configured");
    Object.assign(process.env, {
      OPPORTUNITY_INTERNAL_URL: base, SERVICE_TOKEN_URL: `${base}/token`, SERVICE_CLIENT_ID: "svc-identity-service", SERVICE_CLIENT_SECRET_FILE: join(folder, "secret"),
    });
    const at = "2026-12-31T10:00:00.000Z";
    const good = { waiting_files: 2, oldest_waiting_at: at, last_verdict_at: at, scanner_configured: true };
    answer = { body: good };
    assert.deepEqual(await marketScanState(), { waiting: 2, lastVerdictAt: new Date(at) });
    assert.deepEqual([scope, seen], ["hamsu-document-scan-read", ["GET /internal/document-scan/state Bearer synthetic"]]);
    answer = { body: { ...good, last_verdict_at: null, scanner_configured: false } };
    assert.deepEqual(await marketScanState(), { waiting: 2, lastVerdictAt: null });
    for (const bad of [
      { status: 404, body: good }, { status: 401, body: good }, { status: 204, body: good }, { body: null }, { body: { ...good, waiting_files: -1 } }, { body: { ...good, waiting_files: "2" } },
      { body: { ...good, last_verdict_at: "yesterday" } }, { body: { ...good, last_verdict_at: undefined } }, { body: { ...good, scanner_configured: undefined } },
    ]) {
      answer = bad;
      assert.equal(await marketScanState(), null, JSON.stringify(bad));
    }
  } finally {
    server.close();
    server.closeAllConnections();
    rmSync(folder, { recursive: true, force: true });
  }
}

async function run() {
  await resetIdentitySchemaForTests();
  setIdentityDocumentPipeline({
    storage: { put: async () => undefined, get: async () => bytes } as never,
    scanner: { scan: async () => { if (!scannerUp) throw new Error("synthetic outage"); return { clean: true }; } },
  });

  // The switch is off: nothing is checked.
  delete process.env.MALWARE_SCAN_ALERTS_ENABLED;
  const off = new ScannerAlertWorker();
  off.onApplicationBootstrap();
  await off.onModuleDestroy();

  // No scanner at all, one failed check, or a failure that is over at once is no incident.
  let watch = newWatch();
  const see = async (...conditions: ScannerCondition[]) => {
    const seen = [];
    for (const condition of conditions) seen.push(await watch.observe(condition));
    return seen;
  };
  assert.deepEqual(await see("not_configured", "not_configured", "unreachable", "ready", "unreachable", "not_configured", "unreachable", "ready"), Array(8).fill(null));
  assert.equal((await query(`SELECT 1 FROM malware_scan_incident`)).rowCount, 0);

  // The second failed check in a row opens it. It is told once, and it began with the first one.
  const file = await waitingFile();
  const second = await waitingFile();
  assert.equal(await scanNextDocument(), "failed");
  assert.deepEqual(await see("unreachable", "unreachable", "unreachable"), [null, "disrupted", null]);
  const [first] = await told();
  const { incident_id, incident_started_at, observed_at, ...facts } = first.payload;
  assert.deepEqual([first.event_type, facts], ["identity.malware_scan_disrupted", {
    dedupe_key: `${incident_id}:identity.malware_scan_disrupted:unreachable`, affected_service: "identity-service", cause: "unreachable", pending_files: 2, pending_files_partial: false,
  }]);
  assert.ok(Date.parse(incident_started_at) <= Date.parse(observed_at));

  // Another cause belongs to the same incident, once it has lasted. A restart and a second instance tell nothing again.
  assert.deepEqual(await see("outdated", "unreachable", "outdated", "outdated", "outdated"), [null, null, null, "disrupted", null]);
  watch = newWatch();
  const other = newWatch();
  assert.deepEqual(await Promise.all([see("outdated", "outdated"), other.observe("outdated")]), [[null, null], null]);

  // The scanner answers again, but nothing was scanned yet. The file that failed is due at once.
  assert.deepEqual(await see("ready", "ready"), [null, null]);
  assert.equal((await query(`SELECT 1 FROM verification_document WHERE scan_after > NOW()`)).rowCount, 0);
  assert.deepEqual([await statusOf(file), await statusOf(second)], ["failed", "pending"], "recovery releases no file");
  // A verdict counts only since the scanner is ready again.
  scannerUp = true;
  assert.equal(await scanNextDocument(), "clean");
  assert.deepEqual(await see("unreachable", "ready"), [null, null], "a failure in between starts the wait anew");
  assert.equal(await scanNextDocument(), "clean");
  await waitingFile();
  assert.deepEqual((await Promise.all([watch.observe("ready"), other.observe("ready")])).sort(), [null, "recovered"].sort());
  assert.deepEqual(await see("ready"), [null]);
  const events = await told();
  assert.deepEqual(events.map((e) => [e.event_type, e.payload.cause ?? null, e.payload.incident_id === incident_id]), [
    ["identity.malware_scan_disrupted", "unreachable", true], ["identity.malware_scan_disrupted", "outdated", true], ["identity.malware_scan_recovered", null, true]]);
  const last = events[2].payload;
  assert.deepEqual([last.pending_files, last.incident_started_at, last.dedupe_key], [1, incident_started_at, `${incident_id}:identity.malware_scan_recovered`]);
  assert.ok(Date.parse(last.recovered_at) >= Date.parse(incident_started_at));

  // Without a waiting file the scanner alone decides. The next incident is a new one.
  assert.equal(await scanNextDocument(), "clean");
  assert.deepEqual(await see("outdated", "outdated", "ready"), [null, "disrupted", "recovered"]);
  assert.notEqual((await told())[3].payload.incident_id, incident_id);

  // Marketplace files count too. While their state is unknown the count is partial and the incident stays open.
  market = null;
  assert.deepEqual(await see("unreachable", "unreachable"), [null, "disrupted"]);
  const unknown = (await told()).slice(-1)[0].payload;
  assert.deepEqual([unknown.pending_files, unknown.pending_files_partial], [0, true]);
  assert.deepEqual(await see("ready", "ready"), [null, null]);
  // They wait: a verdict from before the scanner was ready again proves nothing, a later one does.
  market = { waiting: 3, lastVerdictAt: null };
  assert.deepEqual(await see("ready"), [null]);
  market.lastVerdictAt = new Date(Date.now() - 3_600_000);
  assert.deepEqual(await see("ready"), [null]);
  market.lastVerdictAt = new Date(Date.now() + 1000);
  assert.deepEqual(await see("ready"), ["recovered"]);
  const over = (await told()).slice(-1)[0].payload;
  assert.deepEqual([over.pending_files, over.pending_files_partial], [3, false]);
  market = { waiting: 0, lastVerdictAt: null };

  // An incident and its event exist together or not at all.
  await query(`ALTER TABLE outbox_message ADD CONSTRAINT synthetic_refusal CHECK (event_type <> 'identity.malware_scan_disrupted') NOT VALID`);
  assert.deepEqual(await see("unreachable"), [null]);
  await assert.rejects(watch.observe("unreachable"), /synthetic_refusal/);
  assert.equal((await query(`SELECT 1 FROM malware_scan_incident WHERE recovered_at IS NULL`)).rowCount, 0);
  await query(`ALTER TABLE outbox_message DROP CONSTRAINT synthetic_refusal`);
  assert.deepEqual(await see("unreachable"), ["disrupted"]);
  await marketRead();
  console.log("scanner-alert.test.ts: ok");
}

run().then(closePool, async (err) => {
  console.error(err);
  await closePool();
  process.exit(1);
});
