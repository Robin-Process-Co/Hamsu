import { CONSUMER_DRAIN_MS, keepConsumer, startEventConsumer } from "@hamsu/shared";
import type { Envelope } from "../infra/outbox";
import { fetchPartyRestrictionSnapshot } from "../infra/party-restriction-source";
import {
  applyPartyRestrictionEvent, comparePartyRestrictions, markUnreadableEvent, PARTY_RESTRICTION_CHANGED, PARTY_RESTRICTION_POLICY,
  partyRestrictionSyncEnabled, type PartyRestrictionSnapshot,
} from "./party-restriction";

export { partyRestrictionSyncEnabled };

/** Its own queue, declared and bound by this consumer: a state it cannot read never holds the service's inbox. */
export const PARTY_RESTRICTION_QUEUE = "competition.party-restrictions";

function log(event: string, extra: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ service: "competition-service", event, ...extra }));
}

/**
 * The events bring a change at once; the comparison finds what they missed. Both write the same
 * copy. An event is applied safely more than once (the highest revision wins), so no marker of
 * processed events is needed.
 *
 * A message that is not applied (no handler, not JSON, refused by the consumer) is an event about a
 * restriction that could not be read. The copy is marked unknown before that message leaves the queue:
 * the consumer waits for the mark, and while the mark cannot be written the message is kept and tried
 * again, so it is never parked or acknowledged with the copy still counting as known.
 *
 * `opts` is for tests only: a queue of their own, a snapshot source of their own and a mark that can fail.
 */
export function startPartyRestrictionWorkers(
  opts: {
    queue?: string; fetchSnapshot?: () => Promise<PartyRestrictionSnapshot>; compareMs?: number; maxDeliveries?: number;
    markUnreadable?: () => Promise<void>;
  } = {},
): () => Promise<void> {
  const queue = opts.queue ?? PARTY_RESTRICTION_QUEUE;
  const fetchSnapshot = opts.fetchSnapshot ?? fetchPartyRestrictionSnapshot;
  const compareMs = opts.compareMs ?? PARTY_RESTRICTION_POLICY.compareSeconds * 1000;
  if (!partyRestrictionSyncEnabled()) {
    log("party_restriction_sync", { enabled: false });
    return async () => undefined;
  }
  log("party_restriction_sync", { enabled: true });
  const markUnreadable = opts.markUnreadable ?? markUnreadableEvent;
  // The failure is logged and handed on: the consumer keeps the message until the mark is written.
  const mark = (): Promise<void> =>
    markUnreadable().catch((err: Error) => {
      log("party_restriction_mark_failed", { error: String(err.message).slice(0, 200) });
      throw err;
    });
  const stopConsumer = keepConsumer(
    (onClosed, signal) => {
      const url = process.env.RABBITMQ_URL;
      if (!url) throw new Error("RABBITMQ_URL missing");
      return startEventConsumer<Envelope>(
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        { url, exchange: "hamsu.domain", connect: (to, options) => require("amqplib").connect(to, options) },
        (_consumer, envelope, handler) => handler(envelope),
        {
          queue,
          connectionName: `${queue} consumer`,
          bindings: [PARTY_RESTRICTION_CHANGED],
          handlers: {
            [PARTY_RESTRICTION_CHANGED]: (event) => applyPartyRestrictionEvent(event.payload),
          },
          // An envelope of another type on this queue is acknowledged by the consumer, not refused. What
          // it meant to say is not known either.
          onUnhandled: (message) => {
            log("party_restriction_event_without_handler", message as Record<string, unknown>);
            return mark();
          },
          maxDeliveries: opts.maxDeliveries ?? Number(process.env.EVENT_MAX_DELIVERIES || 10),
          signal,
          onClosed,
          // A message that is not JSON, or an envelope the consumer cannot take, never reaches the handler.
          // It is an event about a restriction that could not be read all the same, so the copy is
          // unknown from here on. An outage (retried in place) is not such a message.
          onFailure: (failure) => {
            log("party_restriction_delivery_failed", failure as Record<string, unknown>);
            return failure.retriedInPlace ? undefined : mark();
          },
          drainMs: CONSUMER_DRAIN_MS,
          onDrainTimeout: (state) => log("party_restriction_drain_timeout", state as Record<string, unknown>),
        },
      );
    },
    (err) => log("party_restriction_consumer_failed", { error: err.message.slice(0, 200) }),
  );

  let stopped = false;
  let timer: NodeJS.Timeout | null = null;
  let last: string | null = null;
  const compare = async () => {
    const outcome = await comparePartyRestrictions(fetchSnapshot);
    const state = outcome.ok ? "ok" : outcome.code;
    // A state that lasts is logged once.
    if (state !== last) log("party_restriction_comparison", { state });
    last = state;
    if (!stopped) timer = setTimeout(run, compareMs);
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
