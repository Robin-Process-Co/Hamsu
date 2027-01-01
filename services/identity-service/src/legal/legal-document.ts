import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";
import { approvesAlone } from "../approval-mode";
import { query, queryOn, withTransaction } from "../db";
import { IDENTITY_CONSENT_KINDS, type IdentityConsentKind } from "./identity-consent";
import { LEGAL_TEXT_IN_FORCE, LEGAL_TEXT_KINDS, TEST_TEXT_IN_FORCE, testTextsOpen, type LegalText, type LegalTextKind } from "./legal-text";

/**
 * Writing and publishing the terms, the privacy policy and the consent texts (D-347). Several people may write a draft;
 * somebody who wrote none of it publishes it, or the Super Admin alone while that is the setting (D-352), with a
 * reference to the owner's approval and to the legal review.
 */
const TEST_TEXT_KINDS = ["test_privacy", "test_terms"] as const;
export const LEGAL_DOCUMENT_KINDS = [...LEGAL_TEXT_KINDS, ...IDENTITY_CONSENT_KINDS, ...TEST_TEXT_KINDS] as const;
export type LegalDocumentKind = (typeof LEGAL_DOCUMENT_KINDS)[number];
type ConsentText = { textFa: string; textEn: string; checkboxFa: string; checkboxEn: string };
export type LegalDocumentContent = LegalText["sections"] | ConsentText;
export type DraftInput = {
  kind: LegalDocumentKind;
  /** The draft that was edited; absent when there is no open draft. Revision numbers start again with each draft. */
  draftId?: string;
  /** The revision that was edited; 0 when there is no open draft. */
  baseRevision: number;
  content: unknown;
  validFrom: string | null;
  requiresAcceptance: boolean;
  changeNote: string;
};

type DraftRow = { draft_id: string; kind: LegalDocumentKind; status: "draft" | "submitted" | "returned" | "published"; revision: number };
type RevisionRow = {
  revision: number; content: LegalDocumentContent; valid_from: string | null; requires_acceptance: boolean; change_note: string;
  written_by: string; written_at: Date;
};

const MAX_CONTENT = 200_000;
const TODAY = "(NOW() AT TIME ZONE 'Asia/Tehran')::date";
const CONSENT_FIELDS = ["textFa", "textEn", "checkboxFa", "checkboxEn"] as const;
const isConsent = (kind: LegalDocumentKind): kind is IdentityConsentKind => (IDENTITY_CONSENT_KINDS as readonly string[]).includes(kind);

/** Texts of the test on Test/Stage (D-362 item 3): written and published the same way, kept in a table of their own. */
const isTest = (kind: LegalDocumentKind): boolean => (TEST_TEXT_KINDS as readonly string[]).includes(kind);
const tableOf = (kind: LegalDocumentKind) =>
  isConsent(kind) ? "identity_consent_version" : isTest(kind) ? "test_legal_text_version" : "legal_text_version";
/** The kind as that table names it. */
const storedKind = (kind: LegalDocumentKind) => kind.replace(/^test_/, "");
const requireOpen = (kind: LegalDocumentKind): void => {
  if (isTest(kind) && !testTextsOpen()) throw conflict("TEST_TEXTS_CLOSED", "Test texts exist on Test/Stage only");
};

const conflict = (code: string, message: string) => new ConflictException({ code, message });
const invalid = (field: string) => new BadRequestException({ code: "VALIDATION", message: "The value is invalid", field });
const missing = () => new NotFoundException({ code: "LEGAL_DOCUMENT_NOT_FOUND", message: "There is no such draft or version" });
const changed = () => conflict("DRAFT_CHANGED", "The draft has changed. Load it again.");

function words(value: unknown, field: string): string {
  if (typeof value !== "string") throw invalid(field);
  const text = value.normalize("NFC").replace(/\r\n?/g, "\n").replace(/\t/g, " ").trim();
  // Line breaks only; a tab of a pasted text is a space, and other control characters are refused.
  if (/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/.test(text)) throw invalid(field);
  return text;
}

function only(value: unknown, keys: readonly string[], field: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid(field);
  if (Object.keys(value).sort().join() !== [...keys].sort().join()) throw invalid(field);
  return value as Record<string, unknown>;
}

