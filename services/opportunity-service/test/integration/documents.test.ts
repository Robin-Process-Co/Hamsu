import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { createServer, type Server } from "net";
import {
  adminContent, adminListDocuments, getCompliance, listDocuments, readDownload, removeDocument, requestDownload,
  reviewDocument, saveCompliance, uploadDocument,
} from "../../src/documents/documents";
import { clamdScanner, setDocumentScanner } from "../../src/documents/scanner";
import { setDocumentStorage } from "../../src/documents/storage";
import { query } from "../../src/infra/db";
import { DomainError } from "../../src/infra/errors";
import { createDraft, submitDraft } from "../../src/opportunity/drafts";
import { onRemainderRequested } from "../../src/opportunity/lifecycle";
import { adminDetail, adminList } from "../../src/opportunity/queries";
import { approveOpportunity } from "../../src/opportunity/review";
import { test } from "../harness";
import {
  actor, count, DEFAULT_CONFIG, draftInput, envelope, events, memoryStorage, PDF, PNG, resetDb, scanDocument, setConfig,
  testCategory,
} from "./helpers";

const code = (p: Promise<unknown>) => p.then(() => "ok", (e: Error) => (e instanceof DomainError ? e.code : e.message));
const problems = async (p: Promise<unknown>) =>
  p.then(() => [], (e: DomainError) => ((e.details?.problems ?? []) as Array<{ field: string; code: string }>).map((x) => x.code));
const CLEAN = { scan: async () => ({ clean: true as const }) };
const INFECTED = { scan: async () => ({ clean: false as const }) };
const pdf = (name = "certificate of analysis.pdf") => ({ filename: name, declaredType: "application/pdf", bytes: PDF });

async function fresh(config: Record<string, unknown> = {}) {
  await resetDb();
  await setConfig({ ...DEFAULT_CONFIG, ...config });
  process.env.DOCUMENT_URL_SIGNING_KEY = "test-signing-key-0123456789abcdef0123456789";
  const storage = memoryStorage();
  setDocumentStorage(storage);
  setDocumentScanner(CLEAN);
  return storage;
}
const signed = (url: string) => {
  const q = new URL(url, "http://service.test").searchParams;
  return { expires: q.get("expires")!, signature: q.get("signature")! };
};

test("upload: type, signature, size and total limits; random private storage key", async () => {
  const storage = await fresh({ "documents.max_file_bytes": 200, "documents.max_total_bytes": 250 });
  const organizer = actor();
  const draft = await createDraft(organizer, draftInput());
  const up = (file: Record<string, unknown>, who = organizer, kind: "opportunity" | "offer" = "opportunity") =>
    uploadDocument(who, draft.opportunityId, kind, file as never);

  assert.equal(await code(up({ filename: "a.pdf", declaredType: "application/pdf", bytes: Buffer.from("MZ executable") })), "DOCUMENT_TYPE_NOT_ALLOWED");
  assert.equal(await code(up({ filename: "a.png", declaredType: "image/png", bytes: PDF })), "DOCUMENT_TYPE_NOT_ALLOWED");
  assert.equal(await code(up({ filename: "a.pdf.exe", declaredType: "application/pdf", bytes: PDF })), "DOCUMENT_TYPE_NOT_ALLOWED");
  assert.equal(await code(up({ filename: "a.pdf", declaredType: "application/pdf", bytes: Buffer.alloc(0) })), "VALIDATION_FAILED");
  assert.equal(await code(up({ filename: "big.pdf", declaredType: "application/pdf", bytes: Buffer.concat([PDF, Buffer.alloc(200)]) })), "DOCUMENT_TOO_LARGE");
  assert.equal(storage.objects.size, 0);

  const stored = await up({ ...pdf("../../etc/گواهی محرمانه.pdf"), requirementKey: "analysis_certificate", title: "COA" });
  assert.deepEqual([stored.filename, stored.scanStatus, stored.reviewStatus, stored.contentType], ["گواهی محرمانه.pdf", "pending", "pending", "application/pdf"]);
  const [key] = [...storage.objects.keys()];
  assert.match(key, /^documents\/[0-9a-f]{48}$/);
  const row = (await query<{ sha256: string; storage_key: string }>("SELECT sha256, storage_key FROM document"))[0];
  assert.deepEqual([row.storage_key, row.sha256.length], [key, 64]);

  // Five small files fit under the total; the sixth does not, however small it is.
  await up({ filename: "b.png", declaredType: "image/png", bytes: PNG });
  await up(pdf("c.pdf"));
  await up(pdf("d.pdf"));
  await up(pdf("e.pdf"));
  assert.equal(await code(up(pdf("f.pdf"))), "DOCUMENT_TOTAL_TOO_LARGE");
  // Only the organizer attaches to a draft, and nobody else learns that it exists.
  assert.equal(await code(up(pdf(), actor())), "NOT_FOUND");
  assert.equal(await code(up(pdf(), actor(), "offer")), "NOT_FOUND");
});

