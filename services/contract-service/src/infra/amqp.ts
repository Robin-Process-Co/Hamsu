import { type BrokerLimits, createEventPublisher } from "@hamsu/shared";
import type { Envelope, Publisher } from "./outbox";

const EXCHANGE = "hamsu.domain";

/**
 * Publisher for the outbox poller (Decision D-065): persistent, broker-confirmed, and mandatory.
 * Every event of this service states a financial fact, so none may be confirmed into nothing:
 * when no queue is bound for its key the publish fails with `EVENT_UNROUTABLE` and the outbox
 * row stays pending.
 */
export async function createPublisher(limits?: Partial<BrokerLimits>): Promise<{ publish: Publisher; close: () => Promise<void> }> {
  const url = process.env.RABBITMQ_URL;
  if (!url) throw new Error("RABBITMQ_URL missing");
  // amqplib is loaded lazily so tests without a broker never need it.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const connect = (to: string, socketOptions: Record<string, unknown>) => require("amqplib").connect(to, socketOptions);
  return createEventPublisher<Envelope>({ url, exchange: EXCHANGE, connect }, { mustBeRouted: () => true, connectionName: "contract-service publisher", limits });
}