/** The shape is checked with every save. A draft may still have empty places. */
export function readContent(kind: LegalDocumentKind, value: unknown): LegalDocumentContent {
  let content: LegalDocumentContent;
  if (isConsent(kind)) {
    const given = only(value, CONSENT_FIELDS, "content");
    content = Object.fromEntries(CONSENT_FIELDS.map((name) => [name, words(given[name], `content.${name}`)])) as ConsentText;
  } else {
    const given = only(value, ["fa", "en"], "content");
    const language = (name: "fa" | "en") => {
      const sections = given[name];
      if (!Array.isArray(sections)) throw invalid(`content.${name}`);
      return sections.map((entry, at) => {
        const field = `content.${name}.${at}`;
        const section = only(entry, ["title", "paragraphs"], field);
        if (!Array.isArray(section.paragraphs)) throw invalid(field);
        return { title: words(section.title, field), paragraphs: section.paragraphs.map((paragraph) => words(paragraph, field)) };
      });
    };
    content = { fa: language("fa"), en: language("en") };
  }
  if (JSON.stringify(content).length > MAX_CONTENT) throw invalid("content");
  return content;
}

/** Before it is submitted: both languages, and nothing left empty. */
function isComplete(content: LegalDocumentContent): boolean {
  if ("textFa" in content) return CONSENT_FIELDS.every((name) => content[name] !== "");
  return [content.fa, content.en].every((sections) => sections.length > 0
    && sections.every((section) => section.title !== "" && section.paragraphs.length > 0 && section.paragraphs.every((paragraph) => paragraph !== "")));
}

function readDate(value: string | null): string | null {
  if (value === null) return null;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw invalid("validFrom");
  return value;
}

const REVISION = `SELECT revision, content, to_char(valid_from, 'YYYY-MM-DD') AS valid_from, requires_acceptance, change_note, written_by, written_at
  FROM legal_document_revision WHERE draft_id = $1`;

async function held(client: PoolClient, draftId: string, revision: number): Promise<DraftRow> {
  const { rows } = await client.query<DraftRow>(`SELECT draft_id, kind, status, revision FROM legal_document_draft WHERE draft_id = $1 FOR UPDATE`, [draftId]);
  if (!rows[0]) throw missing();
  if (rows[0].revision !== revision) throw changed();
  return rows[0];
}

/** Everybody who wrote a part of the draft or submitted it. */
async function authorsOf(draftId: string, on: typeof query = query): Promise<string[]> {
  const { rows } = await on<{ id: string }>(
    `SELECT written_by AS id FROM legal_document_revision WHERE draft_id = $1
     UNION SELECT operator_id FROM legal_document_event WHERE draft_id = $1 AND action = 'submitted'`, [draftId]);
  return rows.map((row) => row.id);
}

/** Saves a new revision. A submitted draft becomes a draft again, so what is approved is always what was submitted. */
export async function saveDraft(operatorId: string, input: DraftInput): Promise<{ draftId: string; revision: number; status: "draft" }> {
  requireOpen(input.kind);
  const content = readContent(input.kind, input.content);
  const validFrom = readDate(input.validFrom);
  const note = words(input.changeNote, "changeNote");
  if (!note || note.length > 1000) throw invalid("changeNote");
  // Every new consent text asks again (V26); there is no wording correction that keeps the earlier acceptances.
  if (isConsent(input.kind) && !input.requiresAcceptance) throw invalid("requiresAcceptance");
  return withTransaction(async (client) => {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('legal_document_draft'), hashtext($1))`, [input.kind]);
    const { rows: [open] } = await client.query<DraftRow>(
      `SELECT draft_id, kind, status, revision FROM legal_document_draft WHERE kind = $1 AND status <> 'published' FOR UPDATE`, [input.kind]);
    if ((open?.revision ?? 0) !== input.baseRevision || open?.draft_id !== input.draftId) throw changed();
    const revision = input.baseRevision + 1;
    const { rows: [draft] } = open
      ? await client.query<{ draft_id: string }>(
        `UPDATE legal_document_draft SET status = 'draft', revision = $2, updated_at = NOW() WHERE draft_id = $1 RETURNING draft_id`, [open.draft_id, revision])
      : await client.query<{ draft_id: string }>(
        `INSERT INTO legal_document_draft (kind, status, revision) VALUES ($1, 'draft', $2) RETURNING draft_id`, [input.kind, revision]);
    await client.query(
      `INSERT INTO legal_document_revision (draft_id, revision, content, valid_from, requires_acceptance, change_note, written_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [draft.draft_id, revision, JSON.stringify(content), validFrom, input.requiresAcceptance, note, operatorId]);
    return { draftId: draft.draft_id, revision, status: "draft" as const };
  });
}