test("D-156 boundaries at the published byte values: 10,485,760 per file, 52,428,800 in total", async () => {
  const storage = await fresh();
  const organizer = actor();
  const draft = await createDraft(organizer, draftInput());
  const sized = (bytes: number, name: string) => ({
    filename: name, declaredType: "application/pdf", bytes: Buffer.concat([PDF, Buffer.alloc(bytes - PDF.length, 0x20)]),
  });
  const up = (file: Record<string, unknown>) => uploadDocument(organizer, draft.opportunityId, "opportunity", file as never);
  assert.equal(await code(up(sized(10_485_761, "over.pdf"))), "DOCUMENT_TOO_LARGE");
  assert.equal(storage.objects.size, 0);
  for (let i = 1; i <= 5; i++) {
    const stored = await up(sized(10_485_760, `exact-${i}.pdf`));
    assert.equal(stored.sizeBytes, 10_485_760);
  }
  const total = (await query<{ total: string }>("SELECT sum(size_bytes)::text AS total FROM document"))[0].total;
  assert.equal(total, "52428800");
  // Exactly at the aggregate limit; one more file of any size goes above it.
  assert.equal(await code(up(pdf("one-more.pdf"))), "DOCUMENT_TOTAL_TOO_LARGE");
  assert.equal(storage.objects.size, 5);
});

test("limits hold under concurrent uploads and after a removal; the participant total is its own setting", async () => {
  const storage = await fresh({ "documents.max_file_bytes": 200, "documents.max_total_bytes": PDF.length * 3, "documents.max_participant_total_bytes": PDF.length });
  const organizer = actor();
  const category = await testCategory({ documentRequirements: [{ key: "licence", labelFa: "مجوز", labelEn: "Licence", party: "participant", required: true }] });
  const draft = await createDraft(organizer, draftInput({ categoryId: category.categoryId }));
  const up = (who = organizer, kind: "opportunity" | "offer" = "opportunity", extra: Record<string, unknown> = {}) =>
    code(uploadDocument(who, draft.opportunityId, kind, { ...pdf(`${randomUUID()}.pdf`), ...extra } as never));

  // Six uploads race for room for three: exactly three are stored, in the table and in storage.
  const raced = await Promise.all([1, 2, 3, 4, 5, 6].map(() => up()));
  assert.deepEqual(raced.sort(), ["DOCUMENT_TOTAL_TOO_LARGE", "DOCUMENT_TOTAL_TOO_LARGE", "DOCUMENT_TOTAL_TOO_LARGE", "ok", "ok", "ok"]);
  assert.deepEqual([await count("opportunity_document WHERE removed_at IS NULL"), storage.objects.size], [3, 3]);

  // Replacing a file: the old one is removed first, and only then is there room for the new one.
  assert.equal(await up(), "DOCUMENT_TOTAL_TOO_LARGE");
  const first = (await listDocuments(draft.opportunityId, organizer.partyId)).items[0];
  await removeDocument(organizer, first.documentId);
  assert.equal(await up(), "ok");
  assert.equal(await up(), "DOCUMENT_TOTAL_TOO_LARGE");

  // Each participant has its own total, separate from the organizer's and from other participants'.
  for (const d of (await listDocuments(draft.opportunityId, organizer.partyId)).items) await scanDocument(d.documentId);
  await submitDraft(organizer, draft.opportunityId, (await query<{ v: string }>("SELECT row_version::text AS v FROM opportunity"))[0].v);
  for (const d of (await adminListDocuments(draft.opportunityId)).items) await reviewDocument("reviewer-1", d.documentId, "approved", null);
  await approveOpportunity(draft.opportunityId, "approver-1", null);
  const [buyer, rival] = [actor(), actor()];
  const evidence = (who: typeof buyer) => up(who, "offer", { requirementKey: "licence" });
  assert.deepEqual(await Promise.all([evidence(buyer), evidence(buyer), evidence(rival)]).then((r) => r.sort()), ["DOCUMENT_TOTAL_TOO_LARGE", "ok", "ok"]);
});

