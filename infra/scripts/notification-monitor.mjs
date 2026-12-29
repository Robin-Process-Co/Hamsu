/**
 * Probe of the alert path from outside it (D-178): broker, notification-service, its consumer
 * and delivery worker, and the queues. One run per call; it prints states and counts only.
 * Not deployed and not scheduled: where it runs, its channel and recipients are open.
 *
 * A probe on the same host cannot report that host's outage, and nothing here can report that
 * the probe itself stopped: the receiver has to treat a missing report as a failure.
 *
 * MONITOR_SERVICE_URL   base URL of notification-service
 * MONITOR_BROKER_URL    base URL of the RabbitMQ management API
 * MONITOR_BROKER_USER, MONITOR_BROKER_PASSWORD_FILE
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

export async function probe({ serviceUrl, brokerUrl, brokerAuth, fetchImpl = fetch, limits = THRESHOLDS }) {
  const failures = [];
  const counts = {};
  const read = async (url, headers) => {
    const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error("bad status");
    return res.json();
  };

  const queue = (name) => read(`${brokerUrl}/api/queues/%2F/${name}`, { authorization: brokerAuth });
  try {
    const main = await queue(QUEUE);
    const dead = await queue(`${QUEUE}.dlq`);
    counts.queueDepth = main.messages ?? 0;
    counts.deadLettered = dead.messages ?? 0;
    if (!main.consumers) failures.push("consumer_absent");
    if (counts.queueDepth > limits.queueDepth) failures.push("queue_backlog");
    if (counts.deadLettered > 0) failures.push("dead_letters");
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
  process.exitCode = result.failures.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
