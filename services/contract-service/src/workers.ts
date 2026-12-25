import { createPublisher } from "./infra/amqp";
import { paymentPublisherEnabled } from "./infra/financial-switches";
import { publishPending, type Publisher } from "./infra/outbox";

function log(event: string, extra: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ service: "contract-service", event, ...extra }));
}

/**
 * One pass of the outbox publisher. A publish that fails for any reason but a missing binding
 * means the connection can no longer be trusted: `onBroken` is told, and the caller opens a new one.
 * An event without a bound queue is reported by type and id, never with its payload.
 */
export async function publishOnce(publish: Publisher, onBroken: () => void, report = log, onFailed?: () => void): Promise<number> {
  return publishPending(async (envelope) => {
    try {
      await publish(envelope);
    } catch (err) {
      const message = String((err as Error)?.message ?? err);
      if (message.startsWith("EVENT_UNROUTABLE")) report("payment_event_unroutable", { eventType: envelope.event_type, eventId: envelope.event_id });
      else onBroken();
      onFailed?.();
      throw err;
    }
  });
}

/**
 * Background work of the service: the outbox publisher (D-065), only while its switch is on.
 * Several instances may run; row locks keep each outbox row with one of them at a time.
 */
export function startWorkers(): () => Promise<void> {
  if (!paymentPublisherEnabled()) {
    log("payment_publisher_disabled");
    return async () => undefined;
  }
  const pollMs = Number(process.env.WORKER_POLL_MS || 500);
  // After a pass in which nothing could be published, the next one waits longer: a missing binding or a
  // broker that does not confirm is not asked again twice a second.
  const retryMs = Number(process.env.OUTBOX_RETRY_MS || 15_000);
  // An event without a bound queue is reported once per process, not at every attempt.
  const reported = new Set<string>();
  let wait = pollMs;
  let publisher: { publish: Publisher; close: () => Promise<void> } | null = null;
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;
  let pass: Promise<void> = Promise.resolve();
  const run = async () => {
    try {
      publisher ??= await createPublisher();
      let broken = false;
      let failed = false;
      const current = publisher;
      const sent = await publishOnce(
        // Stop ends the pass at the next row instead of waiting for every row's time limit.
        (envelope) => (stopped ? Promise.reject(new Error("the publisher is stopping")) : current.publish(envelope)),
        () => { broken = true; },
        (event, extra = {}) => {
          const id = String(extra.eventId ?? "");
          if (!reported.has(id)) log(event, extra);
          reported.add(id);
        },
        () => { failed = true; },
      );
      wait = failed && sent === 0 ? retryMs : pollMs;
      if (broken) throw new Error("the broker connection failed during a publish");
    } catch (err) {
      log("worker_error", { worker: "outbox", error: String((err as Error)?.message ?? err).slice(0, 300) });
      wait = retryMs;
      const old = publisher;
      publisher = null;
      await old?.close();
    }
  };
  const schedule = () => {
    if (stopped) return;
    timer = setTimeout(() => { pass = run().then(schedule); }, wait);
  };
  schedule();
  log("payment_publisher_started");
  return async () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    await pass;
    await publisher?.close();
  };
}