test("fail closed: no storage, no signing key and missing limits all refuse; nothing is stored", async () => {
  await fresh();
  const organizer = actor();
  const draft = await createDraft(organizer, draftInput());
  setDocumentStorage(null);
  assert.equal(await code(uploadDocument(organizer, draft.opportunityId, "opportunity", pdf())), "DOCUMENT_STORAGE_UNAVAILABLE");
  setDocumentStorage({ put: async () => { throw new Error("connection refused"); }, get: async () => Buffer.alloc(0) });
  assert.equal(await code(uploadDocument(organizer, draft.opportunityId, "opportunity", pdf())), "DOCUMENT_STORAGE_UNAVAILABLE");
  const unscanned = memoryStorage();
  setDocumentStorage(unscanned);
  setDocumentScanner(null);
  assert.equal(await code(uploadDocument(organizer, draft.opportunityId, "opportunity", pdf())), "DOCUMENT_STORAGE_UNAVAILABLE");
  assert.equal(unscanned.objects.size, 0, "without a scanner no file is accepted");
  setDocumentScanner(CLEAN);
  assert.equal(await count("document"), 0);

  setDocumentStorage(memoryStorage());
  await query("DELETE FROM config_local_read_model WHERE setting_key = 'documents.max_file_bytes'");
  assert.equal(await code(uploadDocument(organizer, draft.opportunityId, "opportunity", pdf())), "CONFIGURATION_UNAVAILABLE");
  await setConfig(DEFAULT_CONFIG);
  const stored = await uploadDocument(organizer, draft.opportunityId, "opportunity", pdf());
  assert.equal(await scanDocument(stored.documentId), "clean");
  delete process.env.DOCUMENT_URL_SIGNING_KEY;
  assert.equal(await code(requestDownload(organizer, stored.documentId)), "DOCUMENT_STORAGE_UNAVAILABLE");
});

test("quarantine: a verdict is given only for the bytes that were uploaded; other bytes under the key are not judged", async () => {
  const storage = await fresh();
  const organizer = actor();
  const draft = await createDraft(organizer, draftInput());
  const stored = await uploadDocument(organizer, draft.opportunityId, "opportunity", pdf());
  const [key] = [...storage.objects.keys()];
  const uploaded = storage.objects.get(key)!;
  let scans = 0;
  for (const verdict of [true, false]) {
    setDocumentScanner({ scan: async () => { scans += 1; return verdict ? { clean: true as const } : { clean: false as const }; } });
    // Other content of the same length, and the same content with one byte more: neither reaches the scanner.
    for (const other of [Buffer.alloc(uploaded.length, 0x41), Buffer.concat([uploaded, Buffer.from("A")])]) {
      storage.objects.set(key, other);
      assert.equal(await scanDocument(stored.documentId), "failed");
    }
  }
  assert.equal(scans, 0);
  assert.equal(await code(requestDownload(organizer, stored.documentId)), "DOCUMENT_QUARANTINED");
  assert.equal(await count("scheduled_job WHERE job_type = 'document_scan' AND status = 'succeeded'"), 0);
  // The uploaded bytes again: now the scanner is asked, once, and its verdict counts.
  storage.objects.set(key, uploaded);
  setDocumentScanner({ scan: async () => { scans += 1; return { clean: true as const }; } });
  assert.equal(await scanDocument(stored.documentId), "clean");
  assert.equal(scans, 1);
});

