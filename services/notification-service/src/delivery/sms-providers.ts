import { query, withTransaction } from "../infra/db";
import { badRequest, conflict, notFound, unavailable } from "../infra/errors";
import { audit } from "../admin/audit";
import { finnotechSms } from "./finnotech";
import { magfaSms, type MagfaAdapter } from "./magfa";
import type { ChannelProvider } from "./providers";

/** A provider is available when an adapter for its documented operational SMS contract exists. */
const PROVIDERS: Record<string, { available: boolean }> = {
  magfa: { available: true },
  finnotech: { available: true },
};
type SmsAdapter = ChannelProvider & { hasCredentials(): boolean };
const SMS_ADAPTERS: Record<string, SmsAdapter> = { magfa: magfaSms, finnotech: finnotechSms };
const SENDER = /^\+?\d{4,20}$/;
/** The guide answers delivery statuses for 24 hours after sending. */
const REPORT_WINDOW_SECONDS = 24 * 3600;
/** Engineering default. */
const CHECK_EVERY_SECONDS = 300;

const off: ChannelProvider = {
  name: "sms-off",
  enabled: () => false,
  send: async () => ({ outcome: "unavailable", errorCode: "SMS_SENDING_DISABLED" }),
};

/**
 * The provider SMS is sent through: the default one, when the Admin Panel enables it and the
 * deployment switch is on. There is no fallback to another provider.
 */
export async function selectedSms(
  adapters: Record<string, ChannelProvider> = { magfa: magfaSms, finnotech: finnotechSms },
): Promise<ChannelProvider> {
  const row = (await query<{ key: string }>(
    "SELECT provider_key AS key FROM sms_provider WHERE is_default AND enabled",
  ))[0];
  const adapter = row && adapters[row.key];
  return adapter && adapter.enabled?.() !== false ? adapter : off;
}

export async function listProviders(adapters: Record<string, SmsAdapter> = SMS_ADAPTERS) {
  const rows = await query<{ key: string; enabled: boolean; isDefault: boolean; sender: string | null; version: number; updatedAt: Date }>(
    `SELECT provider_key AS key, enabled, is_default AS "isDefault", sender, row_version AS version, updated_at AS "updatedAt"
       FROM sms_provider ORDER BY provider_key DESC`,
  );
  return rows.map((row) => ({
    ...row,
    available: PROVIDERS[row.key]?.available === true,
    /** Whether the service has been given credentials; never a value. */
    credentialsDelivered: adapters[row.key]?.hasCredentials() === true,
    /** The deployment switch. The Panel cannot override it: nothing is sent unless both are on. */
    sendingSwitch: adapters[row.key]?.enabled?.() === true,
  }));
}

export async function updateProvider(
  operatorId: string, key: string, input: { enabled?: unknown; isDefault?: unknown; sender?: unknown; version?: unknown },
  adapters: Record<string, SmsAdapter> = SMS_ADAPTERS,
): Promise<void> {
  const provider = PROVIDERS[key];
  if (!provider) throw notFound("Unknown provider");
  const { enabled, isDefault } = input;
  const sender = input.sender === null || input.sender === "" ? null : input.sender;
  if (typeof enabled !== "boolean" || typeof isDefault !== "boolean") {
    throw badRequest("VALIDATION_FAILED", "enabled and isDefault are required");
  }
  if (sender !== null && (typeof sender !== "string" || !SENDER.test(sender))) {
    throw badRequest("VALIDATION_FAILED", "sender must be a line number");
  }
  if (!provider.available && (enabled || isDefault)) throw conflict("PROVIDER_NOT_AVAILABLE", "No adapter exists for this provider");
  if (enabled && sender === null) throw badRequest("SENDER_REQUIRED", "An enabled provider needs a sender line");
  await withTransaction(async (db) => {
    // Writers take turns, so that two new defaults cannot cross.
    await db.query("SELECT pg_advisory_xact_lock(hashtext('sms-provider'))");
    const current = (await query<{ version: number; isDefault: boolean; sender: string | null }>(
      `SELECT row_version AS version, is_default AS "isDefault", sender FROM sms_provider WHERE provider_key = $1`, [key], db,
    ))[0];
    if (!current || current.version !== Number(input.version)) throw conflict("VERSION_CONFLICT", "The settings changed; read them again");
    if (current.isDefault && !isDefault) throw conflict("DEFAULT_REQUIRED", "Make another provider the default instead");
    // A new default that cannot send, in place of one that can, would stop all notification SMS.
    if (isDefault && !current.isDefault) {
      const previous = (await query<{ key: string; enabled: boolean }>(
        "SELECT provider_key AS key, enabled FROM sms_provider WHERE is_default", [], db,
      ))[0];
      const sends = (k: string) => adapters[k]?.enabled?.() === true && adapters[k].hasCredentials();
      if (previous?.enabled && sends(previous.key) && !(enabled && sends(key))) {
        throw conflict("PROVIDER_CANNOT_SEND", "This provider cannot send; making it the default would stop notification SMS");
      }
    }
    if (isDefault) await db.query("UPDATE sms_provider SET is_default = FALSE, row_version = row_version + 1 WHERE is_default AND provider_key <> $1", [key]);
    await db.query(
      `UPDATE sms_provider SET enabled = $2, is_default = $3, sender = $4, row_version = row_version + 1,
              updated_by = $5, updated_at = clock_timestamp()
        WHERE provider_key = $1`,
      [key, enabled, isDefault, sender, operatorId],
    );
    await audit(db, operatorId, "sms_provider.update", "sms_provider", key, { enabled, isDefault, senderChanged: sender !== current.sender });
  });
}

