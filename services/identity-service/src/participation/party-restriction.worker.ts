import { Injectable, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { createEventPublisher, keepSender, logError, logInfo, type PublishableEvent } from "@hamsu/shared";
import { withTransaction } from "../db";
import { applyPassportExpiry, PARTY_RESTRICTION_CHANGED } from "./party-restriction";

const SERVICE = "identity-service";
const POLL_MS = 1000;
const CHECK_MS = 60_000;
const BATCH = 50;

type Envelope = PublishableEvent & {
  timestamp: string; aggregate_id: string; actor_id: string | null; anonymous_alias: null; correlation_id: null;
  schema_version: number; payload: unknown;
};
type Publisher = { publish: (envelope: Envelope) => Promise<void>; close: () => Promise<void> };

/** An event counts as sent when the broker confirmed it and some queue holds it. A failure keeps it and the later ones, and is thrown. */
export async function publishRestrictions(publisher: Pick<Publisher, "publish">): Promise<number> {
  const { sent, failure } = await withTransaction(async (client) => {
    const { rows } = await client.query<{
      outbox_id: string; event_id: string; event_type: string; aggregate_id: string; schema_version: number; payload: unknown;
      headers: { actor_id?: string } | null; created_at: Date;
    }>(
      `SELECT outbox_id, event_id, event_type, aggregate_id, schema_version, payload, headers, created_at FROM outbox_message
       WHERE status = 'pending' AND event_type = $1 ORDER BY created_at, outbox_id LIMIT $2 FOR UPDATE SKIP LOCKED`,
      [PARTY_RESTRICTION_CHANGED, BATCH],
    );
    let done = 0;
    for (const row of rows) {
      try {
        await publisher.publish({
          event_id: row.event_id, event_type: row.event_type, timestamp: row.created_at.toISOString(), aggregate_id: row.aggregate_id,
          actor_id: row.headers?.actor_id ?? null, anonymous_alias: null, correlation_id: null, schema_version: row.schema_version, payload: row.payload,
        });
      } catch (err) {
        await client.query(`UPDATE outbox_message SET attempt_count = attempt_count + 1, last_error = $2 WHERE outbox_id = $1`,
          [row.outbox_id, String((err as Error)?.message ?? err).slice(0, 300)]);
        return { sent: done, failure: err };
      }
      await client.query(
        `UPDATE outbox_message SET status = 'published', published_at = clock_timestamp(), attempt_count = attempt_count + 1 WHERE outbox_id = $1`,
        [row.outbox_id]);
      done += 1;
    }
    return { sent: done, failure: null };
  });
  if (failure) throw failure;
  return sent;
}

/** Checks the passports every minute, and sends what is recorded only when `events` is true. */
export function startPartyRestrictionWorker(events: boolean): () => Promise<void> {
  const sender = keepSender<Publisher>(
    () => {
      const url = process.env.RABBITMQ_URL;
      if (!url) throw new Error("RABBITMQ_URL missing");
      return createEventPublisher<Envelope>(
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        { url, exchange: "hamsu.domain", connect: (to, options) => require("amqplib").connect(to, options) },
        { mustBeRouted: () => true, connectionName: `${SERVICE} publisher` },
      );
    },
    publishRestrictions,
    { pollMs: POLL_MS },
  );
  // A failure that lasts is logged once.
  const last: Record<string, string> = {};
  const attempt = async (step: string, work: () => Promise<unknown>) => {
    let state = "ok";
    try {
      await work();
    } catch (err) {
      state = String((err as Error)?.message ?? err).slice(0, 200);
    }
    if (state !== "ok" && state !== last[step]) logError(SERVICE, "party_restriction_failed", { step, error: state });
    // The sender does nothing while it waits for its next attempt: that is no success.
    if (state !== "ok" || step === "check") last[step] = state;
  };
  let undecided = 0;
  const check = async () => {
    const outcome = await applyPassportExpiry();
    if (outcome.changed > 0 || outcome.undecided !== undecided) logInfo(SERVICE, "party_restriction_check", outcome);
    undecided = outcome.undecided;
  };
  let stopped = false;
  let checkedAt = -Infinity;
  let timer: NodeJS.Timeout | null = null;
  let running: Promise<void> = Promise.resolve();
  const pass = async () => {
    if (performance.now() - checkedAt >= CHECK_MS) {
      checkedAt = performance.now();
      await attempt("check", check);
    }
    if (events) await attempt("publish", sender.tick);
    if (!stopped) timer = setTimeout(run, POLL_MS);
  };
  const run = () => void (running = pass());
  run();
  return async () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    await running;
    await sender.close();
  };
}

/**
 * The passports are always checked, so a renewal ends a recorded expiry whether or not anybody is told. Sending is off unless
 * the switch is exactly "true"; changes recorded meanwhile wait in the outbox.
 */
@Injectable()
export class PartyRestrictionWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private stop: (() => Promise<void>) | null = null;

  onApplicationBootstrap(): void {
    const enabled = process.env.PARTY_RESTRICTION_EVENTS_ENABLED === "true";
    logInfo(SERVICE, "party_restriction_events", { enabled });
    this.stop = startPartyRestrictionWorker(enabled);
  }

  async onModuleDestroy(): Promise<void> {
    await this.stop?.();
    this.stop = null;
  }
}