test("quarantine: nothing is released or submitted before a clean verdict; verdicts are final", async () => {
  await fresh();
  const organizer = actor();
  const draft = await createDraft(organizer, draftInput());
  const first = await uploadDocument(organizer, draft.opportunityId, "opportunity", pdf());
  assert.equal(await code(requestDownload(organizer, first.documentId)), "DOCUMENT_QUARANTINED");
  assert.deepEqual(await problems(submitDraft(organizer, draft.opportunityId, draft.rowVersion)), ["DOCUMENT_SCAN_PENDING"]);

  // No scanner, then a failing scanner: the file stays quarantined and the job stays queued.
  setDocumentScanner(null);
  assert.equal(await scanDocument(first.documentId), "failed");
  setDocumentScanner({ scan: async () => { throw new Error("scanner down"); } });
  assert.equal(await scanDocument(first.documentId), "failed");
  assert.equal(await code(requestDownload(organizer, first.documentId)), "DOCUMENT_QUARANTINED");
  assert.deepEqual(await problems(submitDraft(organizer, draft.opportunityId, draft.rowVersion)), ["DOCUMENT_SCAN_PENDING"]);
  assert.equal(await count("scheduled_job WHERE job_type = 'document_scan' AND status = 'succeeded'"), 0);

  setDocumentScanner(INFECTED);
  assert.equal(await scanDocument(first.documentId), "infected");
  assert.equal(await code(requestDownload(organizer, first.documentId)), "DOCUMENT_QUARANTINED");
  assert.deepEqual(await problems(submitDraft(organizer, draft.opportunityId, draft.rowVersion)), ["DOCUMENT_INFECTED"]);
  assert.match(await code(query("UPDATE document SET scan_status = 'clean'")), /final scan verdict/);
  assert.match(await code(query("UPDATE document SET storage_key = 'documents/other'")), /immutable/);
  assert.match(await code(query("DELETE FROM document")), /never deleted/);

  // The infected file is detached; a clean one lets the draft through.
  await removeDocument(organizer, first.documentId);
  const second = await uploadDocument(organizer, draft.opportunityId, "opportunity", pdf());
  setDocumentScanner(CLEAN);
  assert.equal(await scanDocument(second.documentId), "clean");
  assert.equal((await submitDraft(organizer, draft.opportunityId, draft.rowVersion)).state, "Pending approval");
  assert.equal(await code(removeDocument(organizer, second.documentId)), "NOT_EDITABLE");
  assert.equal(await code(uploadDocument(organizer, draft.opportunityId, "opportunity", pdf())), "NOT_EDITABLE");
});

test("required organizer documents and document references are checked at submission", async () => {
  await fresh();
  const organizer = actor();
  const category = await testCategory({
    attributes: [{ key: "coa", dataType: "document_reference", labelFa: "گواهی آنالیز", labelEn: "Certificate of analysis" }],
    documentRequirements: [{ key: "analysis", labelFa: "گواهی آنالیز", labelEn: "Certificate of analysis", party: "organizer", required: true }],
  });
  const draft = await createDraft(organizer, draftInput({
    categoryId: category.categoryId, specifications: { coa: randomUUID() },
    documentRequirements: [{ key: "msds", labelFa: "برگهٔ ایمنی", labelEn: "Safety data sheet", party: "organizer", required: true }],
  }));
  const fields = (p: Promise<unknown>) => p.then(() => [], (e: DomainError) => (e.details!.problems as Array<{ field: string; code: string }>).map((x) => `${x.field}:${x.code}`).sort());
  assert.deepEqual(await fields(submitDraft(organizer, draft.opportunityId, draft.rowVersion)),
    ["documents.analysis:REQUIRED", "documents.msds:REQUIRED", "specifications.coa:DOCUMENT_NOT_ATTACHED"]);
  const analysis = await uploadDocument(organizer, draft.opportunityId, "opportunity", { ...pdf(), requirementKey: "analysis" });
  const msds = await uploadDocument(organizer, draft.opportunityId, "opportunity", { ...pdf("msds.pdf"), requirementKey: "msds" });
  await scanDocument(analysis.documentId);
  await scanDocument(msds.documentId);
  const { updateDraft } = await import("../../src/opportunity/drafts");
  const saved = await updateDraft(organizer, draft.opportunityId, draft.rowVersion, { specifications: { coa: analysis.documentId } });
  const submitted = await submitDraft(organizer, draft.opportunityId, saved.rowVersion);
  assert.deepEqual(submitted.specification!.documentRequirements.map((d) => `${d.key}:${d.source}`), ["analysis:template", "msds:opportunity"]);
});

