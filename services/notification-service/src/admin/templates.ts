/**
 * Template versions. Writing a draft and activating it are separate operations, and the
 * author of a draft cannot activate it. Published versions are kept, so a delivery record
 * always names a text that still exists.
 *
 * `operatorId` must come from a verified operator token (D-161).
 *
 * Persian and English texts are managed; only Persian is delivered (D-097).
 */
import type { PoolClient } from "pg";
import { query, withTransaction } from "../infra/db";
import { badRequest, conflict, forbidden, notFound } from "../infra/errors";
import { DELIVERY_LOCALE, substitute } from "../delivery/templates";
import { audit } from "./audit";

export type Channel = "in_app" | "email" | "sms";
export type TemplateLocale = "fa-IR" | "en-US";
type TemplateRef = { templateKey: string; channel: Channel; locale?: TemplateLocale };

/** The variables each template may use, with synthetic values for previews. */
const BASE = { service_name: "رقابت‌ها", version_no: "۷" };
const OUTAGE = { ...BASE, started_at: "۱۴۰۵/۱۰/۲۰، ۱۳:۳۰" };
const DEADLINE = { deadline: "۱۴۰۵/۱۰/۲۱، ۱۳:۳۰" };
const SYNTHETIC: Record<string, Record<string, string>> = {
  "config.sync_stale": OUTAGE,
  "config.sync_blocked": OUTAGE,
  "config.sync_reminder": OUTAGE,
  "config.sync_blocked.unrestricted": BASE,
  "config.sync_blocked.publication": BASE,
  "config.sync_blocked.activation": BASE,
  "config.sync_blocked.unknown": BASE,
  "identity.malware_scan_disrupted.unreachable": { started_at: "۱۴۰۵/۱۰/۲۰، ۱۳:۳۰" },
  "identity.malware_scan_disrupted.outdated": {},
  "identity.malware_scan_recovered": { recovered_at: "۱۴۰۵/۱۰/۲۰، ۱۴:۰۵" },
  "contact.verification": { code: "۰۰۰۰۰۰" },
  "registration.access_code": { code: "۰۰۰۰۰۰" },
  "confirmation.code": { code: "۰۰۰۰۰۰" },
  "config.sync_recovered": { ...BASE, recovered_at: "۱۴۰۵/۱۰/۲۰، ۱۴:۰۵" },
  "identity.verification_under_review": {},
  "identity.verification_approved": {},
  "identity.verification_correction": {},
  "identity.verification_rejected": {},
  "identity.representative_added": {},
  "identity.representative_removed": {},
  "identity.passport_expiring": { days: "۷" },
  "identity.passport_expired": {},
  "identity.representative_change_received": {},
  "identity.recheck_received": {},
  "identity.service_disrupted": {},
  "confirmation.result_organizer": DEADLINE,
  "confirmation.result_winner": DEADLINE,
  "confirmation.awaiting_you": DEADLINE,
  "confirmation.established": {},
  "confirmation.lapsed": {},
  "support.response_overdue": { reference: "T-1024" },
  "confirmation.suspended": {},
  "confirmation.deadline_extended": DEADLINE,
  "market.allocation_selected": DEADLINE,
  "market.reserve_invited": DEADLINE,
  "market.allocation_confirmed": {},
  "market.allocation_finalized": {},
  "market.autobid_stopped": {},
  "market.opportunity_cancelled": {},
  "market.remainder_not_published": {},
  "market.opportunity_approved": {},
  "market.opportunity_rejected": { reason: "دلیل نمونه" },
  "market.offer_invalidated": {},
  "market.autobid_suspended": {},
  "market.autobid_resumed": {},
  "market.allocation_released": {},
  "market.competition_no_winner": {},
  "invoice.issued": { number: "INV-1405-000001" },
  "payment.confirmed": {},
  "fee.reminder": DEADLINE,
  "fee.overdue": {},
  "payment.withdrawn": {},
};

/** A part of a Persian SMS holds 67 characters: two parts at most, with the longest code. */
const ACCESS_CODE_LIMIT = 134;
const LINK = /:\/\/|www\.|\b[a-z0-9-]+\.(ir|com|net|org|io|me|co)\b/i;

