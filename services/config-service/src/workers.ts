import { keepSender } from "@hamsu/shared";
import { createPublisher } from "./infra/amqp";
import { publishPending } from "./infra/outbox";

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
  let running: Promise<void> | null = null;
  // The same sender as the marketplace services: after a failure the next attempt waits longer, up to 30 s.
  const sender = keepSender(() => createPublisher(), (publisher) => publishPending(publisher.publish), { pollMs });
  const tick = async () => {
    if (stopped) return;
    running = sender.tick().catch((err) => {
      log("worker_error", { worker: "outbox", error: String((err as Error).message || err).slice(0, 300) });
    });
    await running;
    if (!stopped) timer = setTimeout(tick, pollMs);
  };
  timer = setTimeout(tick, pollMs);
  log("workers_started");
  return async () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    // A pass in progress ends first (its confirmation has a time limit), then the connection is closed.
    await running;
    await sender.close();
  };
}
