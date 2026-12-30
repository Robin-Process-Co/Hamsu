/** The consumer of identity events. Off unless switched on. */
import { describeUnexpectedError, keepConsumer, logInfo } from "@hamsu/shared";
import { startAlertConsumer } from "../infra/amqp";
import { applyIdentityEvent, IDENTITY_EVENTS, IDENTITY_QUEUE } from "./notices";

export const identityNoticesEnabled = (): boolean => process.env.NOTIFICATION_IDENTITY_NOTICES_ENABLED === "true";

/** While it is off the queue is not declared, so no event is kept for later. Returns the stop. */
export function startIdentityConsumer(url: string): () => Promise<void> {
  if (!identityNoticesEnabled()) return async () => undefined;
  return keepConsumer(
    (onClosed) => startAlertConsumer(url, async (envelope) => {
      const result = await applyIdentityEvent(envelope);
      logInfo("notification-service", "identity_event_applied", { result });
    }, { onClosed, queue: IDENTITY_QUEUE, keys: IDENTITY_EVENTS, onState: () => undefined, connectionName: `${IDENTITY_QUEUE} consumer` }),
    (err) => logInfo("notification-service", "identity_consumer_unavailable", describeUnexpectedError(err)),
  );
}
