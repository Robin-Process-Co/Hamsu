import { type BrokerAccess, CONSUMER_DRAIN_MS, keepConsumer, startEventConsumer } from "@hamsu/shared";
import { AUDIT_RECORDED, recordAudit, type Envelope } from "./audit-record";

const EXCHANGE = "hamsu.domain";
export const AUDIT_QUEUE = "audit-service.inbox";

function log(event: string, extra: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ service: "audit-service", event, ...extra }));
}

/** Broker access of the consumer. amqplib is loaded lazily so tests without a broker never need it. */
function access(): BrokerAccess {
  const url = process.env.RABBITMQ_URL;
  if (!url) throw new Error("RABBITMQ_URL missing");
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return { url, exchange: EXCHANGE, connect: (to, socketOptions) => require("amqplib").connect(to, socketOptions) };
}

/**
 * The consumer that writes the central audit record, only while `AUDIT_RECORD_CONSUMER_ENABLED` is exactly
 * "true"; off, it opens no connection and declares no queue. The record itself decides whether an event was
 * applied (its primary key is the event id), so no marker outside PostgreSQL is used. A failure is
 * reported by event id, never with the payload.
 */
export function startAuditRecordConsumer(): () => Promise<void> {
  if (process.env.AUDIT_RECORD_CONSUMER_ENABLED !== "true") {
    log("audit_record_consumer_disabled");
    return async () => undefined;
  }
  log("audit_record_consumer_started");
  return keepConsumer(
    (onClosed, signal) =>
      startEventConsumer<Envelope>(access(), (_consumer, envelope, handler) => handler(envelope), {
        queue: AUDIT_QUEUE,
        bindings: [AUDIT_RECORDED],
        handlers: { [AUDIT_RECORDED]: async (envelope) => void (await recordAudit(envelope)) },
        signal,
        connectionName: `${AUDIT_QUEUE} consumer`,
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
    (err) => log("worker_error", { worker: "audit_record_consumer", error: String(err.message).slice(0, 300) }),
  );
}
