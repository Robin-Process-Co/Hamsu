/**
 * Probe of the alert path from outside it (D-178): broker, notification-service, its consumer
 * and delivery worker, and the queues; and every dead-letter queue of the broker, whoever owns it
 * (D-208: any message is an alert). One run per call; it prints states, queue names and counts only.
 *
 * Arguments: the names of the queues that must exist and have a consumer. A queue that does not
 * exist reads "absent" in the counts, never 0; it is a failure when it must exist (a named one,
 * or this path's own two), and not when it is only some consumer's dead-letter queue.
 * Exit code: 0 fine; 1 something is wrong (a message in a dead-letter queue, a lost queue or
 * consumer, a backlog); 2 the broker or the service could not be read, or the probe itself
 * failed; 3 the report could not be delivered.
 * On a stage host queue-alert.mjs asks it every five minutes and mails what it finds.
 *
 * A probe on the same host cannot report that host's outage, and nothing here can report that
 * the probe itself stopped: the receiver has to treat a missing report as a failure.
 *
 * MONITOR_SERVICE_URL   base URL of notification-service
 * MONITOR_BROKER_URL    base URL of the RabbitMQ management API
 * MONITOR_BROKER_USER, MONITOR_BROKER_PASSWORD_FILE
 *                      a broker login of its own with the `monitoring` tag that may only read;
 *                      never the application's login (broker-provision.sh makes it on a stage host).
 * MONITOR_STATE_FILE    remembers the last failures, to report recovery
 * MONITOR_REPORT_URL    optional https receiver of each report (outbound only)
 * MONITOR_REPORT_KEY_FILE  32+ character key that signs each report; without it nothing is sent
 * MONITOR_REPORT_KEY_ID    names that key, so a receiver can hold two during a rotation
 */
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Proposed thresholds, not approved. */
export const THRESHOLDS = { heartbeatSeconds: 120, oldestDueSeconds: 900, queueDepth: 100 };
const QUEUE = "notification.config-sync";
const TIMEOUT_MS = 5000;

export async function probe({ serviceUrl, brokerUrl, brokerAuth, consumers = [], fetchImpl = fetch, limits = THRESHOLDS }) {
  const failures = [];
  const counts = {};
  const read = async (url, headers) => {
    const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error("bad status");
    return res.json();
  };

  try {
    const listed = await read(`${brokerUrl}/api/queues/%2F?columns=name,messages,consumers`, { authorization: brokerAuth });
    // A broker that lists no queue at all, or an answer in another shape (a page), says nothing.
    if (!Array.isArray(listed) || !listed.length) throw new Error("no queues");
    const queues = new Map(listed.map((q) => [q.name, q]));
    const needed = [QUEUE, ...consumers];
    // A count that is not given is unreadable, never 0.
    const unreadable = (name) => {
      const q = queues.get(name);
      return q !== undefined && (typeof q.messages !== "number" || (needed.includes(name) && typeof q.consumers !== "number"));
    };
    if ([...queues.keys()].some((name) => (name.endsWith(".dlq") || needed.includes(name)) && unreadable(name))) {
      throw new Error("no counts");
    }
    const count = (name) => queues.get(name)?.messages ?? "absent";
    counts.queueDepth = count(QUEUE);
    counts.deadLettered = count(`${QUEUE}.dlq`);
    for (const name of [QUEUE, `${QUEUE}.dlq`]) if (!queues.has(name)) failures.push(`queue_absent:${name}`);
    if (queues.get(QUEUE)?.consumers === 0) failures.push("consumer_absent");
    if (counts.queueDepth > limits.queueDepth) failures.push("queue_backlog");
    if (counts.deadLettered > 0) failures.push("dead_letters");
    // One failure per queue, so that each is reported and recovers on its own.
    for (const name of [...queues.keys()].sort()) {
      if (!name.endsWith(".dlq") || name === `${QUEUE}.dlq` || queues.get(name).messages === 0) continue;
      counts[name] = queues.get(name).messages;
      failures.push(`dead_letters:${name}`);
    }
    for (const name of consumers) {
      counts[name] = count(name);
      counts[`${name}.dlq`] = count(`${name}.dlq`);
      if (!queues.has(name)) failures.push(`queue_absent:${name}`);
      else if (queues.get(name).consumers === 0) failures.push(`consumer_absent:${name}`);
    }
  } catch {
    failures.push("broker_unreachable");
  }

  try {
    const status = await read(`${serviceUrl}/internal/v1/ops/status`);
    // A partial answer is unreadable: a field that is missing is neither null nor 0.
    const number = (v) => typeof v === "number";
    const orNull = (v, is) => v === null || is(v);
    if (!(typeof status.consumerConnected === "boolean" && number(status.dueDeliveries) && number(status.unknownDeliveries)
      && orNull(status.deliveryHeartbeatAgeSeconds, number) && orNull(status.oldestDueSeconds, number)
      && orNull(status.marketConsumerConnected, (v) => typeof v === "boolean"))) throw new Error("partial status");
    Object.assign(counts, { dueDeliveries: status.dueDeliveries, unknownDeliveries: status.unknownDeliveries });
    if (!status.consumerConnected) failures.push("consumer_disconnected");
    if (status.marketConsumerConnected === false) failures.push("market_consumer_disconnected");
    if (status.deliveryHeartbeatAgeSeconds === null || status.deliveryHeartbeatAgeSeconds > limits.heartbeatSeconds) {
      failures.push("delivery_worker_stalled");
    }
    if ((status.oldestDueSeconds ?? 0) > limits.oldestDueSeconds) failures.push("delivery_backlog");
  } catch {
    failures.push("service_unreachable");
  }
  return { failures, counts };
}

