import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "crypto";
import { attachmentType, type AttachmentType } from "@hamsu/shared";
import type { PoolClient } from "pg";
import { checkValues, type AttributeDefinition, type Problem } from "../catalog/attributes";
import { readConfig, CONFIG_KEYS, requireNumber } from "../infra/config";
import { getPool, query, withTransaction, type Db } from "../infra/db";
import { badRequest, conflict, forbidden, notFound, unavailable, unprocessable } from "../infra/errors";
import type { Actor } from "../infra/identity";
import { finishJob, scheduleJob, type Job } from "../infra/jobs";
import { enqueueEvent } from "../infra/outbox";
import {
  participantComplianceRequired, PUBLIC_STATES, type OpportunityRow, type SpecificationSnapshot,
} from "../opportunity/model";
import { loadOpportunity } from "../opportunity/store";
import { documentScanner } from "./scanner";
import { documentSecret, documentStorage } from "./storage";

/**
 * Opportunity and offer attachments (Decision D-148; D-086; architecture.md §6).
 *
 * A file is stored privately under a random key, quarantined until the antivirus port
 * reports it clean, and released only through a short-lived signed URL of this service
 * after an authorization check that is repeated when the URL is used. Every authorized
 * download request is logged. File names are data: they are never logged and never part
 * of a storage path.
 */

export const SCAN_JOB = "document_scan";
export type DocumentKind = "opportunity" | "offer";

const EXTENSIONS: Record<AttachmentType, string[]> = {
  "application/pdf": ["pdf"], "image/jpeg": ["jpg", "jpeg"], "image/png": ["png"],
};

/**
 * The type a file really is, decided from its signature. The declared content type and the
 * extension must both agree with it; a mismatch is refused, never corrected.
 */
export function verifiedContentType(bytes: Buffer, declaredType: string, filename: string): string | null {
  const found = attachmentType(bytes);
  if (!found) return null;
  const extension = filename.includes(".") ? filename.slice(filename.lastIndexOf(".") + 1).toLowerCase() : "";
  const declared = declaredType.split(";")[0].trim().toLowerCase();
  return declared === found && EXTENSIONS[found].includes(extension) ? found : null;
}

/** A display name with no path, control or bidi-override characters. */
export function cleanFilename(raw: string): string | null {
  const name = raw.normalize("NFC").replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "").replace(/^.*[\\/]/, "").trim();
  return name.length >= 1 && name.length <= 200 && !/^\.+$/.test(name) ? name : null;
}

type DocumentRow = {
  opportunity_document_id: string; opportunity_id: string; document_id: string; kind: DocumentKind;
  requirement_key: string | null; title: string | null; owner_party_id: string; review_status: "pending" | "approved" | "rejected";
  review_reason: string | null; reviewed_at: Date | null; inherited_from: string | null; removed_at: Date | null; created_at: Date;
  storage_key: string; original_filename: string; content_type: string; size_bytes: string; sha256: string;
  scan_status: "pending" | "clean" | "infected" | "failed"; scanned_at: Date | null;
};
const DOCUMENT_COLUMNS = `od.opportunity_document_id, od.opportunity_id, od.document_id, od.kind, od.requirement_key, od.title,
  od.owner_party_id, od.review_status, od.review_reason, od.reviewed_at, od.inherited_from, od.removed_at, od.created_at,
  d.storage_key, d.original_filename, d.content_type, d.size_bytes::text, d.sha256, d.scan_status, d.scanned_at`;
const FROM = "opportunity_document od JOIN document d USING (document_id)";

/** `full` is the uploader's and the Admin's view; other parties never see the file name. */
function documentView(row: DocumentRow, full: boolean) {
  return {
    documentId: row.opportunity_document_id,
    kind: row.kind,
    requirementKey: row.requirement_key,
    title: row.title,
    contentType: row.content_type,
    sizeBytes: Number(row.size_bytes),
    ...(full
      ? {
          filename: row.original_filename, scanStatus: row.scan_status, reviewStatus: row.review_status,
          reviewReason: row.review_reason, inherited: row.inherited_from !== null, uploadedAt: row.created_at.toISOString(),
        }
      : {}),
  };
}

