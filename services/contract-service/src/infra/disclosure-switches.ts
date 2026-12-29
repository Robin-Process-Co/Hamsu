/**
 * Switches of the counterparty disclosure of Decision D-291. Each is off unless the environment says
 * exactly "true"; they are read from the environment only, never from mutable configuration.
 *
 * - The read: the public counterparty route. While it is off the route answers 503 to everyone.
 * - The consumer: writes the transaction record from `allocation.established`. It discloses nothing.
 *   While it is off this service opens no consumer connection and declares no queue.
 */
export const counterpartyReadEnabled = (): boolean => process.env.COUNTERPARTY_READ_ENABLED === "true";
export const allocationRecordConsumerEnabled = (): boolean => process.env.ALLOCATION_RECORD_CONSUMER_ENABLED === "true";