async function move(client: PoolClient, draft: DraftRow, status: DraftRow["status"], operatorId: string, action: "submitted" | "returned" | "published",
  told: { reason?: string; approvalReference?: string; legalReviewReference?: string; versionNumber?: number; soleApproval?: boolean } = {}) {
  await client.query(
    `INSERT INTO legal_document_event (draft_id, revision, action, operator_id, reason, approval_reference, legal_review_reference, version_number, sole_approval)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [draft.draft_id, draft.revision, action, operatorId, told.reason ?? null, told.approvalReference ?? null, told.legalReviewReference ?? null,
      told.versionNumber ?? null, told.soleApproval ?? false]);
  await client.query(`UPDATE legal_document_draft SET status = $2, updated_at = NOW() WHERE draft_id = $1`, [draft.draft_id, status]);
}

/** The checks that submitting and publishing share; days may have passed between the two. */
async function assertPublishable(client: PoolClient, draft: DraftRow): Promise<RevisionRow & { valid_from: string }> {
  requireOpen(draft.kind);
  const { rows: [text] } = await client.query<RevisionRow>(`${REVISION} AND revision = $2`, [draft.draft_id, draft.revision]);
  if (!text.valid_from || !isComplete(text.content)) {
    throw conflict("DRAFT_INCOMPLETE", "Both languages and the first day are needed, with nothing left empty");
  }
  if (isTest(draft.kind) && !("textFa" in text.content) && !(text.content.fa[0].title.startsWith("[آزمایشی]") && text.content.en[0].title.startsWith("[TEST]"))) {
    throw conflict("TEST_LABEL_MISSING", "The first title of a test text begins with [آزمایشی] in Persian and [TEST] in English");
  }
  const { rows: [{ passed }] } = await client.query<{ passed: boolean }>(`SELECT $1::date < ${TODAY} AS passed`, [text.valid_from]);
  if (passed) throw conflict("VALID_FROM_PASSED", "The first day has passed. Choose today or a later day.");
  const newest = isConsent(draft.kind)
    ? `SELECT to_char(effective_at AT TIME ZONE 'Asia/Tehran', 'YYYY-MM-DD') AS day FROM identity_consent_version WHERE kind = $1 ORDER BY version_number DESC LIMIT 1`
    : `SELECT to_char(valid_from, 'YYYY-MM-DD') AS day FROM ${tableOf(draft.kind)} WHERE kind = $1 ORDER BY version_number DESC LIMIT 1`;
  const { rows: [earlier] } = await client.query<{ day: string }>(newest, [storedKind(draft.kind)]);
  if (earlier && text.valid_from < earlier.day) {
    throw conflict("VALID_FROM_TOO_EARLY", "A published version starts later than this one. Choose that day or a later one.");
  }
  if (!earlier && !text.requires_acceptance) {
    throw conflict("FIRST_VERSION_ASKS_EVERYBODY", "The first version of a text has to be accepted by everybody");
  }
  return { ...text, valid_from: text.valid_from };
}

export async function submitDraft(operatorId: string, input: { draftId: string; revision: number }) {
  return withTransaction(async (client) => {
    const draft = await held(client, input.draftId, input.revision);
    if (draft.status !== "draft") throw conflict("DRAFT_NOT_OPEN", "Only an open draft is submitted");
    await assertPublishable(client, draft);
    await move(client, draft, "submitted", operatorId, "submitted");
    return { draftId: draft.draft_id, revision: draft.revision, status: "submitted" as const };
  });
}

export async function returnDraft(operatorId: string, input: { draftId: string; revision: number; reason: string }) {
  const reason = words(input.reason, "reason");
  if (!reason) throw invalid("reason");
  return withTransaction(async (client) => {
    const draft = await held(client, input.draftId, input.revision);
    requireOpen(draft.kind);
    if (draft.status !== "submitted") throw conflict("DRAFT_NOT_SUBMITTED", "Only a submitted draft is returned");
    await move(client, draft, "returned", operatorId, "returned", { reason });
    return { draftId: draft.draft_id, revision: draft.revision, status: "returned" as const };
  });
}

/** Copies the submitted revision to the published versions, in one transaction with its record. */
export async function publishDraft(operatorId: string, input: { draftId: string; revision: number; approvalReference: string; legalReviewReference: string }, superAdmin = false) {
  const approvalReference = words(input.approvalReference, "approvalReference");
  const legalReviewReference = words(input.legalReviewReference, "legalReviewReference");
  if (!approvalReference) throw invalid("approvalReference");
  if (!legalReviewReference) throw invalid("legalReviewReference");
  return withTransaction(async (client) => {
    const draft = await held(client, input.draftId, input.revision);
    // Both test texts open registration on Stage, also again after it was ended.
    if (isTest(draft.kind) && !superAdmin) {
      throw new ForbiddenException({ code: "SUPER_ADMIN_ONLY", message: "Only the Super Admin publishes a test text" });
    }
    if (draft.status !== "submitted") throw conflict("DRAFT_NOT_SUBMITTED", "Only a submitted draft is published");
    const own = (await authorsOf(draft.draft_id, queryOn(client))).includes(operatorId);
    if (own && !(await approvesAlone(client, "legal_text", superAdmin))) {
      throw conflict("SECOND_PERSON_REQUIRED", "Somebody who neither wrote nor submitted this draft has to publish it");
    }
    const text = await assertPublishable(client, draft);
    const table = tableOf(draft.kind);
    const { rows: [{ number }] } = await client.query<{ number: number }>(
      `SELECT COALESCE(max(version_number), 0) + 1 AS number FROM ${table} WHERE kind = $1`, [storedKind(draft.kind)]);
    if ("textFa" in text.content) {
      // The policy that is in force on the first day of the text. One that starts later needs a new text of its own.
      const { rows: [privacy] } = await client.query<{ id: string }>(
        `SELECT legal_text_version_id AS id FROM legal_text_version WHERE kind = 'privacy' AND valid_from <= $1::date ORDER BY version_number DESC LIMIT 1`,
        [text.valid_from]);
      if (!privacy) throw conflict("PRIVACY_NOT_PUBLISHED", "No published privacy policy is in force on the first day of this text");
      await client.query(
        `INSERT INTO identity_consent_version (kind, version_number, text_fa, text_en, checkbox_fa, checkbox_en, privacy_version_id, effective_at, published_by, approval_reference)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::date::timestamp AT TIME ZONE 'Asia/Tehran',$9,$10)`,
        [draft.kind, number, text.content.textFa, text.content.textEn, text.content.checkboxFa, text.content.checkboxEn, privacy.id, text.valid_from,
          operatorId, approvalReference]);
    } else {
      await client.query(
        `INSERT INTO ${table} (kind, version_number, sections, valid_from, requires_acceptance, published_by, approval_reference)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [storedKind(draft.kind), number, JSON.stringify(text.content), text.valid_from, text.requires_acceptance, operatorId, approvalReference]);
    }
    await move(client, draft, "published", operatorId, "published", { approvalReference, legalReviewReference, versionNumber: number, soleApproval: own });
    return { draftId: draft.draft_id, revision: draft.revision, status: "published" as const, version: String(number), validFrom: text.valid_from };
  });
}

