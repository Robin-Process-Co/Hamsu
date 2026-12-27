/**
 * Template versions. Writing a draft and activating it are separate operations, and the
 * author of a draft cannot activate it. Published versions are kept, so a delivery record
 * always names a text that still exists.
 *
 * `operatorId` must come from a verified operator token (D-161); no route exists yet.
 */
import { query, withTransaction } from "../infra/db";
import { badRequest, conflict, notFound } from "../infra/errors";
import { DELIVERY_LOCALE, substitute } from "../delivery/templates";
import { audit } from "./audit";

export type Channel = "in_app" | "email" | "sms";
type TemplateRef = { templateKey: string; channel: Channel };

/** The variables each template may use, with synthetic values for previews. */
const BASE = { service_name: "رقابت‌ها", version_no: "۷" };
const OUTAGE = { ...BASE, started_at: "۱۴۰۵/۱۰/۲۰، ۱۳:۳۰" };
const SYNTHETIC: Record<string, Record<string, string>> = {
  "config.sync_stale": OUTAGE,
  "config.sync_blocked": OUTAGE,
  "config.sync_reminder": OUTAGE,
  "config.sync_blocked.unrestricted": BASE,
  "config.sync_blocked.publication": BASE,
  "config.sync_blocked.activation": BASE,
  "contact.verification": { code: "۰۰۰۰۰۰" },
  "config.sync_recovered": { ...BASE, recovered_at: "۱۴۰۵/۱۰/۲۰، ۱۴:۰۵" },
};

function text(value: string, max: number, field: string): string {
  const out = value.trim();
  if (!out || out.length > max) throw badRequest("VALIDATION_FAILED", `${field} must be 1 to ${max} characters`);
  return out;
}

export function previewTemplate(templateKey: string, subject: string | null, body: string) {
  const variables = SYNTHETIC[templateKey];
  if (!variables) throw notFound("Unknown template");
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
): Promise<number> {
  const body = text(ref.body, ref.channel === "sms" ? 500 : 4000, "body");
  const subject = ref.channel === "sms" ? null : text(ref.subject ?? "", 200, "subject");
  previewTemplate(ref.templateKey, subject, body);
  if (ref.templateKey === "contact.verification" && !/\{\{\s*code\s*\}\}/.test(body)) {
    throw badRequest("VALIDATION_FAILED", "The text must contain the code");
  }
  const actor = operatorId.toLowerCase();
  return withTransaction(async (db) => {
    // Serializes writers of one template.
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`template:${ref.templateKey}:${ref.channel}`]);
    const key = [ref.templateKey, ref.channel, DELIVERY_LOCALE];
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
    const editors = [...new Set([...(draft?.editors ?? []), actor])];
    await db.query(
      `INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body, created_by, editors)
       VALUES ($1, $2, $3, $4, 'draft', $5, $6, $7, $8::uuid[])`,
      [...key, version, subject, body, actor, editors],
    );
    await audit(db, actor, "template.draft", "notification_template", `${ref.templateKey}/${ref.channel}`, { version });
    return version;
  });
}

/** Publication is the approval: of exactly this revision, by someone who wrote none of it. */
export async function publishDraft(operatorId: string, ref: TemplateRef, version: number): Promise<void> {
  const actor = operatorId.toLowerCase();
  await withTransaction(async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`template:${ref.templateKey}:${ref.channel}`]);
    const key = [ref.templateKey, ref.channel, DELIVERY_LOCALE];
    const draft = (await query<{ editors: string[] }>(
      `SELECT editors::text[] AS editors FROM notification_template
        WHERE template_key = $1 AND channel = $2 AND locale = $3 AND version = $4 AND status = 'draft'`,
      [...key, version], db,
    ))[0];
    if (!draft) throw conflict("VERSION_CONFLICT", "This draft no longer exists");
    if (draft.editors.includes(actor)) {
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
    await audit(db, actor, "template.publish", "notification_template", `${ref.templateKey}/${ref.channel}`, { version });
  });
}

export async function listTemplates() {
  return query(
    `SELECT template_key AS "templateKey", channel, locale, version, status, subject, body
       FROM notification_template WHERE status <> 'retired' ORDER BY template_key, channel, version`,
  );
}