test("authorization: review before publication, party-bound five-minute links, every request audited", async () => {
  const storage = await fresh();
  const organizer = actor();
  const [buyer, rival] = [actor(), actor()];
  const draft = await createDraft(organizer, draftInput());
  const doc = await uploadDocument(organizer, draft.opportunityId, "opportunity", { ...pdf("Refinery X certificate.pdf"), title: "Certificate" });
  const second = await uploadDocument(organizer, draft.opportunityId, "opportunity", pdf("letterhead.pdf"));
  await scanDocument(doc.documentId);
  await scanDocument(second.documentId);

  // Review belongs to the approval round; an unreviewed or rejected document blocks publication.
  assert.equal(await code(reviewDocument("reviewer-1", doc.documentId, "approved", null)), "NOT_PENDING_APPROVAL");
  await submitDraft(organizer, draft.opportunityId, draft.rowVersion);
  assert.equal(await code(approveOpportunity(draft.opportunityId, "approver-1", null)), "DOCUMENTS_NOT_REVIEWED");
  assert.equal(await code(reviewDocument("reviewer-1", second.documentId, "rejected", "")), "VALIDATION_FAILED");
  await reviewDocument("reviewer-1", doc.documentId, "approved", null);
  await reviewDocument("reviewer-1", second.documentId, "rejected", "The letterhead names the organizer");
  // The same review sent again, as a repeat with a new operator token would be: it is accepted and the
  // decision stays what it was. Nothing refuses it; a review can be given again while approval is pending.
  const decisions = () => query("SELECT opportunity_document_id, review_status, review_reason, reviewed_by FROM opportunity_document ORDER BY opportunity_document_id");
  const decided = await decisions();
  await reviewDocument("reviewer-1", doc.documentId, "approved", null);
  await reviewDocument("reviewer-1", second.documentId, "rejected", "The letterhead names the organizer");
  assert.deepEqual(await decisions(), decided);
  assert.equal(await code(approveOpportunity(draft.opportunityId, "approver-1", null)), "DOCUMENTS_NOT_REVIEWED");
  // Pending approval is not public: a participant sees neither the opportunity nor its documents.
  assert.equal(await code(listDocuments(draft.opportunityId, buyer.partyId)), "NOT_FOUND");
  assert.equal(await code(requestDownload(buyer, doc.documentId)), "NOT_FOUND");
  await reviewDocument("reviewer-2", second.documentId, "approved", null);
  await query("UPDATE opportunity_document SET review_status = 'rejected' WHERE opportunity_document_id = $1", [second.documentId]);
  assert.equal(await code(approveOpportunity(draft.opportunityId, "approver-1", null)), "DOCUMENTS_NOT_REVIEWED");
  await query("UPDATE opportunity_document SET review_status = 'approved' WHERE opportunity_document_id = $1", [second.documentId]);
  await approveOpportunity(draft.opportunityId, "approver-1", null);

  // Participants see released documents without the file name the organizer chose.
  const listed = (await listDocuments(draft.opportunityId, buyer.partyId)).items as Array<Record<string, unknown>>;
  assert.deepEqual(listed.map((d) => [d.title, d.filename, d.scanStatus]), [["Certificate", undefined, undefined], [null, undefined, undefined]]);
  assert.ok(!JSON.stringify(listed).includes("Refinery"));

  const before = await count("document_access_log");
  const link = await requestDownload(buyer, doc.documentId);
  const lifetime = Date.parse(link.expiresAt) - Date.now();
  assert.ok(lifetime > 295_000 && lifetime <= 300_000, `lifetime ${lifetime}`);
  assert.ok(!link.url.includes("documents/" + [...storage.objects.keys()][0].slice(10)) && !link.url.includes("Refinery"));
  const { expires, signature } = signed(link.url);
  const file = await readDownload(buyer, doc.documentId, expires, signature);
  assert.deepEqual([file.bytes.equals(PDF), file.contentType, /^document-[0-9a-f]{8}\.pdf$/.test(file.filename)], [true, "application/pdf", true]);
  assert.equal((await readDownload(organizer, doc.documentId, ...Object.values(signed((await requestDownload(organizer, doc.documentId)).url)) as [string, string])).filename, "Refinery X certificate.pdf");

  // A link is bound to its party and document, cannot be extended and expires.
  assert.equal(await code(readDownload(rival, doc.documentId, expires, signature)), "DOWNLOAD_LINK_INVALID");
  assert.equal(await code(readDownload(buyer, second.documentId, expires, signature)), "DOWNLOAD_LINK_INVALID");
  assert.equal(await code(readDownload(buyer, doc.documentId, String(Number(expires) + 600), signature)), "DOWNLOAD_LINK_INVALID");
  // The first character is replaced by one that is certainly another, so the altered signature never equals the real one.
  const altered = `${signature[0] === "A" ? "B" : "A"}${signature.slice(1)}`;
  assert.notEqual(altered, signature);
  assert.equal(await code(readDownload(buyer, doc.documentId, expires, altered)), "DOWNLOAD_LINK_INVALID");
  assert.equal(await code(readDownload(buyer, doc.documentId, expires, undefined)), "DOWNLOAD_LINK_INVALID");
  await setConfig({ "documents.download_url_ttl_seconds": 1 });
  const short = signed((await requestDownload(buyer, doc.documentId)).url);
  await new Promise((resolve) => setTimeout(resolve, 2100));
  assert.equal(await code(readDownload(buyer, doc.documentId, short.expires, short.signature)), "DOWNLOAD_LINK_EXPIRED");

  // Every authorized request left a row; refused ones left none. The log cannot be rewritten.
  assert.equal((await count("document_access_log")) - before, 3);
  const logged = await query<{ actor_type: string; actor_id: string }>("SELECT actor_type, actor_id FROM document_access_log ORDER BY occurred_at");
  assert.deepEqual(logged.map((l) => l.actor_id), [buyer.partyId, organizer.partyId, buyer.partyId]);
  await adminContent("reviewer-1", doc.documentId, "corr-1");
  assert.equal(await count("document_access_log WHERE actor_type = 'admin' AND actor_id = 'reviewer-1'"), 1);
  assert.match(await code(query("DELETE FROM document_access_log")), /append-only/);
  assert.equal(((await adminListDocuments(draft.opportunityId)).items[0] as Record<string, unknown>).filename, "Refinery X certificate.pdf");
});