/** Published versions of every kind, as one list. Day of a consent text: the one in Tehran. */
const VERSIONS = `
  SELECT kind, version_number, valid_from, valid_from <= ${TODAY} AS started, requires_acceptance, published_by, published_at, NULL::int AS privacy_number,
    (SELECT count(*) FROM legal_text_acceptance a WHERE a.legal_text_version_id = v.legal_text_version_id)::int AS accepted
  FROM legal_text_version v
  UNION ALL
  SELECT 'test_' || kind, version_number, valid_from, valid_from <= ${TODAY}, requires_acceptance, published_by, published_at, NULL::int,
    (SELECT count(*) FROM test_legal_text_acceptance a WHERE a.legal_text_version_id = v.legal_text_version_id)::int
  FROM test_legal_text_version v
  UNION ALL
  SELECT v.kind, v.version_number, (v.effective_at AT TIME ZONE 'Asia/Tehran')::date, v.effective_at <= NOW(), TRUE, v.published_by, v.published_at,
    p.version_number,
    (SELECT count(*) FROM identity_consent_acceptance a WHERE a.identity_consent_version_id = v.identity_consent_version_id)::int
  FROM identity_consent_version v JOIN legal_text_version p ON p.legal_text_version_id = v.privacy_version_id`;

/** Every document with its open draft and the version that people see now. The test texts are listed on Stage only. */
export async function legalDocuments(operatorId: string) {
  const drafts = await query<DraftRow & { updated_at: Date; author: boolean }>(
    `SELECT d.draft_id, d.kind, d.status, d.revision, d.updated_at,
       (EXISTS (SELECT 1 FROM legal_document_revision r WHERE r.draft_id = d.draft_id AND r.written_by = $1)
        OR EXISTS (SELECT 1 FROM legal_document_event e WHERE e.draft_id = d.draft_id AND e.action = 'submitted' AND e.operator_id = $1)) AS author
     FROM legal_document_draft d WHERE d.status <> 'published'`, [operatorId]);
  const versions = await query<{ kind: LegalDocumentKind; version_number: number; day: string; started: boolean; privacy_number: number | null; ended: boolean }>(
    `SELECT kind, version_number, to_char(valid_from, 'YYYY-MM-DD') AS day, started, privacy_number,
       COALESCE(published_at <= (SELECT max(ended_at) FROM test_registration_end), FALSE) AS ended FROM (${VERSIONS}) v ORDER BY version_number DESC`);
  const policy = await query<{ number: number }>(`SELECT version_number AS number FROM (${LEGAL_TEXT_IN_FORCE}) t WHERE kind = 'privacy'`);
  const tests = await query(`SELECT 1 FROM (${TEST_TEXT_IN_FORCE}) t`);
  const shown = (row?: (typeof versions.rows)[number]) => (row ? { version: String(row.version_number), validFrom: row.day } : null);
  return {
    documents: LEGAL_DOCUMENT_KINDS.filter((kind) => !isTest(kind) || testTextsOpen()).map((kind) => {
      const own = versions.rows.filter((row) => row.kind === kind);
      const current = own.find((row) => row.started);
      const draft = drafts.rows.find((row) => row.kind === kind);
      return {
        kind,
        current: shown(current),
        next: shown(own.filter((row) => !row.started && row.version_number > (current?.version_number ?? 0)).slice(-1)[0]),
        /** Whether people are asked for it: terms and privacy count together, a consent only with the policy that it names. */
        inEffect: isTest(kind) ? tests.rows.length > 0 : Boolean(current && policy.rows[0] && (!isConsent(kind) || current.privacy_number === policy.rows[0].number)),
        /** Only for a test text: registration on Stage was ended after it was published, so it counts no more. */
        ...(isTest(kind) ? { ended: current?.ended === true } : {}),
        draft: draft
          ? { draftId: draft.draft_id, status: draft.status, revision: draft.revision, updatedAt: draft.updated_at.toISOString(), isAuthor: draft.author }
          : null,
      };
    }),
  };
}

