/**
 * Probe of the alert path from outside it (D-178): broker, notification-service, its consumer
 * and delivery worker, and the queues; and every dead-letter queue of the broker, whoever owns it
 * (D-208: any message is an alert). One run per call; it prints states, queue names and counts only.
 *
 * Arguments: the names of the queues that must have a consumer. A queue that does not exist is
 * reported as "absent" in the counts: not an error and not 0.
 * Exit code: 0 fine; 1 something is wrong (a message in a dead-letter queue, a lost consumer,
 * a backlog); 2 the broker or the service could not be read, or the probe itself failed.
 * Not deployed and not scheduled: where it runs, its channel and recipients are open.
 *
 * A probe on the same host cannot report that host's outage, and nothing here can report that
 * the probe itself stopped: the receiver has to treat a missing report as a failure.
 *
 * MONITOR_SERVICE_URL   base URL of notification-service
 * MONITOR_BROKER_URL    base URL of the RabbitMQ management API
 * MONITOR_BROKER_USER, MONITOR_BROKER_PASSWORD_FILE
 *                      a broker login of its own with the `monitoring` tag that may only read;
 *                      never the application's login. No such login exists yet.
 * MONITOR_STATE_FILE    remembers the last failures, to report recovery
 * MONITOR_REPORT_URL    optional https receiver of each report (outbound only)
 * MONITOR_REPORT_KEY_FILE  32+ character key that signs each report; without it nothing is sent
 * MONITOR_REPORT_KEY_ID    names that key, so a receiver can hold two during a rotation
 */
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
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
    const queues = new Map(listed.map((q) => [q.name, q]));
    // A dead-letter queue whose count is not given is unreadable, not empty.
    if (listed.some((q) => q.name.endsWith(".dlq") && typeof q.messages !== "number")) failures.push("broker_unreachable");
    const count = (name) => (queues.has(name) ? queues.get(name).messages ?? 0 : "absent");
    counts.queueDepth = count(QUEUE);
    counts.deadLettered = count(`${QUEUE}.dlq`);
    if (queues.has(QUEUE) && !queues.get(QUEUE).consumers) failures.push("consumer_absent");
    if (counts.queueDepth > limits.queueDepth) failures.push("queue_backlog");
    if (counts.deadLettered > 0) failures.push("dead_letters");
    // One failure per queue, so that each is reported and recovers on its own.
    for (const name of [...queues.keys()].sort()) {
      if (!name.endsWith(".dlq") || name === `${QUEUE}.dlq` || !(queues.get(name).messages > 0)) continue;
      counts[name] = queues.get(name).messages;
      failures.push(`dead_letters:${name}`);
    }
    for (const name of consumers) {
      counts[name] = count(name);
      counts[`${name}.dlq`] = count(`${name}.dlq`);
      if (queues.has(name) && !queues.get(name).consumers) failures.push(`consumer_absent:${name}`);
    }
  } catch {
    failures.push("broker_unreachable");
  }

  try {
    const status = await read(`${serviceUrl}/internal/v1/ops/status`);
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
    } catch {
      // The first run has no state.
    }
  }
  const incidents = correlate(open, result.failures);
  if (env.MONITOR_STATE_FILE) writeFileSync(env.MONITOR_STATE_FILE, JSON.stringify(incidents));
  const report = {
    at: new Date().toISOString(), ...result, ...transitions(Object.keys(open), result.failures),
    incidents: { ...open, ...incidents },
  };
  const body = JSON.stringify(report);
  console.log(body);
  if (env.MONITOR_REPORT_URL) {
    let key = "";
    try {
      key = readFileSync(env.MONITOR_REPORT_KEY_FILE ?? "", "utf8").trim();
    } catch {
      // No key: nothing leaves.
    }
    const request = signedRequest(env.MONITOR_REPORT_URL, key, body, env.MONITOR_REPORT_KEY_ID);
    if (!request) console.error("report not sent: https and a signing key are required");
    else {
      await fetch(env.MONITOR_REPORT_URL, { ...request, signal: AbortSignal.timeout(TIMEOUT_MS) })
        .catch(() => console.error("report not delivered"));
    }
  }
  process.exitCode = exitCode(result.failures);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // A fixed text: an error's own message can carry a path or an address.
  await main().catch(() => {
    console.error("probe failed");
    process.exitCode = 2;
  });
}
