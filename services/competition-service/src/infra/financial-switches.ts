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
 * Consumption of `payment.confirmed` and `payment.confirmation_withdrawn`.
 *
 * While off, the service does not bind its queue to those two keys, so the broker does not
 * route such messages to it and they are not kept for it. Nothing is lost by that: the
 * confirmations and withdrawals stay recorded in contract-service, which owns them, and
 * before this is turned on they are sent again from there and compared by the ledger
 * reconciliation. A queue that was bound earlier keeps its binding until it is removed by the
 * operator; a message that still arrives is left unacknowledged for redelivery, never applied.
 */
export const paymentEventsEnabled = (): boolean => on("FINANCIAL_PAYMENT_EVENTS_ENABLED");

/** The payer's invoice detail read. While off the route answers 503 before it reads anything. */
export function requireInvoiceDetailRead(): void {
  if (!on("FINANCIAL_INVOICE_DETAIL_READ_ENABLED")) {
    throw unavailable("FINANCIAL_READ_DISABLED", "This read is not enabled");
  }
}