/** A code SMS (access or result confirmation): one code, no link, two parts at most. */
function checkAccessCodeText(channel: Channel, locale: TemplateLocale, body: string): void {
  if (channel !== "sms" || locale !== DELIVERY_LOCALE) {
    throw badRequest("VALIDATION_FAILED", "This text exists as a Persian SMS only");
  }
  if ((body.match(/\{\{\s*code\s*\}\}/g) ?? []).length !== 1) {
    throw badRequest("TEMPLATE_CODE_REQUIRED", "The text must contain {{code}} exactly once");
  }
  if (LINK.test(body)) throw badRequest("TEMPLATE_LINK_NOT_ALLOWED", "The text must not contain a link");
  if (substitute(body, { code: "00000000" }).length > ACCESS_CODE_LIMIT) {
    throw badRequest("TEMPLATE_TOO_LONG", `The message is longer than ${ACCESS_CODE_LIMIT} characters`);
  }
}

/** A confirmation SMS (D-291): no link and two parts at most. */
function checkConfirmationSms(templateKey: string, body: string, locale: TemplateLocale): void {
  if (LINK.test(body)) throw badRequest("TEMPLATE_LINK_NOT_ALLOWED", "The text must not contain a link");
  if (smsLength(previewTemplate(templateKey, null, body, locale).body).segments > 2) {
    throw badRequest("TEMPLATE_TOO_LONG", "The message is longer than two SMS parts");
  }
}

/**
 * Invisible and bidirectional control characters can reorder or hide what a recipient reads, such as
 * digits. ZWNJ stays: Persian needs it. The same characters as for the payment texts.
 */
const HIDDEN = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u061c\u200b\u200d-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/;

/** CRLF becomes a line break; a title is one line. */
export function readableText(value: string, field: string): string {
  const out = value.replace(/\r\n/g, "\n").trim();
  if (HIDDEN.test(out) || (field === "subject" && out.includes("\n"))) {
    throw badRequest("TEMPLATE_CHARACTERS_NOT_ALLOWED", `${field} has a control or invisible character`);
  }
  return out;
}

function text(value: string, max: number, field: string): string {
  const out = readableText(value, field);
  if (!out || out.length > max) throw badRequest("VALIDATION_FAILED", `${field} must be 1 to ${max} characters`);
  return out;
}

/** The same variables with English values, for previews of an English text. */
const ENGLISH: Record<string, string> = {
  number: "INV-1405-000001", service_name: "competitions", version_no: "7", code: "000000",
  started_at: "2027-01-10, 13:30", recovered_at: "2027-01-10, 14:05", deadline: "2027-01-11, 13:30", reason: "Sample reason",
};

ENGLISH.days = "7";
ENGLISH.reference = "T-1024";

const CHANNELS = ["in_app", "email", "sms"];

function localeOf(ref: TemplateRef): TemplateLocale {
  if (!CHANNELS.includes(ref.channel)) throw badRequest("VALIDATION_FAILED", "Unknown channel");
  const locale = ref.locale ?? DELIVERY_LOCALE;
  if (locale !== "fa-IR" && locale !== "en-US") throw badRequest("VALIDATION_FAILED", "Unknown language");
  return locale;
}

// GSM 03.38 basic alphabet; the extension characters take two places.
const GSM = "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
const GSM_EXTENDED = "^{}\\[~]|€";

/**
 * Length of an SMS as the operators count it. A text outside the GSM alphabet (every Persian
 * one) is sent as UCS-2: 70 units in one part, 67 in each of several; GSM is 160 and 153.
 */
export function smsLength(text: string): { characters: number; encoding: "GSM-7" | "UCS-2"; segments: number } {
  const chars = [...text];
  const gsm = chars.every((c) => GSM.includes(c) || GSM_EXTENDED.includes(c));
  const characters = gsm ? chars.reduce((n, c) => n + (GSM_EXTENDED.includes(c) ? 2 : 1), 0) : text.length;
  const [single, part] = gsm ? [160, 153] : [70, 67];
  return { characters, encoding: gsm ? "GSM-7" : "UCS-2", segments: characters <= single ? 1 : Math.ceil(characters / part) };
}