/** One draft with its text, earlier revisions and what happened to it. */
export async function legalDraft(operatorId: string, draftId: string, revision?: number) {
  const { rows: [draft] } = await query<DraftRow>(`SELECT draft_id, kind, status, revision FROM legal_document_draft WHERE draft_id = $1`, [draftId]);
  if (!draft) throw missing();
  const { rows: revisions } = await query<RevisionRow>(`${REVISION} ORDER BY revision DESC`, [draftId]);
  const text = revisions.find((row) => row.revision === (revision ?? draft.revision));
  if (!text) throw missing();
  const { rows: events } = await query<{
    revision: number; action: string; operator_id: string; reason: string | null; approval_reference: string | null; legal_review_reference: string | null;
    version_number: number | null; sole_approval: boolean; occurred_at: Date;
  }>(`SELECT revision, action, operator_id, reason, approval_reference, legal_review_reference, version_number, sole_approval, occurred_at
      FROM legal_document_event WHERE draft_id = $1 ORDER BY occurred_at DESC`, [draftId]);
  return {
    draftId, kind: draft.kind, status: draft.status, revision: draft.revision, isAuthor: (await authorsOf(draftId)).includes(operatorId),
    shown: {
      revision: text.revision, content: text.content, validFrom: text.valid_from, requiresAcceptance: text.requires_acceptance, complete: isComplete(text.content),
    },
    revisions: revisions.map((row) => ({ revision: row.revision, changeNote: row.change_note, writtenBy: row.written_by, writtenAt: row.written_at.toISOString() })),
    events: events.map((row) => ({
      revision: row.revision, action: row.action, operatorId: row.operator_id, reason: row.reason, approvalReference: row.approval_reference,
      legalReviewReference: row.legal_review_reference, version: row.version_number === null ? null : String(row.version_number),
      soleApproval: row.action === "published" ? row.sole_approval : null, at: row.occurred_at.toISOString(),
    })),
  };
}

