import { ForbiddenException, Injectable, NotFoundException, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { logInfo } from "@hamsu/shared";
import { v4 as uuidv4 } from "uuid";
import { query, queryOn, withTransaction } from "../db";
import { startEventWorker } from "../outbox/event-worker";
import { ParticipationContextService } from "../participation/participation-context.service";
import { partySigner } from "../participation/party-signer";
import { dueVersionId, standingAcceptance, versionInForce } from "./undertaking-version";

const SERVICE = "identity-service";
export const UNDERTAKING_DUE = "identity.undertaking_due";

/** An account that can accept the undertaking now and has not. Ids only. */
export type UndertakingDue = {
  account_id: string; party_id: string; party_kind: "natural_person" | "legal_entity"; undertaking_version: number; due_since: string;
};

/**
 * Records, once for each account and each material change, that an acceptance is due, with its event in the same transaction.
 * Only an account that could accept now is told: it acts for a verified party and its mobile number is verified. Safe to
 * repeat and to run twice at once. One account that fails does not keep the others from it; the check fails afterwards.
 */
export async function recordUndertakingsDue(contexts: ParticipationContextService): Promise<number> {
  const version = await versionInForce(query);
  if (!version) return 0;
  const { rows } = await query<{ id: string }>(
    `SELECT c.id FROM (
       SELECT u.user_account_id AS id FROM user_account u WHERE u.trading_party_id IS NOT NULL
       UNION
       SELECT ra.user_account_id FROM representative_authority ra JOIN organization o ON o.organization_id = ra.organization_id
        WHERE o.trading_party_id IS NOT NULL AND ra.status = 'active' AND ra.is_active_v1) c
     WHERE NOT EXISTS (SELECT 1 FROM undertaking_due_notice n WHERE n.user_account_id = c.id AND n.undertaking_version_id = $1)
     ORDER BY c.id`,
    [await dueVersionId(query, version)],
  );
  let recorded = 0;
  const failures: unknown[] = [];
  for (const { id } of rows) {
    try {
      if (await recordOne(contexts, id)) recorded += 1;
    } catch (err) {
      failures.push(err);
    }
  }
  if (failures.length > 0) {
    throw new Error(`UNDERTAKING_CHECK_INCOMPLETE: ${failures.length} accounts, first: ${String((failures[0] as Error)?.message ?? failures[0])}`);
  }
  return recorded;
}

const recordOne = (contexts: ParticipationContextService, accountId: string): Promise<boolean> => withTransaction(async (client) => {
  const on = queryOn(client);
  const version = await versionInForce(on);
  if (!version) return false;
  const signer = await partySigner(contexts, on, accountId).catch((err: unknown) => {
    if (err instanceof ForbiddenException || err instanceof NotFoundException) return null;
    throw err;
  });
  if (!signer || await standingAcceptance(on, signer.partyId, version)) return false;
  const { rows } = await on<{ due_since: Date }>(
    `INSERT INTO undertaking_due_notice (user_account_id, undertaking_version_id, trading_party_id, due_since)
     VALUES ($1,$2,$3,date_trunc('milliseconds', clock_timestamp())) ON CONFLICT DO NOTHING RETURNING due_since`,
    [accountId, await dueVersionId(on, version), signer.partyId],
  );
  if (!rows[0]) return false;
  const due: UndertakingDue = {
    account_id: accountId, party_id: signer.partyId, party_kind: signer.authorityId === null ? "natural_person" : "legal_entity",
    undertaking_version: version.version_number, due_since: rows[0].due_since.toISOString(),
  };
  await on(
    `INSERT INTO outbox_message (outbox_id, event_id, aggregate_id, event_type, schema_version, payload, headers, status, created_at)
     VALUES ($1,$2,$3,$4,1,$5::jsonb,$6::jsonb,'pending',clock_timestamp())`,
    [uuidv4(), uuidv4(), accountId, UNDERTAKING_DUE, JSON.stringify(due), JSON.stringify({ actor_id: "system" })],
  );
  return true;
});

/**
 * Off unless the switch is exactly "true". While it is off nothing is recorded either, so the first check after it is
 * turned on tells those for whom an acceptance is due then, and nobody else.
 */
@Injectable()
export class UndertakingDueWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private stop: (() => Promise<void>) | null = null;

  constructor(private readonly contexts: ParticipationContextService) {}

  onApplicationBootstrap(): void {
    const enabled = process.env.UNDERTAKING_DUE_EVENTS_ENABLED === "true";
    logInfo(SERVICE, "undertaking_due_events", { enabled });
    if (!enabled) return;
    this.stop = startEventWorker({
      eventType: UNDERTAKING_DUE,
      events: true,
      failureEvent: "undertaking_due_failed",
      check: async () => {
        const recorded = await recordUndertakingsDue(this.contexts);
        if (recorded > 0) logInfo(SERVICE, "undertaking_due_check", { recorded });
      },
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.stop?.();
    this.stop = null;
  }
}