export function previewTemplate(templateKey: string, subject: string | null, body: string, locale: TemplateLocale = "fa-IR") {
  const synthetic = SYNTHETIC[templateKey];
  if (!synthetic) throw notFound("Unknown template");
  if (locale !== "fa-IR" && locale !== "en-US") throw badRequest("VALIDATION_FAILED", "Unknown language");
  const variables = locale === "fa-IR"
    ? synthetic
    : Object.fromEntries(Object.keys(synthetic).map((name) => [name, ENGLISH[name]]));
  try {
    return { subject: subject === null ? null : substitute(subject, variables), body: substitute(body, variables) };
  } catch {
    throw badRequest("TEMPLATE_VARIABLE_NOT_ALLOWED", "The text uses a variable this template does not have");
  }
}

/**
 * A save makes a new revision and keeps the earlier ones. `expectedVersion` is the draft the
 * writer started from (0 when there is none), so two writers cannot overwrite each other.
 */
export async function saveDraft(
  operatorId: string,
  ref: TemplateRef & { subject?: string; body: string; expectedVersion: number },
  /** Writers of the text the draft is made from; they stay its editors. */
  earlierEditors: string[] = [],
  action = "template.draft",
): Promise<number> {
  const locale = localeOf(ref);
  const body = text(ref.body, ref.channel === "sms" ? 500 : 4000, "body");
  const subject = ref.channel === "sms" ? null : text(ref.subject ?? "", 200, "subject");
  previewTemplate(ref.templateKey, subject, body, locale);
  if (["registration.access_code", "confirmation.code"].includes(ref.templateKey)) checkAccessCodeText(ref.channel, locale, body);
  if (ref.templateKey === "contact.verification" && !/\{\{\s*code\s*\}\}/.test(body)) {
    throw badRequest("VALIDATION_FAILED", "The text must contain the code");
  }
  if (ref.templateKey.startsWith("confirmation.") && ref.templateKey !== "confirmation.code" && ref.channel === "sms") checkConfirmationSms(ref.templateKey, body, locale);
  const actor = operatorId.toLowerCase();
  return withTransaction(async (db) => {
    // Serializes writers of one template.
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`template:${ref.templateKey}:${ref.channel}`]);
    const key = [ref.templateKey, ref.channel, locale];
    const draft = (await query<{ version: number; editors: string[] }>(
      `SELECT version, editors FROM notification_template
        WHERE template_key = $1 AND channel = $2 AND locale = $3 AND status = 'draft'`, key, db,
    ))[0];
    if ((draft?.version ?? 0) !== ref.expectedVersion) throw conflict("VERSION_CONFLICT", "The draft changed");
    await db.query(
      `UPDATE notification_template SET status = 'retired'
        WHERE template_key = $1 AND channel = $2 AND locale = $3 AND status = 'draft'`, key,
    );
    const version = (await query<{ next: number }>(
      `SELECT COALESCE(MAX(version), 0) + 1 AS next FROM notification_template
        WHERE template_key = $1 AND channel = $2 AND locale = $3`, key, db,
    ))[0].next;
    // Editors of the replaced draft stay editors: their text may still be in this one.
    const editors = [...new Set([...(draft?.editors ?? []), ...earlierEditors, actor])];
    await db.query(
      `INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body, created_by, editors)
       VALUES ($1, $2, $3, $4, 'draft', $5, $6, $7, $8::uuid[])`,
      [...key, version, subject, body, actor, editors],
    );
    await audit(db, actor, action, "notification_template", `${ref.templateKey}/${ref.channel}`, { version, locale });
    return version;
  });
}

/** Whether the Super Admin also needs a second person (D-352). */
export async function publicationMode(db?: PoolClient): Promise<{ twoPerson: boolean; version: number }> {
  return (await query<{ twoPerson: boolean; version: number }>(
    `SELECT two_person AS "twoPerson", row_version AS version FROM template_publication_setting${db ? " FOR SHARE" : ""}`, [], db,
  ))[0];
}

export async function setPublicationMode(operatorId: string, superAdmin: boolean, twoPerson: unknown, expectedVersion: number): Promise<void> {
  if (!superAdmin) throw forbidden("SUPER_ADMIN_REQUIRED", "Only the Super Admin changes who may publish");
  if (typeof twoPerson !== "boolean") throw badRequest("VALIDATION_FAILED", "twoPerson must be true or false");
  const actor = operatorId.toLowerCase();
  await withTransaction(async (db) => {
    const changed = await db.query(
      `UPDATE template_publication_setting SET two_person = $1, row_version = row_version + 1, updated_by = $2,
              updated_at = clock_timestamp() WHERE row_version = $3`, [twoPerson, actor, expectedVersion],
    );
    if (!changed.rowCount) throw conflict("VERSION_CONFLICT", "The setting changed; read it again");
    await audit(db, actor, "template.publication_mode", "notification_template", "publication-mode", { twoPerson });
  });
}

