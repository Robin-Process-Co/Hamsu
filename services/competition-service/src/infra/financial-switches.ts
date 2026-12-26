import { unavailable } from "./errors";

/**
 * Switches for financial surfaces that are built but not accepted for operation.
 *
 * Each is off unless its variable is exactly "true"; any other value, and no value, is off.
 * They are read from the environment of the process and from nowhere else: no request,
 * header or stored setting turns one on. Turning one on is a deployment decision that needs
 * the owner's activation approval; this code only makes sure nothing opens by accident when
 * a dependency (an event publisher, the identity service) becomes available.
 */
const on = (name: string): boolean => process.env[name] === "true";

/**
 * Application of `payment.confirmed` and `payment.confirmation_withdrawn`.
 *
 * While off, these events are held, not applied and not dropped. At start the service binds a
 * durable parking queue (`<inbox>.payment-held`) to the two keys and removes them from its own
 * queue; a payment message that is still in its own queue from an earlier run is moved to the
 * parking queue before it is acknowledged. When the service starts with the switch on, its own
 * queue is bound again, the parking queue is unbound, and everything it holds is applied, once
 * per event.
 *
 * What this does not cover: an event published before this service ever declared the parking
 * queue on that broker is routed nowhere and is lost by the broker. contract-service has no
 * publisher of these events and no resend today; building one is an activation condition. So
 * is this, before any publisher starts: the parking queue with both bindings is confirmed on
 * the broker. Starting the service is not enough for that: without `EVENT_DEDUP_TTL_SECONDS`
 * the consumer does not connect, and with `RUN_WORKERS=false` it does not start, and in both
 * cases the parking queue is never declared.
 */
export const paymentEventsEnabled = (): boolean => on("FINANCIAL_PAYMENT_EVENTS_ENABLED");

/** The payer's invoice detail read. While off the route answers 503 before it reads anything. */
export function requireInvoiceDetailRead(): void {
  if (!on("FINANCIAL_INVOICE_DETAIL_READ_ENABLED")) {
    throw unavailable("FINANCIAL_READ_DISABLED", "This read is not enabled");
  }
}