test("download: bytes that are not the uploaded ones are served to nobody, also after a clean verdict", async () => {
  const storage = await fresh();
  const organizer = actor();
  const draft = await createDraft(organizer, draftInput());
  const stored = await uploadDocument(organizer, draft.opportunityId, "opportunity", pdf());
  assert.equal(await scanDocument(stored.documentId), "clean");
  const [key] = [...storage.objects.keys()];
  const uploaded = storage.objects.get(key)!;
  const own = async () => {
    const link = signed((await requestDownload(organizer, stored.documentId)).url);
    return readDownload(organizer, stored.documentId, link.expires, link.signature);
  };
  assert.ok((await own()).bytes.equals(uploaded));
  // Other content of the same length, and the same content with one byte more.
  for (const other of [Buffer.alloc(uploaded.length, 0x41), Buffer.concat([uploaded, Buffer.from("A")])]) {
    storage.objects.set(key, other);
    assert.equal(await code(own()), "DOCUMENT_CONTENT_UNAVAILABLE");
    assert.equal(await code(adminContent("reviewer-1", stored.documentId, "corr-1")), "DOCUMENT_CONTENT_UNAVAILABLE");
  }
  storage.objects.set(key, uploaded);
  assert.ok((await own()).bytes.equals(uploaded));
  assert.ok((await adminContent("reviewer-1", stored.documentId, "corr-1")).bytes.equals(uploaded));
});