/**
 * Publication is the approval of exactly this revision. It takes someone who wrote none of it,
 * except the Super Admin in one-person mode (D-352).
 */
export async function publishDraft(operatorId: string, ref: TemplateRef, version: number, superAdmin = false): Promise<void> {
  const actor = operatorId.toLowerCase();
  const locale = localeOf(ref);
  await withTransaction(async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`template:${ref.templateKey}:${ref.channel}`]);
    const key = [ref.templateKey, ref.channel, locale];
    const draft = (await query<{ editors: string[] }>(
      `SELECT editors::text[] AS editors FROM notification_template
        WHERE template_key = $1 AND channel = $2 AND locale = $3 AND version = $4 AND status = 'draft'`,
      [...key, version], db,
    ))[0];
    if (!draft) throw conflict("VERSION_CONFLICT", "This draft no longer exists");
    const alone = superAdmin && !(await publicationMode(db)).twoPerson;
    // Two people: a prepared text has no writer until an operator saves it.
    if (!alone && draft.editors.length === 0) throw conflict("WRITER_REQUIRED", "Save this draft first; another operator publishes it");
    if (!alone && draft.editors.includes(actor)) {
      throw conflict("SELF_PUBLICATION", "A writer of a draft cannot publish it");
    }
    await db.query(
      `UPDATE notification_template SET status = 'retired'
        WHERE template_key = $1 AND channel = $2 AND locale = $3 AND status = 'active'`, key,
    );
    await db.query(
      `UPDATE notification_template SET status = 'active', published_by = $5, published_at = clock_timestamp()
        WHERE template_key = $1 AND channel = $2 AND locale = $3 AND version = $4`,
      [...key, version, actor],
    );
    await audit(db, actor, "template.publish", "notification_template", `${ref.templateKey}/${ref.channel}`, {
      version, locale, ...(alone ? { alone: true } : {}),
    });
  });
}

/**
 * `ownDraft`: this operator is one of the writers, so another one has to publish it.
 * `needsWriter`: a prepared draft that nobody has saved yet, so it cannot be published.
 */
export async function listTemplates(operatorId: string) {
  return query(
    `SELECT template_key AS "templateKey", channel, locale, version, status, subject, body,
            status = 'draft' AND $1::uuid = ANY(editors) AS "ownDraft",
            status = 'draft' AND cardinality(editors) = 0 AS "needsWriter"
       FROM notification_template WHERE status <> 'retired' ORDER BY template_key, channel, version`,
    [operatorId.toLowerCase()],
  );
}

/** Every revision of one text, newest first. Operator identities are left to the audit log. */
export async function templateHistory(ref: TemplateRef) {
  return query(
    `SELECT version, status, subject, body, created_at AS "createdAt", published_at AS "publishedAt"
       FROM notification_template WHERE template_key = $1 AND channel = $2 AND locale = $3 ORDER BY version DESC`,
    [ref.templateKey, ref.channel, localeOf(ref)],
  );
}

/**
 * Restoring makes a new draft from an earlier revision; publishing it is the usual separate
 * step. The writers of the old text stay editors, so none of them can publish it through this.
 */
export async function restoreVersion(
  operatorId: string,
  ref: TemplateRef & { version: number; expectedVersion: number },
): Promise<number> {
  const source = (await query<{ subject: string | null; body: string; editors: string[] }>(
    `SELECT subject, body, editors::text[] AS editors FROM notification_template
      WHERE template_key = $1 AND channel = $2 AND locale = $3 AND version = $4`,
    [ref.templateKey, ref.channel, localeOf(ref), ref.version],
  ))[0];
  if (!source) throw notFound("Unknown version");
  return saveDraft(
    operatorId, { ...ref, subject: source.subject ?? undefined, body: source.body },
    source.editors, "template.restore",
  );
}
