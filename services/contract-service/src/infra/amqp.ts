import { type BrokerLimits, createEventPublisher } from "@hamsu/shared";
import type { Envelope, Publisher } from "./outbox";

const EXCHANGE = "hamsu.domain";

/**
 * Publisher for the outbox poller (Decision D-065): persistent, broker-confirmed, and mandatory.
 * Every event of this service states a financial fact, so none may be confirmed into nothing:
 * when no queue is bound for its key the publish fails with `EVENT_UNROUTABLE` and the outbox
 * row stays pending. The publisher starts only when every queue named in
 * `FINANCIAL_PAYMENT_REQUIRED_QUEUES` exists, and each publish is bounded in time.
 */
export async function createPublisher(limits?: Partial<BrokerLimits>): Promise<{ publish: Publisher; close: () => Promise<void> }> {
  const url = process.env.RABBITMQ_URL;
  if (!url) throw new Error("RABBITMQ_URL missing");
  // amqplib is loaded lazily so tests without a broker never need it.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const connect = (to: string, socketOptions: Record<string, unknown>) => require("amqplib").connect(to, socketOptions);
  // The queues that must exist before anything is published: the consumers' own, named by the deployment.
  // Without the list nothing is published: an event sent before its consumer's queue exists would be lost.
  const requiredQueues = (process.env.FINANCIAL_PAYMENT_REQUIRED_QUEUES ?? "").split(",").map((q) => q.trim()).filter(Boolean);
  if (requiredQueues.length === 0) throw new Error("FINANCIAL_PAYMENT_REQUIRED_QUEUES is not configured");
  return createEventPublisher<Envelope>(
    { url, exchange: EXCHANGE, connect },
    { mustBeRouted: () => true, requiredQueues, connectionName: "contract-service publisher", limits },
  );
}
