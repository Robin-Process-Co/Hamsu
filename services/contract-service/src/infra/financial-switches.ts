/**
 * Switch of the financial publisher. Off unless the environment says exactly "true"; it is
 * read from the environment only, never from mutable configuration, and nothing in the
 * repository sets it.
 *
 * While it is off this service opens no broker connection and publishes nothing. Confirmations
 * and withdrawals that were recorded keep their events in the outbox, in order, and they are
 * published when the switch is on.
 */
export const paymentPublisherEnabled = (): boolean => process.env.FINANCIAL_PAYMENT_PUBLISHER_ENABLED === "true";