test("participant evidence: only its uploader and Admin read it; compliance gates offers (D-148)", async () => {
  await fresh();
  const organizer = actor();
  const [buyer, rival] = [actor(), actor()];
  const category = await testCategory({
    attributes: [
      { key: "licensed", dataType: "boolean", labelFa: "دارای مجوز", labelEn: "Holds a licence", applicability: "participant_requirement", required: true },
      { key: "capacity", dataType: "decimal", labelFa: "ظرفیت", labelEn: "Capacity", applicability: "participant_requirement", minValue: "1" },
    ],
    documentRequirements: [{ key: "licence", labelFa: "مجوز", labelEn: "Licence", party: "participant", required: true }],
  });
  const draft = await createDraft(organizer, draftInput({ categoryId: category.categoryId }));
  assert.equal(await code(uploadDocument(buyer, draft.opportunityId, "offer", { ...pdf(), requirementKey: "licence" })), "NOT_FOUND");
  await submitDraft(organizer, draft.opportunityId, draft.rowVersion);
  await approveOpportunity(draft.opportunityId, "approver-1", null);
  assert.equal((await events("opportunity.published", draft.opportunityId))[0].participant_compliance_required, true);

  const start = await getCompliance(draft.opportunityId, buyer.partyId);
  assert.deepEqual([start.required, start.complete, start.requirements.length, start.documentRequirements.length], [true, false, 2, 1]);
  assert.equal(await code(getCompliance(draft.opportunityId, organizer.partyId)), "NOT_A_PARTICIPANT");
  assert.equal(await code(saveCompliance(buyer, draft.opportunityId, { capacity: "0.5" })), "DECLARATION_INVALID");
  assert.equal(await code(saveCompliance(buyer, draft.opportunityId, { unknown: true })), "DECLARATION_INVALID");
  assert.equal((await saveCompliance(buyer, draft.opportunityId, { licensed: true })).complete, false);

  assert.equal(await code(uploadDocument(buyer, draft.opportunityId, "offer", { ...pdf(), requirementKey: "other" })), "DOCUMENT_NOT_REQUESTED");
  assert.equal(await code(uploadDocument(organizer, draft.opportunityId, "offer", { ...pdf(), requirementKey: "licence" })), "NOT_A_PARTICIPANT");
  const evidence = await uploadDocument(buyer, draft.opportunityId, "offer", { ...pdf("Buyer Co licence.pdf"), requirementKey: "licence" });
  // Uploaded but not yet scanned: still incomplete, and no event has claimed otherwise.
  assert.equal((await getCompliance(draft.opportunityId, buyer.partyId)).complete, false);
  assert.equal((await events("opportunity.participant_compliance_changed", draft.opportunityId)).length, 0);
  assert.equal(await scanDocument(evidence.documentId), "clean");
  assert.equal((await getCompliance(draft.opportunityId, buyer.partyId)).complete, true);
  assert.deepEqual(await events("opportunity.participant_compliance_changed", draft.opportunityId),
    [{ opportunity_id: draft.opportunityId, party_id: buyer.partyId, complete: true }]);

  // A competitor and the organizer never see or fetch another participant's evidence.
  for (const other of [rival, organizer]) {
    assert.ok(!(await listDocuments(draft.opportunityId, other.partyId)).items.some((d) => d.documentId === evidence.documentId));
    assert.equal(await code(requestDownload(other, evidence.documentId)), "NOT_FOUND");
    assert.equal(await code(removeDocument(other, evidence.documentId)), "NOT_FOUND");
  }
  const own = signed((await requestDownload(buyer, evidence.documentId)).url);
  assert.equal(await code(readDownload(rival, evidence.documentId, own.expires, own.signature)), "DOWNLOAD_LINK_INVALID");
  assert.equal((await readDownload(buyer, evidence.documentId, own.expires, own.signature)).filename, "Buyer Co licence.pdf");
  assert.equal(await code(reviewDocument("reviewer-1", evidence.documentId, "approved", null)), "NOT_FOUND");
  // Participant evidence stays outside document review: not listed, not opened (D-191, D-192).
  assert.ok(!(await adminListDocuments(draft.opportunityId)).items.some((d) => d.documentId === evidence.documentId));
  assert.equal(await code(adminContent("reviewer-1", evidence.documentId, "corr-evidence")), "NOT_FOUND");
  // Nor in what `opportunity:review` reads: neither the file nor who sent it (D-191, D-192 item 4).
  const reviewed = JSON.stringify([await adminDetail(draft.opportunityId), await adminList({ limit: undefined, cursor: undefined, state: undefined, attention: undefined })]);
  assert.ok(reviewed.includes(draft.opportunityId));
  for (const hidden of [evidence.documentId, "Buyer Co licence.pdf", buyer.partyId, buyer.accountId]) assert.equal(reviewed.includes(hidden), false, hidden);
  assert.equal((await getCompliance(draft.opportunityId, rival.partyId)).complete, false);

  // Withdrawing a declaration or the document makes the participant incomplete again.
  assert.equal((await saveCompliance(buyer, draft.opportunityId, { licensed: false })).complete, false);
  assert.equal((await saveCompliance(buyer, draft.opportunityId, { licensed: true })).complete, true);
  await removeDocument(buyer, evidence.documentId);
  assert.equal((await getCompliance(draft.opportunityId, buyer.partyId)).complete, false);
  assert.deepEqual((await events("opportunity.participant_compliance_changed", draft.opportunityId)).map((e) => e.complete), [true, false, true, false]);
});