async function loadDocument(db: Db, id: string, forUpdate = false): Promise<DocumentRow | null> {
  const rows = await query<DocumentRow>(
    `SELECT ${DOCUMENT_COLUMNS} FROM ${FROM} WHERE od.opportunity_document_id = $1${forUpdate ? " FOR UPDATE OF od" : ""}`,
    [id],
    db,
  );
  return rows[0] ?? null;
}

const OFFER_STATES = ["Published", "Active"];

export type Upload = { filename: string; declaredType: string; bytes: Buffer; requirementKey?: string | null; title?: string | null };

/**
 * Stores one file and puts it in quarantine. Organizers attach to their own draft;
 * participants attach compliance evidence to an opportunity that is open for offers.
 */
export async function uploadDocument(actor: Actor, opportunityId: string, kind: DocumentKind, upload: Upload) {
  const filename = cleanFilename(upload.filename) ?? (() => { throw badRequest("VALIDATION_FAILED", "A file name is required", { field: "filename" }); })();
  const requirementKey = upload.requirementKey || null;
  if (requirementKey !== null && !/^[a-z][a-z0-9_]{0,59}$/.test(requirementKey)) {
    throw badRequest("VALIDATION_FAILED", "Not a valid requirement key", { field: "requirementKey" });
  }
  const title = upload.title?.trim() || null;
  if (title && title.length > 200) throw badRequest("VALIDATION_FAILED", "The title is too long", { field: "title" });
  if (upload.bytes.length === 0) throw badRequest("VALIDATION_FAILED", "The file is empty", { field: "file" });
  const contentType = verifiedContentType(upload.bytes, upload.declaredType, filename);
  if (!contentType) {
    throw unprocessable("DOCUMENT_TYPE_NOT_ALLOWED", "Only PDF, JPG and PNG files whose content matches their type are accepted", { field: "file" });
  }
  const storage = documentStorage();
  // Nothing is taken in that could never leave quarantine.
  if (!documentScanner()) throw unavailable("DOCUMENT_STORAGE_UNAVAILABLE", "Files are not accepted without a virus scanner");

  return withTransaction(async (db) => {
    // The opportunity row serialises uploads, so the total-size limit cannot be passed by a race.
    const row = await loadOpportunity(db, opportunityId, true);
    const owner = row?.organizer_party_id === actor.partyId;
    if (!row || (!owner && !PUBLIC_STATES.includes(row.state))) throw notFound("Opportunity not found");
    if (kind === "opportunity") {
      if (!owner) throw notFound("Opportunity not found");
      if (row.state !== "Draft" || row.is_remainder) throw conflict("NOT_EDITABLE", "Documents are attached while the opportunity is a draft");
    } else {
      if (owner) throw forbidden("NOT_A_PARTICIPANT", "The organizer does not attach offer documents");
      if (!OFFER_STATES.includes(row.state)) throw conflict("NOT_OPEN_FOR_OFFERS", "This opportunity is not open for offers");
      const asked = row.specification_snapshot?.documentRequirements.some((d) => d.party === "participant" && d.key === requirementKey);
      if (!asked) throw unprocessable("DOCUMENT_NOT_REQUESTED", "This opportunity does not ask participants for this document", { field: "requirementKey" });
    }

    const maxFile = await requireNumber(CONFIG_KEYS.documentMaxFileBytes, db, 1);
    const maxTotal = await requireNumber(
      kind === "opportunity" ? CONFIG_KEYS.documentMaxTotalBytes : CONFIG_KEYS.documentMaxParticipantTotalBytes, db, 1,
    );
    if (upload.bytes.length > maxFile.value) {
      throw unprocessable("DOCUMENT_TOO_LARGE", "The file is larger than the permitted size", { field: "file", maxBytes: maxFile.value });
    }
    const used = await query<{ total: string }>(
      `SELECT coalesce(sum(d.size_bytes), 0)::text AS total FROM ${FROM}
        WHERE od.opportunity_id = $1 AND od.kind = $2 AND od.owner_party_id = $3 AND od.removed_at IS NULL`,
      [opportunityId, kind, actor.partyId],
      db,
    );
    if (Number(used[0].total) + upload.bytes.length > maxTotal.value) {
      throw unprocessable("DOCUMENT_TOTAL_TOO_LARGE", "The attachments together exceed the permitted total size", {
        field: "file", maxBytes: maxTotal.value,
      });
    }

    const documentId = randomUUID();
    const storageKey = `documents/${randomBytes(24).toString("hex")}`;
    await storage.put(storageKey, upload.bytes, contentType).catch(() => {
      throw unavailable("DOCUMENT_STORAGE_UNAVAILABLE", "Document storage is not available");
    });
    await query(
      `INSERT INTO document (document_id, storage_key, original_filename, content_type, size_bytes, sha256,
              uploaded_by_account_id, uploaded_by_party_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [documentId, storageKey, filename, contentType, upload.bytes.length, createHash("sha256").update(upload.bytes).digest("hex"),
        actor.accountId, actor.partyId],
      db,
    );
    const id = randomUUID();
    await query(
      `INSERT INTO opportunity_document (opportunity_document_id, opportunity_id, document_id, kind, requirement_key, title, owner_party_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [id, opportunityId, documentId, kind, requirementKey, title, actor.partyId],
      db,
    );
    await scheduleJob(db, { jobType: SCAN_JOB, aggregateId: documentId, runAt: new Date() });
    return documentView((await loadDocument(db, id))!, true);
  });
}

/** Detaches a document. The stored file and its record stay as evidence. */
export async function removeDocument(actor: Actor, opportunityDocumentId: string) {
  return withTransaction(async (db) => {
    const found = await loadDocument(db, opportunityDocumentId);
    if (!found || found.owner_party_id !== actor.partyId || found.removed_at) throw notFound("Document not found");
    const row = (await loadOpportunity(db, found.opportunity_id, true))!;
    if (found.kind === "opportunity" && row.state !== "Draft") {
      throw conflict("NOT_EDITABLE", "Documents of a submitted or published opportunity are not changed");
    }
    if (found.kind === "offer" && !OFFER_STATES.includes(row.state)) {
      throw conflict("NOT_OPEN_FOR_OFFERS", "This opportunity is not open for offers");
    }
    await query("UPDATE opportunity_document SET removed_at = clock_timestamp() WHERE opportunity_document_id = $1", [opportunityDocumentId], db);
    if (found.kind === "offer") await refreshCompliance(db, row, actor.partyId);
    return { removed: true };
  });
}

/** Whether `partyId` may read this document's content now. */
function partyMayRead(document: DocumentRow, opportunity: OpportunityRow, partyId: string | null): boolean {
  if (document.removed_at || document.scan_status !== "clean") return false;
  if (document.owner_party_id === partyId) return true;
  // Another participant's evidence is never readable by a party, the organizer included.
  if (document.kind === "offer") return false;
  return PUBLIC_STATES.includes(opportunity.state) && document.review_status === "approved";
}

/**
 * Documents of one opportunity as the viewer may see them: the organizer sees all of the
 * opportunity's own documents with their status; another party sees the released ones,
 * without file names, plus the evidence it uploaded itself.
 */
export async function listDocuments(opportunityId: string, viewerPartyId: string | null) {
  const db = getPool();
  const opportunity = await loadOpportunity(db, opportunityId);
  const owner = opportunity?.organizer_party_id === viewerPartyId;
  if (!opportunity || (!owner && !PUBLIC_STATES.includes(opportunity.state))) throw notFound("Opportunity not found");
  const rows = await query<DocumentRow>(
    `SELECT ${DOCUMENT_COLUMNS} FROM ${FROM} WHERE od.opportunity_id = $1 AND od.removed_at IS NULL ORDER BY od.created_at, od.opportunity_document_id`,
    [opportunityId],
    db,
  );
  return {
    items: rows
      .filter((r) => r.owner_party_id === viewerPartyId || partyMayRead(r, opportunity, viewerPartyId))
      .map((r) => documentView(r, r.owner_party_id === viewerPartyId)),
    // Decision D-156: the published limits in bytes (1024-based), so the form checks a file
    // against the same numbers as this service. A null value means it is not published.
    limits: {
      maxFileBytes: await publishedBytes(CONFIG_KEYS.documentMaxFileBytes),
      maxTotalBytes: await publishedBytes(owner ? CONFIG_KEYS.documentMaxTotalBytes : CONFIG_KEYS.documentMaxParticipantTotalBytes),
    },
  };
}

async function publishedBytes(key: string): Promise<number | null> {
  const n = Number((await readConfig<unknown>(key))?.value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function signingKey(): Buffer {
  const key = documentSecret("DOCUMENT_URL_SIGNING_KEY");
  if (key.length < 32) throw unavailable("DOCUMENT_STORAGE_UNAVAILABLE", "Document downloads are not available");
  return Buffer.from(key, "utf8");
}
const sign = (id: string, partyId: string, expires: number) =>
  createHmac("sha256", signingKey()).update(`${id}|${partyId}|${expires}`).digest("base64url");

async function logAccess(db: Db, id: string, actorType: "party" | "admin", actorId: string, correlationId: string | null, expires: Date | null) {
  await query(
    `INSERT INTO document_access_log (access_id, opportunity_document_id, actor_type, actor_id, correlation_id, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [randomUUID(), id, actorType, actorId, correlationId, expires],
    db,
  );
}

/**
 * Issues a download URL for an authorized party. The URL is bound to that party and to the
 * document, and expires after the configured lifetime (five minutes by default policy).
 */
export async function requestDownload(actor: Actor, opportunityDocumentId: string) {
  const db = getPool();
  const document = await loadDocument(db, opportunityDocumentId);
  const opportunity = document ? await loadOpportunity(db, document.opportunity_id) : null;
  if (!document || !opportunity) throw notFound("Document not found");
  if (document.owner_party_id === actor.partyId && !document.removed_at && document.scan_status !== "clean") {
    throw conflict("DOCUMENT_QUARANTINED", "This file has not passed the security scan");
  }
  if (!partyMayRead(document, opportunity, actor.partyId)) throw notFound("Document not found");
  const ttl = await requireNumber(CONFIG_KEYS.documentUrlTtlSeconds, db, 1);
  const expires = Math.floor(Date.now() / 1000) + Math.floor(ttl.value);
  const signature = sign(opportunityDocumentId, actor.partyId, expires);
  await logAccess(db, opportunityDocumentId, "party", actor.partyId, actor.correlationId, new Date(expires * 1000));
  return {
    url: `/api/v1/opportunities/documents/${opportunityDocumentId}/content?expires=${expires}&signature=${signature}`,
    expiresAt: new Date(expires * 1000).toISOString(),
  };
}

export type Content = { bytes: Buffer; contentType: string; filename: string };

const EXTENSION: Record<string, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" };

async function content(document: DocumentRow, withName: boolean): Promise<Content> {
  const bytes = await documentStorage().get(document.storage_key).catch(() => {
    throw unavailable("DOCUMENT_STORAGE_UNAVAILABLE", "Document storage is not available");
  });
  // The verdict was given for the uploaded bytes. Other bytes under the key were never scanned, so they are never served.
  if (bytes.length !== Number(document.size_bytes) || createHash("sha256").update(bytes).digest("hex") !== document.sha256) {
    console.error(JSON.stringify({ service: process.env.SERVICE_NAME, event: "document_content_mismatch", documentId: document.document_id }));
    throw unavailable("DOCUMENT_CONTENT_UNAVAILABLE", "This file cannot be served");
  }
  return {
    bytes,
    contentType: document.content_type,
    // Parties other than the uploader get a neutral name: the original can identify the organizer.
    filename: withName ? document.original_filename : `document-${document.opportunity_document_id.slice(0, 8)}.${EXTENSION[document.content_type]}`,
  };
}

/** Serves a signed URL. The signature, the expiry and the authorization are all checked again. */
export async function readDownload(actor: Actor, opportunityDocumentId: string, expiresRaw: unknown, signatureRaw: unknown): Promise<Content> {
  const expires = Number(expiresRaw);
  const signature = typeof signatureRaw === "string" ? signatureRaw : "";
  const expected = Buffer.from(Number.isInteger(expires) ? sign(opportunityDocumentId, actor.partyId, expires) : "", "utf8");
  const given = Buffer.from(signature, "utf8");
  if (expected.length === 0 || expected.length !== given.length || !timingSafeEqual(expected, given)) {
    throw forbidden("DOWNLOAD_LINK_INVALID", "This download link is not valid");
  }
  if (expires * 1000 < Date.now()) throw forbidden("DOWNLOAD_LINK_EXPIRED", "This download link has expired");
  const db = getPool();
  const document = await loadDocument(db, opportunityDocumentId);
  const opportunity = document ? await loadOpportunity(db, document.opportunity_id) : null;
  if (!document || !opportunity || !partyMayRead(document, opportunity, actor.partyId)) throw notFound("Document not found");
  return content(document, document.owner_party_id === actor.partyId);
}

// ----------------------------------------------------------------------------- scanning

/**
 * Scan job. `clean` and `infected` are final. Without a scanner, when it fails, or when the stored
 * bytes are not the uploaded ones, the document stays quarantined and the job is retried: nothing
 * is ever released unscanned.
 */
export async function runDocumentScan(job: Job, workerId: string): Promise<void> {
  const documentId = job.aggregateId!;
  const rows = await query<{ storage_key: string; scan_status: string; sha256: string; size_bytes: string }>(
    "SELECT storage_key, scan_status, sha256, size_bytes FROM document WHERE document_id = $1",
    [documentId],
  );
  const pendingScan = rows[0] && (rows[0].scan_status === "pending" || rows[0].scan_status === "failed");
  let verdict: "clean" | "infected" | null = null;
  if (pendingScan) {
    try {
      const scanner = documentScanner();
      if (!scanner) throw new Error("No antivirus scanner is configured");
      const bytes = await documentStorage().get(rows[0].storage_key);
      // A verdict counts only for the bytes that were uploaded: anything else under this key is not
      // judged at all, so it can become neither clean nor infected and stays in quarantine.
      if (bytes.length !== Number(rows[0].size_bytes) || createHash("sha256").update(bytes).digest("hex") !== rows[0].sha256) {
        throw new Error("The stored file is not the uploaded one");
      }
      verdict = (await scanner.scan(bytes)).clean ? "clean" : "infected";
    } catch (err) {
      await query(
        "UPDATE document SET scan_status = 'failed', scan_attempts = scan_attempts + 1 WHERE document_id = $1 AND scan_status IN ('pending', 'failed')",
        [documentId],
      );
      throw err;
    }
  }
  await withTransaction(async (db) => {
    if (verdict) {
      await query(
        `UPDATE document SET scan_status = $2, scan_attempts = scan_attempts + 1, scanned_at = clock_timestamp()
          WHERE document_id = $1 AND scan_status IN ('pending', 'failed')`,
        [documentId, verdict],
        db,
      );
      const offers = await query<{ opportunity_id: string; owner_party_id: string }>(
        "SELECT opportunity_id, owner_party_id FROM opportunity_document WHERE document_id = $1 AND kind = 'offer' AND removed_at IS NULL",
        [documentId],
        db,
      );
      for (const offer of offers) {
        const opportunity = await loadOpportunity(db, offer.opportunity_id, true);
        if (opportunity) await refreshCompliance(db, opportunity, offer.owner_party_id);
      }
    }
    await finishJob(db, job, workerId);
  });
}

// ----------------------------------------------------------------------------- submission, review, remainder

/**
 * Document checks at submission: every required organizer document is attached, every
 * attached document has passed the scan, and each `document_reference` value points to one
 * of them. Content review by a person is a separate, later step.
 */
export async function documentProblems(db: PoolClient, row: OpportunityRow, snapshot: SpecificationSnapshot): Promise<Problem[]> {
  const problems: Problem[] = [];
  const attached = await query<DocumentRow>(
    `SELECT ${DOCUMENT_COLUMNS} FROM ${FROM} WHERE od.opportunity_id = $1 AND od.kind = 'opportunity' AND od.removed_at IS NULL`,
    [row.opportunity_id],
    db,
  );
  for (const document of attached) {
    if (document.scan_status !== "clean") {
      problems.push({
        field: `documents.${document.opportunity_document_id}`,
        code: document.scan_status === "infected" ? "DOCUMENT_INFECTED" : "DOCUMENT_SCAN_PENDING",
      });
    }
  }
  for (const requirement of snapshot.documentRequirements) {
    if (requirement.party === "organizer" && requirement.required && !attached.some((d) => d.requirement_key === requirement.key)) {
      problems.push({ field: `documents.${requirement.key}`, code: "REQUIRED" });
    }
  }
  for (const attribute of snapshot.attributes) {
    if (attribute.dataType === "document_reference" && !attached.some((d) => d.opportunity_document_id === attribute.value)) {
      problems.push({ field: `specifications.${attribute.key}`, code: "DOCUMENT_NOT_ATTACHED" });
    }
  }
  return problems;
}

/** Documents that still block publication: not yet reviewed, or rejected, by an Admin reviewer. */
export async function unapprovedDocumentCount(db: PoolClient, opportunityId: string): Promise<number> {
  const rows = await query<{ n: string }>(
    `SELECT count(*)::text AS n FROM opportunity_document
      WHERE opportunity_id = $1 AND kind = 'opportunity' AND removed_at IS NULL AND review_status <> 'approved'`,
    [opportunityId],
    db,
  );
  return Number(rows[0].n);
}

/** A new approval round reviews the documents again: a returned draft may have changed around them. */
export async function resetDocumentReviews(db: PoolClient, opportunityId: string): Promise<void> {
  await query(
    `UPDATE opportunity_document SET review_status = 'pending', review_reason = NULL, reviewed_by = NULL, reviewed_at = NULL
      WHERE opportunity_id = $1 AND kind = 'opportunity' AND removed_at IS NULL AND review_status <> 'pending'`,
    [opportunityId],
    db,
  );
}

/**
 * A remainder opportunity carries the parent's approved documents: the same immutable
 * stored versions, linked again, never copied or re-uploaded (Decisions D-010, D-148).
 */
export async function inheritDocuments(db: PoolClient, parentId: string, childId: string): Promise<void> {
  await query(
    `INSERT INTO opportunity_document
       (opportunity_document_id, opportunity_id, document_id, kind, requirement_key, title, owner_party_id,
        review_status, review_reason, reviewed_by, reviewed_at, inherited_from)
     SELECT gen_random_uuid(), $2, document_id, kind, requirement_key, title, owner_party_id,
            review_status, review_reason, reviewed_by, reviewed_at, opportunity_document_id
       FROM opportunity_document
      WHERE opportunity_id = $1 AND kind = 'opportunity' AND removed_at IS NULL AND review_status = 'approved'`,
    [parentId, childId],
    db,
  );
}

// ----------------------------------------------------------------------------- Admin

/** The organizer's documents only. Participant evidence is never part of document review (Decisions D-191, D-192). */
export async function adminListDocuments(opportunityId: string) {
  const rows = await query<DocumentRow>(
    `SELECT ${DOCUMENT_COLUMNS} FROM ${FROM} WHERE od.opportunity_id = $1 AND od.kind = 'opportunity' AND od.removed_at IS NULL ORDER BY od.created_at`,
    [opportunityId],
  );
  return { items: rows.map((r) => ({ ...documentView(r, true), ownerPartyId: r.owner_party_id })) };
}

/**
 * Human content review of an organizer document while the opportunity awaits approval:
 * the reviewer checks that it does not identify the organizer (Decision D-113). It never
 * replaces the scan, and a document that is not clean cannot be approved.
 */
export async function reviewDocument(operatorId: string, opportunityDocumentId: string, decision: unknown, reasonInput: unknown) {
  if (decision !== "approved" && decision !== "rejected") throw badRequest("VALIDATION_FAILED", "decision must be approved or rejected", { field: "decision" });
  const reason = typeof reasonInput === "string" ? reasonInput.trim() : "";
  if (decision === "rejected" && !reason) throw badRequest("VALIDATION_FAILED", "A reason is required to reject a document", { field: "reason" });
  if (reason.length > 2000) throw badRequest("VALIDATION_FAILED", "reason is too long", { field: "reason" });
  return withTransaction(async (db) => {
    const document = await loadDocument(db, opportunityDocumentId, true);
    if (!document || document.removed_at || document.kind !== "opportunity") throw notFound("Document not found");
    const opportunity = (await loadOpportunity(db, document.opportunity_id, true))!;
    if (opportunity.state !== "Pending approval") throw conflict("NOT_PENDING_APPROVAL", "Documents are reviewed while the opportunity awaits approval");
    if (decision === "approved" && document.scan_status !== "clean") throw conflict("DOCUMENT_QUARANTINED", "This file has not passed the security scan");
    await query(
      `UPDATE opportunity_document SET review_status = $2, review_reason = $3, reviewed_by = $4, reviewed_at = clock_timestamp()
        WHERE opportunity_document_id = $1`,
      [opportunityDocumentId, decision, reason || null, operatorId],
      db,
    );
    return { ...documentView((await loadDocument(db, opportunityDocumentId))!, true), ownerPartyId: document.owner_party_id };
  });
}

/** Content of an organizer document for an Admin reviewer; anything else is not found. Logged like every other access; quarantined files are not served. */
export async function adminContent(operatorId: string, opportunityDocumentId: string, correlationId: string | null): Promise<Content> {
  const db = getPool();
  const document = await loadDocument(db, opportunityDocumentId);
  if (!document || document.removed_at || document.kind !== "opportunity") throw notFound("Document not found");
  if (document.scan_status !== "clean") throw conflict("DOCUMENT_QUARANTINED", "This file has not passed the security scan");
  await logAccess(db, opportunityDocumentId, "admin", operatorId, correlationId, null);
  return content(document, true);
}

// ----------------------------------------------------------------------------- participant compliance

const asDefinitions = (snapshot: SpecificationSnapshot): AttributeDefinition[] =>
  snapshot.participantRequirements.map((a, i) => ({
    key: a.key, dataType: a.dataType as AttributeDefinition["dataType"], labelFa: a.labelFa, labelEn: a.labelEn, helpFa: a.helpFa,
    helpEn: a.helpEn, unitLabel: a.unitLabel, required: a.required, minValue: a.minValue, maxValue: a.maxValue, maxLength: a.maxLength,
    options: a.options, displayOrder: i, applicability: "participant_requirement", visibility: "public",
  }));

/**
 * Recomputes whether a participant meets the bound participant requirements, and tells
 * competition-service when the answer changes. Complete means every required declaration
 * is given and every required document is attached and clean.
 */
export async function refreshCompliance(db: PoolClient, opportunity: OpportunityRow, partyId: string): Promise<boolean> {
  const snapshot = opportunity.specification_snapshot;
  if (!snapshot) return false;
  const before = await query<{ declared: Record<string, unknown>; complete: boolean }>(
    "SELECT declared, complete FROM participant_compliance WHERE opportunity_id = $1 AND party_id = $2 FOR UPDATE",
    [opportunity.opportunity_id, partyId],
    db,
  );
  const declared = before[0]?.declared ?? {};
  const checked = checkValues(asDefinitions(snapshot), declared, { applicability: "participant_requirement", complete: true, prefix: "declared" });
  const clean = await query<{ requirement_key: string }>(
    `SELECT DISTINCT od.requirement_key FROM ${FROM}
      WHERE od.opportunity_id = $1 AND od.kind = 'offer' AND od.owner_party_id = $2 AND od.removed_at IS NULL AND d.scan_status = 'clean'`,
    [opportunity.opportunity_id, partyId],
    db,
  );
  const documentsComplete = snapshot.documentRequirements
    .filter((d) => d.party === "participant" && d.required)
    .every((d) => clean.some((c) => c.requirement_key === d.key));
  const complete = checked.problems.length === 0 && documentsComplete;
  await query(
    `INSERT INTO participant_compliance (opportunity_id, party_id, declared, complete) VALUES ($1, $2, $3::jsonb, $4)
     ON CONFLICT (opportunity_id, party_id) DO UPDATE SET complete = EXCLUDED.complete, updated_at = clock_timestamp()`,
    [opportunity.opportunity_id, partyId, JSON.stringify(declared), complete],
    db,
  );
  if ((before[0]?.complete ?? false) !== complete) {
    await enqueueEvent(db, {
      eventType: "opportunity.participant_compliance_changed",
      aggregateId: opportunity.opportunity_id,
      actorId: "system",
      correlationId: null,
      payload: { opportunity_id: opportunity.opportunity_id, party_id: partyId, complete },
    });
  }
  return complete;
}

async function participantOpportunity(db: Db, opportunityId: string, partyId: string | null, forUpdate: boolean): Promise<OpportunityRow> {
  const row = await loadOpportunity(db, opportunityId, forUpdate);
  if (!row || !PUBLIC_STATES.includes(row.state)) throw notFound("Opportunity not found");
  if (row.organizer_party_id === partyId) throw forbidden("NOT_A_PARTICIPANT", "The organizer does not declare participant compliance");
  return row;
}

/** The participant's own declarations and documents against what the opportunity asks for. */
export async function getCompliance(opportunityId: string, partyId: string | null) {
  const db = getPool();
  const row = await participantOpportunity(db, opportunityId, partyId, false);
  const saved = await query<{ declared: Record<string, unknown>; complete: boolean }>(
    "SELECT declared, complete FROM participant_compliance WHERE opportunity_id = $1 AND party_id = $2",
    [opportunityId, partyId],
    db,
  );
  const required = participantComplianceRequired(row.specification_snapshot);
  return {
    required,
    complete: required ? saved[0]?.complete ?? false : true,
    declared: saved[0]?.declared ?? {},
    requirements: row.specification_snapshot?.participantRequirements ?? [],
    documentRequirements: (row.specification_snapshot?.documentRequirements ?? []).filter((d) => d.party === "participant"),
  };
}

export async function saveCompliance(actor: Actor, opportunityId: string, input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw badRequest("VALIDATION_FAILED", "declared must be an object", { field: "declared" });
  await withTransaction(async (db) => {
    const row = await participantOpportunity(db, opportunityId, actor.partyId, true);
    if (!OFFER_STATES.includes(row.state)) throw conflict("NOT_OPEN_FOR_OFFERS", "This opportunity is not open for offers");
    if (!row.specification_snapshot) throw unprocessable("NOTHING_REQUESTED", "This opportunity asks participants for nothing");
    const checked = checkValues(asDefinitions(row.specification_snapshot), input as Record<string, unknown>, {
      applicability: "participant_requirement", complete: false, prefix: "declared",
    });
    if (checked.problems.length > 0) throw unprocessable("DECLARATION_INVALID", "Some declarations are not valid", { problems: checked.problems });
    await query(
      `INSERT INTO participant_compliance (opportunity_id, party_id, declared) VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (opportunity_id, party_id) DO UPDATE SET declared = EXCLUDED.declared, updated_at = clock_timestamp()`,
      [opportunityId, actor.partyId, JSON.stringify(checked.values)],
      db,
    );
    await refreshCompliance(db, row, actor.partyId);
  });
  return getCompliance(opportunityId, actor.partyId);
}
