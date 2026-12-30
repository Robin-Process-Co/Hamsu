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
 * `opts` is for tests only: a queue of their own and a snapshot source of their own.
 */
export function startPartyRestrictionWorkers(
  opts: { queue?: string; fetchSnapshot?: () => Promise<PartyRestrictionSnapshot>; compareMs?: number; maxDeliveries?: number } = {},
): () => Promise<void> {
  const queue = opts.queue ?? PARTY_RESTRICTION_QUEUE;
  const fetchSnapshot = opts.fetchSnapshot ?? fetchPartyRestrictionSnapshot;
  const compareMs = opts.compareMs ?? PARTY_RESTRICTION_POLICY.compareSeconds * 1000;
  if (!partyRestrictionSyncEnabled()) {
    log("party_restriction_sync", { enabled: false });
    return async () => undefined;
  }
  log("party_restriction_sync", { enabled: true });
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
            void markUnreadableEvent().catch((err: Error) => log("party_restriction_mark_failed", { error: String(err.message).slice(0, 200) }));
          },
          maxDeliveries: opts.maxDeliveries ?? Number(process.env.EVENT_MAX_DELIVERIES || 10),
          signal,
          onClosed,
          // A message that is not JSON, or an envelope the consumer cannot take, never reaches the handler.
          // It is an event about a restriction that could not be read all the same, so the copy is
          // unknown from here on. An outage (retried in place) is not such a message.
          onFailure: (failure) => {
            log("party_restriction_delivery_failed", failure as Record<string, unknown>);
            if (!failure.retriedInPlace) {
              void markUnreadableEvent().catch((err: Error) => log("party_restriction_mark_failed", { error: String(err.message).slice(0, 200) }));
            }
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
