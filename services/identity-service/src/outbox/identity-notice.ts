import { Injectable, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { logInfo } from "@hamsu/shared";
import { v4 as uuidv4 } from "uuid";
import { query, queryOn, withTransaction } from "../db";
import { startEventWorker } from "./event-worker";

const SERVICE = "identity-service";

/** Facts that notification-service turns into the owner's texts (trading-party-identity.md §4.9). */
export const IDENTITY_NOTICE_EVENTS = [
  "identity.verification_status_changed", "identity.representative_replaced", "identity.passport_expiring", "identity.passport_expired",
  "identity.representative_change_received", "identity.recheck_received", "identity.service_disrupted",
] as const;
type NoticeEvent = (typeof IDENTITY_NOTICE_EVENTS)[number];

type On = typeof query;

/** Off unless the switch is exactly "true". While it is off nothing is recorded, so nobody is told later about something old. */
const enabled = () => process.env.IDENTITY_NOTICE_EVENTS_ENABLED === "true";

/** In the transaction of the fact itself: neither exists without the other. Ids, states and dates only. */
async function record(on: On, type: NoticeEvent, aggregateId: string, payload: Record<string, unknown>): Promise<void> {
  if (!enabled()) return;
  await on(
    `INSERT INTO outbox_message (outbox_id, event_id, aggregate_id, event_type, schema_version, payload, headers, status, created_at)
     VALUES ($1,$2,$3,$4,1,$5::jsonb,$6::jsonb,'pending',clock_timestamp())`,
    [uuidv4(), uuidv4(), aggregateId, type, JSON.stringify(payload), JSON.stringify({ actor_id: "system" })],
  );
}
const change = () => ({ change_id: uuidv4(), changed_at: new Date().toISOString() });
const received = () => ({ change_id: uuidv4(), received_at: new Date().toISOString() });

async function partyOf(on: On, accountId: string): Promise<{ party_id: string | null; party_kind: string }> {
  const { rows } = await on<{ party_id: string | null; party_kind: string }>(
    `SELECT CASE WHEN u.account_category = 'legal_entity_operator' THEN o.trading_party_id ELSE u.trading_party_id END AS party_id,
            CASE WHEN u.account_category = 'legal_entity_operator' THEN 'legal_entity' ELSE 'natural_person' END AS party_kind
     FROM user_account u LEFT JOIN organization_operator op USING (user_account_id) LEFT JOIN organization o USING (organization_id)
     WHERE u.user_account_id = $1`, [accountId]);
  return rows[0];
}

/**
 * What the applicant sent waits for a reviewer now. One event for one submission, whatever number of cases it moved: a case
 * that a reviewer had returned makes it a repeated examination, and an active representative who is somebody else makes it a
 * request to change the representative.
 */
export async function submissionReceived(on: On, accountId: string, caseKinds: string[]): Promise<void> {
  if (!enabled() || caseKinds.length === 0) return;
  const { rows } = await on<{ returned: boolean; replaces: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM verification_decision_audit a JOIN verification_case c USING (verification_case_id)
         WHERE c.user_account_id = $1 AND c.case_kind = ANY($2) AND a.new_status = 'correction_required') AS returned,
       EXISTS (SELECT 1 FROM organization_operator op JOIN representative_authority ra USING (organization_id)
         WHERE op.user_account_id = $1 AND ra.is_active_v1 AND ra.user_account_id <> $1) AS replaces`, [accountId, caseKinds]);
  if (rows[0].returned) return record(on, "identity.recheck_received", accountId, { account_id: accountId, ...received() });
  if (rows[0].replaces) return record(on, "identity.representative_change_received", accountId, { account_id: accountId, ...received() });
  return statusChanged(on, accountId, caseKinds[0], "under_review", false);
}

/** `complete`: with this approval nothing is open any more for the account. Only then is its verification finished. */
export async function statusChanged(
  on: On, accountId: string, caseKind: string, status: "under_review" | "approved" | "correction_required" | "rejected", complete: boolean,
): Promise<void> {
  if (!enabled()) return;
  await record(on, "identity.verification_status_changed", accountId, {
    account_id: accountId, ...(await partyOf(on, accountId)), case_kind: caseKind, status, complete, ...change(),
  });
}

/** Who acts for the company now and who did before: `previous` is null for its first one, `current` when nobody follows. */
export async function representativeChanged(
  on: On, who: { current: string; previous: string | null } | { current: null; previous: string },
): Promise<void> {
  if (!enabled()) return;
  const accountId = who.current ?? who.previous!;
  const { party_id } = await partyOf(on, accountId);
  await record(on, "identity.representative_replaced", party_id ?? accountId, {
    party_id, new_account_id: who.current, previous_account_id: who.previous, ...change(),
  });
}

/** The provider did not answer for this account: told once within 24 hours. It says nothing about the person and is no rejection. */
export async function serviceDisrupted(on: On, accountId: string): Promise<void> {
  if (!enabled()) return;
  const told = await on(
    `SELECT 1 FROM outbox_message WHERE event_type = 'identity.service_disrupted' AND aggregate_id = $1
       AND created_at > clock_timestamp() - INTERVAL '24 hours' LIMIT 1`, [accountId]);
  if (told.rowCount === 0) await record(on, "identity.service_disrupted", accountId, { account_id: accountId });
}

/**
 * Records the notice that is due today for each current passport, once. After an outage only the step that is due now is told,
 * and nobody is told of a passport that expired more than 30 days ago: switching the notices on is no news about it.
 * A day is a day in Tehran, and the last day is still valid (D-229). Safe to repeat and to run twice at once.
 */
export const recordPassportNotices = (): Promise<number> => withTransaction(async (client) => {
  const on = queryOn(client);
  const { rows } = await on<{ account_id: string; subject: string; expires_on: string; step: number; days_left: number }>(
    `WITH passport AS (
       SELECT p.user_account_id, 'person' AS subject, p.expires_on FROM passport_document p JOIN user_account u USING (user_account_id)
       WHERE p.is_current AND p.expires_on IS NOT NULL AND u.status = 'active'
       UNION ALL
       SELECT s.user_account_id, 'company_representative', s.ceo_passport_expires_on
       FROM (SELECT DISTINCT ON (user_account_id) * FROM foreign_company_submission ORDER BY user_account_id, submitted_at DESC) s
       JOIN user_account u USING (user_account_id)
       WHERE u.status = 'active' AND NOT EXISTS (
         SELECT 1 FROM representative_authority ra WHERE ra.user_account_id = s.user_account_id AND ra.status = 'superseded')
     ), due AS (
       SELECT *, expires_on - (clock_timestamp() AT TIME ZONE 'Asia/Tehran')::date AS days_left FROM passport)
     INSERT INTO passport_notice (user_account_id, subject, expires_on, step)
     SELECT user_account_id, subject, expires_on, CASE WHEN days_left < 0 THEN 0 WHEN days_left <= 1 THEN 1 WHEN days_left <= 7 THEN 7 ELSE 30 END
     FROM due WHERE days_left BETWEEN -30 AND 30 AND days_left <> 0
     ON CONFLICT DO NOTHING
     RETURNING user_account_id AS account_id, subject, expires_on::text, step,
       expires_on - (clock_timestamp() AT TIME ZONE 'Asia/Tehran')::date AS days_left`);
  for (const { account_id, subject, expires_on, step, days_left } of rows) {
    const { party_id } = await partyOf(on, account_id);
    if (step === 0) await record(on, "identity.passport_expired", account_id, { account_id, party_id, subject, expired_on: expires_on });
    else await record(on, "identity.passport_expiring", account_id, { account_id, party_id, subject, days_left, step, expires_on });
  }
  return rows.length;
});

/** Checks the passports every minute and sends what is recorded, only while the switch is on. */
@Injectable()
export class IdentityNoticeWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private stop: (() => Promise<void>) | null = null;

  onApplicationBootstrap(): void {
    logInfo(SERVICE, "identity_notice_events", { enabled: enabled() });
    if (!enabled()) return;
    this.stop = startEventWorker({
      eventType: [...IDENTITY_NOTICE_EVENTS],
      events: true,
      failureEvent: "identity_notice_failed",
      check: async () => {
        const recorded = await recordPassportNotices();
        if (recorded > 0) logInfo(SERVICE, "passport_notice_check", { recorded });
      },
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.stop?.();
    this.stop = null;
  }
}