/** "Could not read" is never mistaken for "fine", nor for a finding. */
export const exitCode = (failures) =>
  (failures.some((f) => f === "broker_unreachable" || f === "service_unreachable") ? 2 : failures.length ? 1 : 0);

const FROM_SERVICE = ["consumer_disconnected", "market_consumer_disconnected", "delivery_worker_stalled", "delivery_backlog"];

/** Earlier failures that this run could not judge: they stay open and are not reported as recovered. */
export const unjudged = (previous, current) => previous.filter((f) => !current.includes(f)
  && !["broker_unreachable", "service_unreachable"].includes(f)
  && current.includes(FROM_SERVICE.includes(f) ? "service_unreachable" : "broker_unreachable"));

/** What changed since the previous run. */
export const transitions = (previous, current) => ({
  started: current.filter((f) => !previous.includes(f)),
  recovered: previous.filter((f) => !current.includes(f)),
});

/** One id per failure from its first report to its recovery, so a receiver can correlate them. */
export function correlate(open, failures, newId = randomUUID) {
  return Object.fromEntries(failures.map((f) => [f, open[f] ?? newId()]));
}

/** The signature covers the time inside the body, so a receiver can refuse an old report. */
export function signedRequest(url, key, body, keyId = "v1") {
  if (!url.startsWith("https://") || key.length < 32) return null;
  return {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-monitor-key-id": keyId,
      "x-monitor-signature": `sha256=${createHmac("sha256", key).update(body).digest("hex")}`,
    },
    body,
    redirect: "error",
  };
}

async function main() {
  const env = process.env;
  const password = env.MONITOR_BROKER_PASSWORD_FILE ? readFileSync(env.MONITOR_BROKER_PASSWORD_FILE, "utf8").trim() : "";
  const result = await probe({
    serviceUrl: env.MONITOR_SERVICE_URL,
    brokerUrl: env.MONITOR_BROKER_URL,
    brokerAuth: `Basic ${Buffer.from(`${env.MONITOR_BROKER_USER ?? ""}:${password}`).toString("base64")}`,
    consumers: process.argv.slice(2),
  });
  let open = {};
  if (env.MONITOR_STATE_FILE) {
    try {
      open = JSON.parse(readFileSync(env.MONITOR_STATE_FILE, "utf8"));
      // A file from before incident ids holds the failure names only.
      if (Array.isArray(open)) open = correlate({}, open);
      open ??= {};
    } catch {
      // The first run has no state.
    }
  }
  result.failures.push(...unjudged(Object.keys(open), result.failures));
  const incidents = correlate(open, result.failures);
  // A state that cannot be written never hides this run's findings.
  let stateWritten = true;
  try {
    if (env.MONITOR_STATE_FILE) writeFileSync(env.MONITOR_STATE_FILE, JSON.stringify(incidents));
  } catch {
    stateWritten = false;
    console.error("state not written");
  }
  const report = {
    at: new Date().toISOString(), ...result, ...transitions(Object.keys(open), result.failures),
    incidents: { ...open, ...incidents },
  };
  const body = JSON.stringify(report);
  console.log(body);
  process.exitCode = stateWritten ? exitCode(result.failures) : 2;
  if (env.MONITOR_REPORT_URL) {
    let key = "";
    try {
      key = readFileSync(env.MONITOR_REPORT_KEY_FILE ?? "", "utf8").trim();
    } catch {
      // No key: nothing leaves.
    }
    const request = signedRequest(env.MONITOR_REPORT_URL, key, body, env.MONITOR_REPORT_KEY_ID);
    if (!request) console.error("report not sent: https and a signing key are required");
    const delivered = request && await fetch(env.MONITOR_REPORT_URL, { ...request, signal: AbortSignal.timeout(TIMEOUT_MS) })
      .then((res) => res.ok, () => false);
    if (request && !delivered) console.error("report not delivered");
    if (!delivered) process.exitCode = 3;
  }
}

// The resolved path: through a symlink the probe would else end with 0 and check nothing.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  // A fixed text: an error's own message can carry a path or an address.
  await main().catch(() => {
    console.error("probe failed");
    process.exitCode = 2;
  });
}
