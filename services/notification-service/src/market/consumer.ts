/** The consumer of marketplace events. Off unless switched on. */
import { describeUnexpectedError, keepConsumer, logInfo } from "@hamsu/shared";
import { startAlertConsumer } from "../infra/amqp";
import { setMarketConsumerConnected } from "../ops/status";
import { applyMarketEvent, INVOICE_EVENT, invoiceNoticesEnabled, MARKET_EVENTS, MARKET_QUEUE, paymentNoticesEnabled, SETTLEMENT_EVENT } from "./notices";
import { httpRecipientsPort } from "./recipients";

export const marketNoticesEnabled = (): boolean => process.env.NOTIFICATION_MARKET_NOTICES_ENABLED === "true";

/** While it is off the queue is not declared, so no event is kept for later. Returns the stop. */
export function startMarketConsumer(url: string): () => Promise<void> {
  if (!marketNoticesEnabled()) return async () => undefined;
  return keepConsumer(
    (onClosed) => startAlertConsumer(url, async (envelope) => {
      const result = await applyMarketEvent(envelope, httpRecipientsPort);
      logInfo("notification-service", "market_event_applied", { result });
    }, { onClosed, queue: MARKET_QUEUE, keys: [...MARKET_EVENTS, ...(invoiceNoticesEnabled() ? [INVOICE_EVENT] : []), ...(paymentNoticesEnabled() ? [SETTLEMENT_EVENT] : [])], onState: setMarketConsumerConnected, connectionName: `${MARKET_QUEUE} consumer` }),
    (err) => logInfo("notification-service", "market_consumer_unavailable", describeUnexpectedError(err)),
  );
}
