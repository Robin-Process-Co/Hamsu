/** Incidents of the malware scanner (D-343) on an isolated database, with a stand-in for the scanner and the store. */
import { strict as assert } from "assert";
import { v4 as uuidv4 } from "uuid";
import { query, withTransaction } from "../db";
import { closePool, resetIdentitySchemaForTests } from "../otp/otp-test-harness";
import { beginFile, fileStored, scanNextDocument, setIdentityDocumentPipeline } from "./identity-documents";
import { ScannerAlertWorker, ScannerWatch, type ScannerCondition } from "./scanner-alert";

const bytes = Buffer.from("synthetic");
let scannerUp = false;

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
  let watch = new ScannerWatch();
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
    dedupe_key: `${incident_id}:identity.malware_scan_disrupted:unreachable`, affected_service: "identity-service", cause: "unreachable", pending_files: 2,
  }]);
  assert.ok(Date.parse(incident_started_at) <= Date.parse(observed_at));

  // Another cause belongs to the same incident, once it has lasted. A restart and a second instance tell nothing again.
  assert.deepEqual(await see("outdated", "unreachable", "outdated", "outdated", "outdated"), [null, null, null, "disrupted", null]);
  watch = new ScannerWatch();
  const other = new ScannerWatch();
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

  // An incident and its event exist together or not at all.
  await query(`ALTER TABLE outbox_message ADD CONSTRAINT synthetic_refusal CHECK (event_type <> 'identity.malware_scan_disrupted') NOT VALID`);
  assert.deepEqual(await see("unreachable"), [null]);
  await assert.rejects(watch.observe("unreachable"), /synthetic_refusal/);
  assert.equal((await query(`SELECT 1 FROM malware_scan_incident WHERE recovered_at IS NULL`)).rowCount, 0);
  await query(`ALTER TABLE outbox_message DROP CONSTRAINT synthetic_refusal`);
  assert.deepEqual(await see("unreachable"), ["disrupted"]);
  console.log("scanner-alert.test.ts: ok");
}

run().then(closePool, async (err) => {
  console.error(err);
  await closePool();
  process.exit(1);
});
