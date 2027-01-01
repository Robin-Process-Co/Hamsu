import { Injectable, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { CONSUMER_DRAIN_MS, createServiceTokenSource, keepConsumer, logError, logInfo, startEventConsumer, type PublishableEvent } from "@hamsu/shared";
import {
  compareFeeDebts, DEBT_CLOSED, DEBT_POSTED, FEE_DEBT_POLICY, type FeeDebt, FeeDebtInvalid, type FeeDebtSnapshot, readFeeDebt, recordFeeDebts, utcTime,
} from "./fee-debt";

const SERVICE = "identity-service";
const INBOX = "identity-service.inbox";
const SCOPE = "hamsu-fee-debt-read";
/** Far above what one snapshot needs; a publisher whose pages never end is an error. */
const MAX_PAGES = 10_000;

type DebtEvent = PublishableEvent & { payload: unknown };

const tokens = createServiceTokenSource(() => ({
  tokenUrl: process.env.SERVICE_TOKEN_URL,
  clientId: process.env.SERVICE_CLIENT_ID,
  secretFile: process.env.SERVICE_CLIENT_SECRET_FILE,
}));

const failed = (code: string) => Object.assign(new Error(code), { feeDebtCode: code });

/** Every page of the publisher's snapshot, or an error: a part of it is never used. */
export async function fetchFeeDebtSnapshot(): Promise<FeeDebtSnapshot> {
  const base = process.env.COMPETITION_INTERNAL_URL?.replace(/\/$/, "");
  if (!base || !tokens.configured()) throw failed("FEE_DEBT_SOURCE_UNCONFIGURED");
  const debts = new Map<string, FeeDebt>();
  let snapshotAt: string | null = null;
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const token = await tokens.get(SCOPE).catch(() => {
      throw failed("FEE_DEBT_TOKEN_UNAVAILABLE");
    });
    const url: string = `${base}/internal/fee-debts/snapshot${cursor === null ? "" : `?cursor=${encodeURIComponent(cursor)}`}`;
    const res = await fetch(url, {
      headers: { authorization: `Bearer ${token}`, accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(5000),
    }).catch(() => {
      throw failed("FEE_DEBT_SOURCE_UNAVAILABLE");
    });
    if (res.status === 401) tokens.forget(SCOPE);
    if (!res.ok) throw failed("FEE_DEBT_SOURCE_REFUSED");
    const body = (await res.json().catch(() => null)) as { snapshot_at?: unknown; debts?: unknown; next_cursor?: unknown } | null;
    if (!body) throw new FeeDebtInvalid("body");
    const at = utcTime(body.snapshot_at, "snapshot_at");
    if (snapshotAt !== null && at !== snapshotAt) throw new FeeDebtInvalid("snapshot_at");
    snapshotAt = at;
    const rows: unknown = body.debts;
    if (!Array.isArray(rows)) throw new FeeDebtInvalid("debts");
    for (const row of rows) {
      const debt = readFeeDebt(row, "snapshot");
      if (debts.has(debt.debt_id)) throw new FeeDebtInvalid("debt_id");
      debts.set(debt.debt_id, debt);
    }
    const next: unknown = body.next_cursor;
    if (next === null) return { snapshotAt, debts: [...debts.values()] };
    // Only an explicit null ends the snapshot.
    if (typeof next !== "string" || next === "" || next === cursor) throw new FeeDebtInvalid("next_cursor");
    cursor = next;
  }
  throw new FeeDebtInvalid("next_cursor");
}

/**
 * The events bring a change at once; the comparison finds what they missed. Both write the same model.
 * An event is applied safely more than once, so no marker of processed events is needed. Without the events the
 * comparison alone keeps the model, and a change shows after the next one; then no broker is used and no queue made.
 */
export function startFeeDebtWorkers(events = true): () => Promise<void> {
  const stopConsumer = !events ? async () => undefined : keepConsumer(
    (onClosed, signal) => {
      const url = process.env.RABBITMQ_URL;
      if (!url) throw new Error("RABBITMQ_URL missing");
      return startEventConsumer<DebtEvent>(
        // Loaded here so that nothing else of the service needs a broker.
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        { url, exchange: "hamsu.domain", connect: (to, options) => require("amqplib").connect(to, options) },
        (_consumer, envelope, handler) => handler(envelope),
        {
          queue: INBOX,
          connectionName: `${INBOX} consumer`,
          bindings: [DEBT_POSTED, DEBT_CLOSED],
          handlers: {
            [DEBT_POSTED]: async (event) => void (await recordFeeDebts([readFeeDebt(event.payload, "posted")])),
            [DEBT_CLOSED]: async (event) => void (await recordFeeDebts([readFeeDebt(event.payload, "closed")])),
          },
          maxDeliveries: Number(process.env.EVENT_MAX_DELIVERIES || 10),
          signal,
          onClosed,
          onFailure: (failure) => logError(SERVICE, "event_delivery_failed", failure),
          drainMs: CONSUMER_DRAIN_MS,
          onDrainTimeout: (state) => logError(SERVICE, "event_drain_timeout", state),
        },
      );
    },
    (err) => logError(SERVICE, "fee_debt_consumer_failed", { error: err.message.slice(0, 200) }),
  );

  let stopped = false;
  let timer: NodeJS.Timeout | null = null;
  let last: string | null = null;
  const compare = async () => {
    const outcome = await compareFeeDebts(fetchFeeDebtSnapshot);
    const state = outcome.ok ? "ok" : outcome.code;
    // A state that lasts is logged once.
    if (state !== last) (outcome.ok ? logInfo : logError)(SERVICE, "fee_debt_comparison", { state });
    last = state;
    if (!stopped) timer = setTimeout(run, FEE_DEBT_POLICY.compareSeconds * 1000);
  };
  let running: Promise<void> = Promise.resolve();
  const run = () => void (running = compare());
  run();
  return async () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    await Promise.all([running, stopConsumer()]);
  };
}

/** "true": events and comparison. "comparison": the comparison alone. Anything else is off, and the state stays unknown. */
@Injectable()
export class FeeDebtWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private stop: (() => Promise<void>) | null = null;

  /** After every module is initialised, so the migrations have run. */
  onApplicationBootstrap(): void {
    const setting = process.env.FEE_DEBT_SYNC_ENABLED;
    const events = setting === "true";
    const enabled = events || setting === "comparison";
    logInfo(SERVICE, "fee_debt_sync", { enabled, events });
    if (enabled) this.stop = startFeeDebtWorkers(events);
  }

  async onModuleDestroy(): Promise<void> {
    await this.stop?.();
    this.stop = null;
  }
}
