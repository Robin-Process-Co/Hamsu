import { logInfo, describeUnexpectedError } from "@hamsu/shared";
import { ContractViolation, SYNC_EVENTS } from "../alerts/contract";
import { setConsumerConnected } from "../ops/status";

const EXCHANGE = "hamsu.domain";
export const ALERT_QUEUE = "notification.config-sync";
/** With the pause below, a database outage of some hours dead-letters nothing. */
const DELIVERY_LIMIT = 1000;
const RETRY_PAUSE_MS = 10_000;

const CONNECT_TIMEOUT_MS = 10_000;

/**
 * Consumes the synchronization alerts from this service's own durable queue, bound to the
 * three event names only. A message that breaks the contract is dead-lettered at once;
 * any other failure is retried. Resolves to the close function; `onClosed` is told once
 * when the channel is gone, and `keepConsumer` of the shared package then starts again.
 */
export async function startAlertConsumer(
  url: string,
  handler: (envelope: unknown) => Promise<void>,
  options: {
    queue?: string;
    /** The routing keys bound to the queue; the three alerts when absent. */
    keys?: readonly string[];
    /** Told whether the consumer is connected; the health of the alert consumer when absent. */
    onState?: (connected: boolean) => void;
    retryPauseMs?: number;
    /** How often a failed message is handed back before it is dead-lettered. */
    deliveryLimit?: number;
    onClosed?: () => void;
    /** Shown by the broker for this connection. */
    connectionName?: string;
  } = {},
): Promise<() => Promise<void>> {
  const queue = options.queue ?? ALERT_QUEUE;
  const dlq = `${queue}.dlq`;
  const setState = options.onState ?? setConsumerConnected;
  const pause = options.retryPauseMs ?? RETRY_PAUSE_MS;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const amqp = require("amqplib");
  const connection = await amqp.connect(url, {
    timeout: CONNECT_TIMEOUT_MS,
    ...(options.connectionName ? { clientProperties: { connection_name: options.connectionName } } : {}),
  });
  // Without a listener an "error" event of the connection or the channel ends the process.
  connection.on("error", () => undefined);
  try {
    const channel = await connection.createChannel();
    channel.on("error", () => undefined);
    let gone = false;
    const onGone = () => {
      if (gone) return;
      gone = true;
      setState(false);
      // The broker may close the channel alone: its connection is closed too.
      void connection.close().catch(() => undefined);
      options.onClosed?.();
    };
    channel.on("close", onGone);
    connection.on("close", onGone);
    // On a channel that has closed meanwhile, ack and nack throw. The broker redelivers
    // what was not acknowledged; left uncaught, the rejection would end the process.
    const settle = (answer: () => void) => {
      try {
        answer();
      } catch {
        /* channel closed: the message is redelivered */
      }
    };
    await channel.assertExchange(EXCHANGE, "topic", { durable: true });
    await channel.assertQueue(dlq, { durable: true });
    await channel.assertQueue(queue, {
      durable: true,
      arguments: {
        "x-dead-letter-exchange": "", "x-dead-letter-routing-key": dlq,
        "x-queue-type": "quorum", "x-delivery-limit": options.deliveryLimit ?? DELIVERY_LIMIT,
      },
    });
    for (const key of options.keys ?? SYNC_EVENTS) await channel.bindQueue(queue, EXCHANGE, key);
    await channel.prefetch(1);
    await channel.consume(queue, async (message: { content: Buffer } | null) => {
      if (!message) {
        // The broker cancelled the consumer: close, so that the caller reconnects.
        await connection.close().catch(() => undefined);
        return;
      }
      try {
        let envelope: unknown;
        try {
          envelope = JSON.parse(message.content.toString("utf8"));
        } catch {
          throw new ContractViolation("Message is not JSON");
        }
        await handler(envelope);
        settle(() => channel.ack(message));
      } catch (err) {
        const permanent = err instanceof ContractViolation;
        logInfo("notification-service", permanent ? "alert_dead_lettered" : "alert_retry", {
          // A contract violation is our own text; any other message can carry a value.
          ...(permanent ? { error: (err as Error).message.slice(0, 200) } : describeUnexpectedError(err)),
        });
        if (!permanent) await new Promise((resolve) => setTimeout(resolve, pause));
        // From RabbitMQ 4.3 a `basic.nack` with requeue no longer counts towards the delivery
        // limit; `basic.reject` does, so a message that keeps failing still ends in the DLQ.
        settle(() => (permanent ? channel.nack(message, false, false) : channel.reject(message, true)));
      }
    });
    setState(true);
  } catch (err) {
    await connection.close().catch(() => undefined);
    throw err;
  }
  return async () => {
    await connection.close().catch(() => undefined);
  };
}
