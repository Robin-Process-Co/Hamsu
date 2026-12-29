import { type BrokerAccess, CONSUMER_DRAIN_MS, keepConsumer, startEventConsumer } from "@hamsu/shared";
import { allocationRecordConsumerEnabled } from "../infra/disclosure-switches";
import type { Envelope } from "../infra/outbox";
import { recordEstablished } from "./allocation-transaction";

const EXCHANGE = "hamsu.domain";
export const ALLOCATION_QUEUE = "contract.allocations";
export const ALLOCATION_ESTABLISHED = "allocation.established";

function log(event: string, extra: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ service: "contract-service", event, ...extra }));
}

/** Broker access of the consumer. amqplib is loaded lazily so tests without a broker never need it. */
function access(): BrokerAccess {
  const url = process.env.RABBITMQ_URL;
  if (!url) throw new Error("RABBITMQ_URL missing");
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return { url, exchange: EXCHANGE, connect: (to, socketOptions) => require("amqplib").connect(to, socketOptions) };
}

/**
 * The consumer that writes the transaction record (Decision D-291), only while its switch is on.
 * One queue of this service, bound to one event by name. The record itself decides whether an event
 * was applied (its primary key and its source event id), so no marker outside PostgreSQL is used and
 * a repeated delivery changes nothing. A failure is reported by event id, never with the payload.
 */
export function startAllocationRecordConsumer(): () => Promise<void> {
  if (!allocationRecordConsumerEnabled()) {
    log("allocation_record_consumer_disabled");
    return async () => undefined;
  }
  log("allocation_record_consumer_started");
  return keepConsumer(
    (onClosed, signal) =>
      startEventConsumer<Envelope>(access(), (_consumer, envelope, handler) => handler(envelope), {
        queue: ALLOCATION_QUEUE,
        bindings: [ALLOCATION_ESTABLISHED],
        handlers: { [ALLOCATION_ESTABLISHED]: async (envelope) => void (await recordEstablished(envelope)) },
        signal,
        connectionName: `${ALLOCATION_QUEUE} consumer`,
        onUnhandled: (message) => log("event_without_handler", { eventId: message.eventId }),
        onClosed: () => {
          log("event_consumer_closed");
          onClosed();
        },
        onFailure: (failure) => log("event_delivery_failed", { eventId: failure.eventId, error: failure.error.slice(0, 300), retriedInPlace: failure.retriedInPlace }),
        drainMs: CONSUMER_DRAIN_MS,
        onDrainTimeout: (state) => log("event_drain_timeout", state),
        maxDeliveries: Number(process.env.EVENT_MAX_DELIVERIES || 10),
      }),
    (err) => log("worker_error", { worker: "allocation_consumer", error: String(err.message).slice(0, 300) }),
  );
}
