import { query, type Db } from "../infra/db";

/** MVP notifications are Persian (Decision D-097). The locale column keeps other languages possible. */
export const DELIVERY_LOCALE = "fa-IR";

/**
 * Plain-text substitution of `{{name}}`. Only the variables the caller supplies exist; a
 * template that names another one is refused. No expression is evaluated, and values are
 * not expanded again.
 */
export function substitute(text: string, variables: Record<string, string>): string {
  return text.replace(/\{\{\s*([^{}]*?)\s*\}\}/g, (_, name: string) => {
    if (!Object.prototype.hasOwnProperty.call(variables, name)) {
      throw new Error(`Template variable is not allowed: ${name}`);
    }
    return variables[name];
  });
}

export async function renderTemplate(
  db: Db,
  templateKey: string,
  channel: string,
  variables: Record<string, string>,
): Promise<{ locale: string; version: number; subject: string | null; body: string } | null> {
  const row = (await query<{ version: number; subject: string | null; body: string }>(
    `SELECT version, subject, body FROM notification_template
      WHERE template_key = $1 AND channel = $2 AND locale = $3 AND status = 'active'`,
    [templateKey, channel, DELIVERY_LOCALE], db,
  ))[0];
  // Only an approved (published) version is ever rendered.
  if (!row) return null;
  return {
    locale: DELIVERY_LOCALE,
    version: row.version,
    subject: row.subject === null ? null : substitute(row.subject, variables),
    body: substitute(row.body, variables),
  };
}
