/**
 * One controlled test send, so that provider acceptance can be done from the Admin Panel. It needs
 * the deployment switch, the credentials and the sender line, but not the Panel enable of operational
 * SMS, so it releases no queued message.
 * It is sent once, never retried, and the number is kept masked only.
 */
import { randomUUID } from "crypto";
import { query, withTransaction } from "../infra/db";
import { badRequest, conflict, notFound, unavailable } from "../infra/errors";
import { audit } from "../admin/audit";
import { finnotechSms } from "./finnotech";
import { magfaSms, storedSender, type MagfaAdapter } from "./magfa";
import type { ChannelProvider } from "./providers";

const MOBILE = /^(?:\+98|98|0)(9\d{9})$/;
export const TEST_TEXT = "همسو: پیامک آزمایشی تنظیمات. نیازی به اقدام نیست.";
/** Engineering default: acceptance needs a few messages, never a campaign. */
export const TESTS_PER_HOUR = 3;

export type SmsTest = {
  testId: string; recipient: string; outcome: string; errorCode: string | null; delivery: string | null; createdAt: Date;
};

const COLUMNS = `test_id AS "testId", recipient_masked AS recipient, outcome, error_code AS "errorCode",
  delivery_state AS delivery, created_at AS "createdAt"`;

export async function listSmsTests(): Promise<SmsTest[]> {
  return query<SmsTest>(`SELECT ${COLUMNS} FROM sms_test_send ORDER BY created_at DESC LIMIT 10`);
}

export async function sendTestSms(
  operatorId: string, recipient: unknown, adapters?: Record<string, ChannelProvider>,
): Promise<SmsTest> {
  const match = typeof recipient === "string" ? MOBILE.exec(recipient) : null;
  if (!match) throw badRequest("VALIDATION_FAILED", "recipient must be a mobile number");
  // The test goes through the default provider, whether or not it is enabled yet.
  const key = (await query<{ key: string }>("SELECT provider_key AS key FROM sms_provider WHERE is_default"))[0]?.key ?? "magfa";
  const provider = (adapters ?? { magfa: magfaSms, finnotech: finnotechSms })[key] as ChannelProvider & Partial<MagfaAdapter>;
  // Nothing is recorded or counted while sending is off.
  if (provider.enabled?.() === false) throw conflict("SMS_SENDING_DISABLED", "SMS sending is off");
  if (provider.hasCredentials?.() === false || !(await storedSender(key))) {
    throw conflict("SMS_PROVIDER_NOT_CONFIGURED", "Credentials or sender line are missing");
  }
  const to = `+98${match[1]}`;
  const id = randomUUID();
  await withTransaction(async (db) => {
    // Requests take turns, so the limit is not raced.
    await db.query("SELECT pg_advisory_xact_lock(hashtext('sms-test'))");
    const recent = (await query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM sms_test_send WHERE created_at > clock_timestamp() - interval '1 hour'", [], db,
    ))[0];
    if (recent.count >= TESTS_PER_HOUR) throw conflict("TEST_LIMIT_REACHED", "The hourly limit of test messages is used up");
    await db.query(
      "INSERT INTO sms_test_send (test_id, provider_key, requested_by, recipient_masked) VALUES ($1, $2, $3, $4)",
      [id, provider.name, operatorId, `+98******${to.slice(-4)}`],
    );
    await audit(db, operatorId, "sms_provider.test_send", "sms_provider", provider.name, { testId: id });
  });
  const result = await provider.send({ to, subject: null, text: TEST_TEXT, messageKey: id });
  return (await query<SmsTest>(
    `UPDATE sms_test_send SET outcome = $2, error_code = $3, provider_message_id = $4 WHERE test_id = $1 RETURNING ${COLUMNS}`,
    [id, result.outcome, "errorCode" in result ? result.errorCode : null,
      result.outcome === "accepted" ? result.providerMessageId : null],
  ))[0];
}

/** Asks the provider what became of a test message. It reads only and never sends. */
export async function checkSmsTest(
  testId: string, adapters: Record<string, ChannelProvider> = { magfa: magfaSms, finnotech: finnotechSms },
): Promise<SmsTest & { answered: boolean }> {
  // The id comes from the address: anything else is unknown, not a database error.
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(testId)) throw notFound("Unknown test message");
  const row = (await query<{ outcome: string; providerMessageId: string | null; provider: string }>(
    `SELECT outcome, provider_message_id AS "providerMessageId", provider_key AS provider
       FROM sms_test_send WHERE test_id = $1`,
    [testId],
  ))[0];
  if (!row) throw notFound("Unknown test message");
  // Status reads of messages already sent go on when sending is switched off.
  const adapter = adapters[row.provider];
  if (!adapter?.report) throw unavailable("REPORT_NOT_AVAILABLE", "No status query exists for this provider");
  let answered = false;
  if (row.outcome === "accepted" || row.outcome === "unknown" || row.outcome === "sending") {
    const { state } = await adapter.report({ providerMessageId: row.providerMessageId, messageKey: testId });
    answered = state !== "unknown";
    if (answered) {
      await query(
        "UPDATE sms_test_send SET outcome = 'accepted', error_code = NULL, delivery_state = $2 WHERE test_id = $1",
        [testId, state],
      );
    }
  }
  const current = (await query<SmsTest>(`SELECT ${COLUMNS} FROM sms_test_send WHERE test_id = $1`, [testId]))[0];
  return { ...current, answered };
}
