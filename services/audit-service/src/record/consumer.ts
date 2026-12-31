import { type BrokerAccess, CONSUMER_DRAIN_MS, keepConsumer, startEventConsumer } from "@hamsu/shared";
import { AUDIT_RECORDED, AuditRefused, recordAudit, type Envelope } from "./audit-record";

const EXCHANGE = "hamsu.domain";
export const AUDIT_QUEUE = "audit-service.inbox";
/** The two forms of failureText. A message that cannot be read never gets that far. */
const FAILURE = /^(audit\.recorded: |not recorded \()/;

function log(event: string, extra: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ service: "audit-service", event, ...extra }));
}

/**
 * What a failure may say in the log: a refusal of the contract in its own words, anything else by its code
 * alone. The words of a database or a parser can repeat a value of the message.
 */
export function failureText(err: unknown): string {
  if (err instanceof AuditRefused) return err.message;
  const code = (err as { code?: unknown } | null)?.code;
  return `not recorded (${typeof code === "string" && /^[A-Z0-9_]{1,40}$/.test(code) ? code : "no code"})`;
}
async function record(envelope: Envelope): Promise<void> {
  try {
    await recordAudit(envelope);
  } catch (err) {
    throw new AuditRefused(failureText(err));
  }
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
        handlers: { [AUDIT_RECORDED]: record },
        signal,
        connectionName: `${AUDIT_QUEUE} consumer`,
        onUnhandled: (message) => log("event_without_handler", { eventId: message.eventId }),
        onClosed: () => {
          log("event_consumer_closed");
          onClosed();
        },
        onFailure: (failure) => log("event_delivery_failed", { eventId: failure.eventId, error: FAILURE.test(failure.error) ? failure.error : "unreadable message", retriedInPlace: failure.retriedInPlace }),
        drainMs: CONSUMER_DRAIN_MS,
        onDrainTimeout: (state) => log("event_drain_timeout", state),
        maxDeliveries: Number(process.env.EVENT_MAX_DELIVERIES || 10),
      }),
    (err) => log("worker_error", { worker: "audit_record_consumer", error: String(err.message).slice(0, 300) }),
  );
}
