/** Synthetic broker and service answers: this proves the evaluation, not an outage drill. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { correlate, exitCode, probe, signedRequest, transitions, unjudged } from "./notification-monitor.mjs";

const main = (messages = 0, consumers = 1) => ({ name: "notification.config-sync", messages, consumers });
const dead = (messages = 0) => ({ name: "notification.config-sync.dlq", messages });
const healthy = {
  queues: [main(), dead()],
  status: { consumerConnected: true, deliveryHeartbeatAgeSeconds: 10, dueDeliveries: 0, oldestDueSeconds: null, unknownDeliveries: 0, marketConsumerConnected: null },
};

const run = (answers, consumers) => probe({
  serviceUrl: "http://service", brokerUrl: "http://broker", brokerAuth: "x", consumers,
  fetchImpl: async (url) => {
    const key = url.endsWith("/ops/status") ? "status" : "queues";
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

test("every dead-letter queue with a message is reported by name, and nothing else of the broker", async () => {
  const result = await run({
    ...healthy,
    queues: [
      ...healthy.queues,
      { name: "competition.party-restrictions.dlq", messages: 2 }, { name: "audit-service.inbox.dlq", messages: 1 },
      { name: "contract.allocations.dlq", messages: 0 }, { name: "contract.allocations", messages: 7, consumers: 0 },
    ],
  });
  assert.deepEqual(result.failures, ["dead_letters:audit-service.inbox.dlq", "dead_letters:competition.party-restrictions.dlq"]);
  assert.equal(result.counts["competition.party-restrictions.dlq"], 2);
});

test("a queue that must have a consumer is named when it has none or does not exist", async () => {
  const result = await run(
    { ...healthy, queues: [...healthy.queues, { name: "contract.allocations", messages: 7, consumers: 0 }] },
    ["contract.allocations", "identity-service.inbox"],
  );
  assert.deepEqual(result.failures, ["consumer_absent:contract.allocations", "queue_absent:identity-service.inbox"]);
  assert.deepEqual(
    [result.counts["identity-service.inbox"], result.counts["identity-service.inbox.dlq"], result.counts["contract.allocations"]],
    ["absent", "absent", 7],
  );
});

test("fine, wrong and unreadable have exit codes of their own", async () => {
  assert.equal(exitCode((await run(healthy)).failures), 0);
  assert.equal(exitCode((await run({ ...healthy, queues: [main(), dead(1)] })).failures), 1);
  assert.equal(exitCode((await run({ status: healthy.status })).failures), 2);
  assert.equal(exitCode((await run({ ...healthy, queues: [...healthy.queues, { name: "x.dlq" }] })).failures), 2);
});

test("no queues, a missing count or a page is never fine", async () => {
  for (const queues of [
    [], [{ name: "notification.config-sync", consumers: 1 }, dead()], [{ name: "notification.config-sync", messages: 0 }, dead()],
    { items: healthy.queues, page: 1 },
  ]) {
    assert.deepEqual((await run({ ...healthy, queues })).failures, ["broker_unreachable"]);
  }
  assert.deepEqual((await run({ ...healthy, queues: [{ name: "other", messages: 0 }] })).failures,
    ["queue_absent:notification.config-sync", "queue_absent:notification.config-sync.dlq"]);
});

test("what could not be read is not reported as recovered", () => {
  const open = ["dead_letters:a.dlq", "consumer_disconnected", "broker_unreachable"];
  assert.deepEqual(unjudged(open, ["broker_unreachable"]), ["dead_letters:a.dlq"]);
  assert.deepEqual(unjudged(open, ["service_unreachable"]), ["consumer_disconnected"]);
  assert.deepEqual(unjudged(open, []), []);
});

test("stalled worker, lost consumer, backlog and dead letters", async () => {
  const bad = {
    queues: [main(500, 0), dead(1)],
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

test("a partial or wrongly typed service answer is unreadable, never fine", async () => {
  const { oldestDueSeconds, ...noOldest } = healthy.status;
  for (const status of [
    { consumerConnected: true }, noOldest, { ...healthy.status, deliveryHeartbeatAgeSeconds: "10" },
    { ...healthy.status, consumerConnected: "true" }, { ...healthy.status, marketConsumerConnected: undefined },
  ]) {
    assert.deepEqual((await run({ ...healthy, status })).failures, ["service_unreachable"]);
  }
});

