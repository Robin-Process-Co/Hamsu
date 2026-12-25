/** Synthetic broker and service answers: this proves the evaluation, not an outage drill. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { correlate, probe, signedRequest, transitions } from "./notification-monitor.mjs";

const healthy = {
  "notification.config-sync": { messages: 0, consumers: 1 },
  "notification.config-sync.dlq": { messages: 0 },
  status: { consumerConnected: true, deliveryHeartbeatAgeSeconds: 10, dueDeliveries: 0, oldestDueSeconds: null, unknownDeliveries: 0 },
};

const run = (answers) => probe({
  serviceUrl: "http://service", brokerUrl: "http://broker", brokerAuth: "x",
  fetchImpl: async (url) => {
    const key = url.endsWith("/ops/status") ? "status" : url.split("/").pop();
    if (!answers[key]) throw new Error("unreachable");
    return { ok: true, json: async () => answers[key] };
  },
});

test("a healthy path reports nothing", async () => {
  assert.deepEqual((await run(healthy)).failures, []);
});

test("broker and service outages are reported separately", async () => {
  assert.deepEqual((await run({ status: healthy.status })).failures, ["broker_unreachable"]);
  assert.deepEqual((await run({ ...healthy, status: undefined })).failures, ["service_unreachable"]);
});

test("stalled worker, lost consumer, backlog and dead letters", async () => {
  const bad = {
    "notification.config-sync": { messages: 500, consumers: 0 },
    "notification.config-sync.dlq": { messages: 1 },
    status: { ...healthy.status, consumerConnected: false, deliveryHeartbeatAgeSeconds: null, oldestDueSeconds: 2000 },
  };
  assert.deepEqual((await run(bad)).failures, [
    "consumer_absent", "queue_backlog", "dead_letters", "consumer_disconnected", "delivery_worker_stalled", "delivery_backlog",
  ]);
});

test("recovery and new failures are told apart", () => {
  assert.deepEqual(transitions(["service_unreachable"], ["dead_letters"]),
    { started: ["dead_letters"], recovered: ["service_unreachable"] });
});

test("one id follows a failure until it recovers", () => {
  let n = 0;
  const id = () => `id-${++n}`;
  const first = correlate({}, ["dead_letters"], id);
  assert.deepEqual(correlate(first, ["dead_letters", "queue_backlog"], id), { dead_letters: "id-1", queue_backlog: "id-2" });
  assert.deepEqual(correlate(first, [], id), {});
});

test("a report leaves only signed and over https", () => {
  const key = "k".repeat(32);
  assert.equal(signedRequest("http://receiver", key, "{}"), null);
  assert.equal(signedRequest("https://receiver", "short", "{}"), null);
  const request = signedRequest("https://receiver", key, "{}");
  assert.match(request.headers["x-monitor-signature"], /^sha256=[0-9a-f]{64}$/);
  assert.equal(request.redirect, "error");
  assert.equal(request.headers["x-monitor-key-id"], "v1");
  assert.equal(signedRequest("https://receiver", key, "{}", "v2").headers["x-monitor-key-id"], "v2");
});
