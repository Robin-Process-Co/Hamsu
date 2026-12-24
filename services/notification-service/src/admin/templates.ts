/**
 * Template versions. Writing a draft and activating it are separate operations, and the
 * author of a draft cannot activate it. Published versions are kept, so a delivery record
 * always names a text that still exists.
 *
 * `operatorId` must come from a verified operator token (D-161); no route exists yet.
 */
import { query, withTransaction } from "../infra/db";
import { badRequest, conflict, notFound } from "../infra/errors";
import { SYNC_EVENTS } from "../alerts/contract";
import { DELIVERY_LOCALE, substitute } from "../delivery/templates";
import { audit } from "./audit";

export type Channel = "in_app" | "email" | "sms";
type TemplateRef = { templateKey: string; channel: Channel };

/** The variables each template may use, with synthetic values for previews. */
const SYNTHETIC: Record<string, Record<string, string>> = Object.fromEntries(
  SYNC_EVENTS.map((key) => [key, { service_name: "رقابت‌ها", since: "۱۴۰۵/۱۰/۲۰، ۱۳:۳۰", version_no: "۷" }]),
);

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

export async function saveDraft(
  operatorId: string,
  ref: TemplateRef & { subject?: string; body: string },
): Promise<number> {
  const body = text(ref.body, ref.channel === "sms" ? 500 : 4000, "body");
  const subject = ref.channel === "sms" ? null : text(ref.subject ?? "", 200, "subject");
  previewTemplate(ref.templateKey, subject, body);
  return withTransaction(async (db) => {
    // Serializes writers of one template.
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`template:${ref.templateKey}:${ref.channel}`]);
    const key = [ref.templateKey, ref.channel, DELIVERY_LOCALE];
    await db.query(
      `UPDATE notification_template SET status = 'retired'
        WHERE template_key = $1 AND channel = $2 AND locale = $3 AND status = 'draft'`, key,
    );
    const version = (await query<{ next: number }>(
      `SELECT COALESCE(MAX(version), 0) + 1 AS next FROM notification_template
        WHERE template_key = $1 AND channel = $2 AND locale = $3`, key, db,
    ))[0].next;
    await db.query(
      `INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body, created_by)
       VALUES ($1, $2, $3, $4, 'draft', $5, $6, $7)`,
      [...key, version, subject, body, operatorId],
    );
    await audit(db, operatorId, "template.draft", "notification_template", `${ref.templateKey}/${ref.channel}`, { version });
    return version;
  });
}

export async function publishDraft(operatorId: string, ref: TemplateRef, version: number): Promise<void> {
  await withTransaction(async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`template:${ref.templateKey}:${ref.channel}`]);
    const key = [ref.templateKey, ref.channel, DELIVERY_LOCALE];
    const draft = (await query<{ created_by: string }>(
      `SELECT created_by FROM notification_template
        WHERE template_key = $1 AND channel = $2 AND locale = $3 AND version = $4 AND status = 'draft'`,
      [...key, version], db,
    ))[0];
    if (!draft) throw conflict("VERSION_CONFLICT", "This draft no longer exists");
    if (draft.created_by === operatorId.toLowerCase()) {
      throw conflict("SELF_PUBLICATION", "The author of a draft cannot publish it");
    }
    await db.query(
      `UPDATE notification_template SET status = 'retired'
        WHERE template_key = $1 AND channel = $2 AND locale = $3 AND status = 'active'`, key,
    );
    await db.query(
      `UPDATE notification_template SET status = 'active', published_by = $5, published_at = clock_timestamp()
        WHERE template_key = $1 AND channel = $2 AND locale = $3 AND version = $4`,
      [...key, version, operatorId],
    );
    await audit(db, operatorId, "template.publish", "notification_template", `${ref.templateKey}/${ref.channel}`, { version });
  });
}

export async function listTemplates() {
  return query(
    `SELECT template_key AS "templateKey", channel, locale, version, status, subject, body
       FROM notification_template WHERE status <> 'retired' ORDER BY template_key, channel, version`,
  );
}