test("remainder opportunity links the parent's approved document versions; nothing is copied (D-148)", async () => {
  const storage = await fresh({ "remainder.start_delay_minutes": 30 });
  const organizer = actor();
  const buyer = actor();
  const draft = await createDraft(organizer, draftInput({ automaticExtensionEnabled: true }));
  const doc = await uploadDocument(organizer, draft.opportunityId, "opportunity", { ...pdf(), title: "Certificate" });
  await scanDocument(doc.documentId);
  await submitDraft(organizer, draft.opportunityId, draft.rowVersion);
  await reviewDocument("reviewer-1", doc.documentId, "approved", null);
  await approveOpportunity(draft.opportunityId, "approver-1", null);
  await onRemainderRequested(envelope("competition.remainder_requested", { opportunity_id: draft.opportunityId, remaining_quantity: "40" }));
  const childId = (await query<{ opportunity_id: string }>("SELECT opportunity_id FROM opportunity WHERE parent_opportunity_id = $1", [draft.opportunityId]))[0].opportunity_id;

  const rows = await query<{ document_id: string; inherited_from: string | null; review_status: string }>(
    "SELECT document_id, inherited_from, review_status FROM opportunity_document WHERE opportunity_id = $1", [childId],
  );
  assert.deepEqual(rows.map((r) => [r.inherited_from, r.review_status]), [[doc.documentId, "approved"]]);
  assert.equal(await count("document"), 1);
  assert.equal(storage.objects.size, 1);
  // Authorization applies to the remainder as to any published opportunity.
  const inherited = (await listDocuments(childId, buyer.partyId)).items[0];
  const link = signed((await requestDownload(buyer, inherited.documentId)).url);
  assert.ok((await readDownload(buyer, inherited.documentId, link.expires, link.signature)).bytes.equals(PDF));
  assert.equal(await code(removeDocument(organizer, inherited.documentId)), "NOT_EDITABLE");
});

test("clamd INSTREAM client: clean, infected and unreachable scanners", async () => {
  const received: Buffer[] = [];
  const server: Server = createServer((socket) => {
    const parts: Buffer[] = [];
    socket.on("data", (data) => {
      parts.push(data);
      const all = Buffer.concat(parts);
      if (all.subarray(-4).equals(Buffer.alloc(4))) {
        received.push(all);
        socket.end(all.includes("EICAR") ? "stream: Eicar-Test-Signature FOUND\0" : "stream: OK\0");
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  try {
    const scanner = clamdScanner("127.0.0.1", port, 2000);
    assert.deepEqual(await scanner.scan(PDF), { clean: true });
    assert.deepEqual(await scanner.scan(Buffer.from("%PDF-1.4 EICAR-STANDARD-ANTIVIRUS-TEST-FILE")), { clean: false });
    // Command, one length-prefixed chunk, terminating zero-length chunk.
    assert.equal(received[0].subarray(0, 10).toString("latin1"), "zINSTREAM\0");
    assert.equal(received[0].readUInt32BE(10), PDF.length);
    assert.equal(received[0].length, 10 + 4 + PDF.length + 4);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  assert.equal(await code(clamdScanner("127.0.0.1", port, 500).scan(PDF)), "Antivirus scanner is unreachable");
});
