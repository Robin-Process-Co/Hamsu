import { logInfo } from "@hamsu/shared";
import { ContractViolation, SYNC_EVENTS } from "../alerts/contract";
import { setConsumerConnected } from "../ops/status";

const EXCHANGE = "hamsu.domain";
export const ALERT_QUEUE = "notification.config-sync";
/** With the pause below, a database outage of some hours dead-letters nothing. */
const DELIVERY_LIMIT = 1000;
const RETRY_PAUSE_MS = 10_000;

/**
 * Consumes the synchronization alerts from this service's own durable queue, bound to the
 * three event names only. A message that breaks the contract is dead-lettered at once;
 * any other failure is retried. Reconnects when the broker connection is lost.
 */
export async function startAlertConsumer(
  url: string,
  handler: (envelope: unknown) => Promise<void>,
  options: { queue?: string; retryPauseMs?: number } = {},
): Promise<() => Promise<void>> {
  const queue = options.queue ?? ALERT_QUEUE;
  const dlq = `${queue}.dlq`;
  const pause = options.retryPauseMs ?? RETRY_PAUSE_MS;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const amqp = require("amqplib");
  let stopped = false;
  let connection: any; // eslint-disable-line @typescript-eslint/no-explicit-any

  const connect = async (): Promise<void> => {
    connection = await amqp.connect(url);
    connection.on("error", () => undefined);
    connection.on("close", () => {
      setConsumerConnected(false);
      if (!stopped) reconnect();
    });
    const channel = await connection.createChannel();
    await channel.assertExchange(EXCHANGE, "topic", { durable: true });
    await channel.assertQueue(dlq, { durable: true });
    await channel.assertQueue(queue, {
      durable: true,
      arguments: {
        "x-dead-letter-exchange": "", "x-dead-letter-routing-key": dlq,
        "x-queue-type": "quorum", "x-delivery-limit": DELIVERY_LIMIT,
      },
    });
    for (const key of SYNC_EVENTS) await channel.bindQueue(queue, EXCHANGE, key);
    await channel.prefetch(1);
    await channel.consume(queue, async (message: { content: Buffer } | null) => {
      if (!message) return;
      try {
        let envelope: unknown;
        try {
          envelope = JSON.parse(message.content.toString("utf8"));
        } catch {
          throw new ContractViolation("Message is not JSON");
        }
        await handler(envelope);
        channel.ack(message);
      } catch (err) {
        const permanent = err instanceof ContractViolation;
        logInfo("notification-service", permanent ? "alert_dead_lettered" : "alert_retry", {
          error: String((err as Error).message).slice(0, 200),
        });
        if (!permanent) await new Promise((resolve) => setTimeout(resolve, pause));
        channel.nack(message, false, !permanent);
      }
    });
    setConsumerConnected(true);
  };

  function reconnect(): void {
    setTimeout(() => {
      if (stopped) return;
      connect().catch((err) => {
        logInfo("notification-service", "alert_consumer_unavailable", { error: String(err.message).slice(0, 200) });
        reconnect();
      });
    }, pause);
  }

  await connect().catch((err) => {
    logInfo("notification-service", "alert_consumer_unavailable", { error: String(err.message).slice(0, 200) });
    reconnect();
  });
  return async () => {
    stopped = true;
    await connection?.close().catch(() => undefined);
  };
}
