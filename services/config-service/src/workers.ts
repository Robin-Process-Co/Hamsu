import { createPublisher } from "./infra/amqp";
import { publishPending, type Publisher } from "./infra/outbox";

function log(event: string, extra: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ service: "config-service", event, ...extra }));
}

/**
 * Outbox publisher (Decision D-065). A version is committed before its event is sent, so
 * a broker outage delays the event and never loses a publication; consumers also reconcile
 * through the API.
 */
export function startWorkers(): () => Promise<void> {
  const pollMs = Number(process.env.WORKER_POLL_MS || 500);
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;
  let publisher: { publish: Publisher; close: () => Promise<void> } | null = null;
  // After a failure the next attempt waits longer, up to 30 s; a success returns to the poll interval.
  let failures = 0;
  const tick = async () => {
    if (stopped) return;
    try {
      publisher ??= await createPublisher();
      await publishPending(publisher.publish);
      failures = 0;
    } catch (err) {
      failures += 1;
      await publisher?.close().catch(() => undefined);
      publisher = null;
      log("worker_error", { worker: "outbox", error: String((err as Error).message || err).slice(0, 300) });
    }
    if (!stopped) timer = setTimeout(tick, Math.min(pollMs * 2 ** Math.min(failures, 10), Math.max(pollMs, 30_000)));
  };
  timer = setTimeout(tick, pollMs);
  log("workers_started");
  return async () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    await publisher?.close().catch(() => undefined);
  };
}