/** Account credit as the provider states it. It sends nothing and uses no credit. */
export async function providerBalance(
  operatorId: string, key: string, adapter: MagfaAdapter = magfaSms,
): Promise<{ balance: string }> {
  if (key !== "magfa") throw notFound("No balance inquiry for this provider");
  const answer = await adapter.balance();
  await withTransaction((db) => audit(db, operatorId, "sms_provider.balance", "sms_provider", key, { answered: answer.ok }));
  if (answer.ok === false) throw unavailable(answer.errorCode, "The provider balance is not available");
  return { balance: answer.balance };
}

/**
 * Asks the provider what became of accepted and unknown SMS records. It only reads at the
 * provider and never sends: a message that is not found stays `unknown`.
 */
export async function reconcileSms(adapter: ChannelProvider = magfaSms, limit = 50, budgetMs = 30_000): Promise<number> {
  if (!adapter.report) return 0;
  const attempt = `JOIN LATERAL (SELECT provider, provider_message_id, attempted_at FROM delivery_attempt d
      WHERE d.notification_id = n.notification_id ORDER BY attempt_no DESC LIMIT 1) a ON TRUE`;
  await query(
    `UPDATE notification_record SET delivery_state = 'unreported'
      WHERE notification_id IN (
        SELECT n.notification_id FROM notification_record n ${attempt}
         WHERE n.channel = 'sms' AND n.status = 'accepted' AND (n.delivery_state IS NULL OR n.delivery_state = 'submitted')
           AND a.attempted_at <= clock_timestamp() - make_interval(secs => $1))`,
    [REPORT_WINDOW_SECONDS],
  );
  const due = await query<{ id: string; status: string; providerMessageId: string | null }>(
    `SELECT n.notification_id AS id, n.status, a.provider_message_id AS "providerMessageId"
       FROM notification_record n ${attempt}
      WHERE n.channel = 'sms' AND n.status IN ('accepted', 'unknown')
        AND (n.delivery_state IS NULL OR n.delivery_state = 'submitted')
        AND (a.provider = $1 OR (a.provider IS NULL AND $1 = 'magfa'))
        AND a.attempted_at > clock_timestamp() - make_interval(secs => $2)
        AND (n.delivery_checked_at IS NULL OR n.delivery_checked_at <= clock_timestamp() - make_interval(secs => $3))
      ORDER BY n.delivery_checked_at NULLS FIRST LIMIT $4`,
    [adapter.name, REPORT_WINDOW_SECONDS, CHECK_EVERY_SECONDS, limit],
  );
  // What the budget does not reach is read on a later pass.
  const until = Date.now() + budgetMs;
  for (const record of due) {
    if (Date.now() >= until) break;
    const { state } = await adapter.report({ providerMessageId: record.providerMessageId, messageKey: record.id });
    const found = state !== "unknown";
    await query(
      `UPDATE notification_record
          SET delivery_checked_at = clock_timestamp(),
              delivery_state = COALESCE($3, delivery_state),
              status = CASE WHEN $3::text IS NULL THEN status ELSE 'accepted' END,
              failure_code = CASE WHEN $3::text IS NULL THEN failure_code END,
              updated_at = CASE WHEN $3::text IS NULL THEN updated_at ELSE clock_timestamp() END
        WHERE notification_id = $1 AND status = $2`,
      [record.id, record.status, found ? state : null],
    );
  }
  return due.length;
}