/** Published versions of one document, newest first, with how many accounts accepted each. Counts only, no person. */
export async function legalDocumentVersions(kind: LegalDocumentKind) {
  const { rows } = await query<{
    version_number: number; day: string; started: boolean; requires_acceptance: boolean; published_by: string; published_at: Date;
    privacy_number: number | null; accepted: number; draft_id: string | null;
  }>(
    `SELECT v.*, to_char(v.valid_from, 'YYYY-MM-DD') AS day, (
       SELECT e.draft_id FROM legal_document_event e JOIN legal_document_draft d USING (draft_id)
       WHERE d.kind = v.kind AND e.action = 'published' AND e.version_number = v.version_number) AS draft_id
     FROM (${VERSIONS}) v WHERE kind = $1 ORDER BY version_number DESC`, [kind]);
  return {
    kind,
    versions: rows.map((row) => ({
      version: String(row.version_number), validFrom: row.day, started: row.started, requiresAcceptance: row.requires_acceptance,
      publishedBy: row.published_by, publishedAt: row.published_at.toISOString(),
      privacyVersion: row.privacy_number === null ? null : String(row.privacy_number), acceptedBy: row.accepted, draftId: row.draft_id,
    })),
  };
}

/** The exact published text, also of a version that has not started or was replaced. */
export async function legalDocumentText(kind: LegalDocumentKind, version: string) {
  const { rows } = isConsent(kind)
    ? await query<{ content: LegalDocumentContent }>(
      `SELECT jsonb_build_object('textFa', text_fa, 'textEn', text_en, 'checkboxFa', checkbox_fa, 'checkboxEn', checkbox_en) AS content
       FROM identity_consent_version WHERE kind = $1 AND version_number = $2::int`, [kind, version])
    : await query<{ content: LegalDocumentContent }>(
      `SELECT sections AS content FROM ${tableOf(kind)} WHERE kind = $1 AND version_number = $2::int`, [storedKind(kind), version]);
  if (!rows[0]) throw missing();
  return { kind, version, content: rows[0].content };
}

/** How many usable accounts still have to accept the terms and the privacy policy in force. */
export async function legalAcceptanceReport() {
  const { rows } = await query<{ kind: LegalTextKind; version: string; accounts: number; accepted: number }>(
    `SELECT v.kind, v.version_number::text AS version, (SELECT count(*) FROM user_account WHERE status = 'active')::int AS accounts,
       (SELECT count(DISTINCT a.user_account_id) FROM legal_text_acceptance a JOIN legal_text_version t USING (legal_text_version_id)
        JOIN user_account u ON u.user_account_id = a.user_account_id AND u.status = 'active'
        WHERE t.kind = v.kind AND t.version_number <= v.version_number
          AND t.version_number >= COALESCE((SELECT max(m.version_number) FROM legal_text_version m
            WHERE m.kind = v.kind AND m.version_number <= v.version_number AND m.requires_acceptance), 1))::int AS accepted
     FROM (${LEGAL_TEXT_IN_FORCE}) v ORDER BY v.kind`);
  return { texts: rows.map((row) => ({ ...row, waiting: row.accounts - row.accepted })) };
}
