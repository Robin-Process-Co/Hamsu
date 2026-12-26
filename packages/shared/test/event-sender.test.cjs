"use strict";
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const test = require("node:test");
const { closeBrokerConnection, dependencyUnavailable, eventPublisher, keepSender } = require("../dist/index.js");

const envelope = (id = "e1") => ({ event_id: id, event_type: "test.event" });

test("eventPublisher: confirmed and kept is sent; returned is a failure; no confirmation is a failure after the timeout", async () => {
  const channel = new EventEmitter();
  let answer = () => undefined;
  channel.publish = (_exchange, _key, _content, options, confirm) => {
    assert.equal(options.mandatory, true);
    assert.equal(options.persistent, true);
    answer(options, confirm);
  };
  const publish = eventPublisher(channel, "x", 100);
  answer = (_options, confirm) => confirm(null);
  await publish(envelope("a"));
  // The broker returns the message, then confirms it.
  answer = (options, confirm) => {
    channel.emit("return", { properties: { messageId: options.messageId } });
    confirm(null);
  };
  await assert.rejects(publish(envelope("b")), /no queue is bound for test\.event/);
  // A return of one event does not fail another.
  answer = (_options, confirm) => confirm(null);
  await publish(envelope("c"));
  answer = (_options, confirm) => confirm(new Error("nacked"));
  await assert.rejects(publish(envelope("d")), /nacked/);
  answer = () => undefined;
  const before = Date.now();
  await assert.rejects(publish(envelope("e")), /did not confirm test\.event within 100 ms/);
  assert.ok(Date.now() - before < 2000);
  channel.publish = () => { throw new Error("channel closed"); };
  await assert.rejects(publish(envelope("f")), /channel closed/);
});

test("closeBrokerConnection: a close that is never answered ends the socket after the timeout", async () => {
  let destroyed = 0;
  const never = new Promise(() => undefined);
  const connection = { close: () => never, connection: { stream: { destroy: () => { destroyed += 1; } } } };
  const before = Date.now();
  await closeBrokerConnection(connection, { close: () => never }, 100);
  assert.ok(Date.now() - before < 2000);
  assert.equal(destroyed, 1);
  // An orderly close is left alone.
  const answered = { close: async () => undefined, connection: { stream: { destroy: () => { destroyed += 1; } } } };
  await closeBrokerConnection(answered, { close: async () => undefined }, 100);
  assert.equal(destroyed, 1);
});

test("keepSender: a failed pass closes the publisher and the next attempts wait longer, up to the limit; a success returns to the poll interval", async () => {
  let clock = 0;
  let opened = 0;
  let closed = 0;
  let fail = true;
  const sender = keepSender(
    async () => { opened += 1; return { close: async () => { closed += 1; } }; },
    async () => { if (fail) throw new Error("away"); },
    { pollMs: 500, maxBackoffMs: 4000, now: () => clock },
  );
  const attemptsAt = [];
  // The worker loop calls every 500 ms for a minute.
  for (; clock <= 60_000; clock += 500) {
    const before = opened;
    await sender.tick().catch(() => undefined);
    if (opened > before) attemptsAt.push(clock);
  }
  assert.deepEqual(attemptsAt.slice(0, 5), [0, 1000, 3000, 7000, 11000]);
  assert.equal(opened, closed);
  assert.ok(opened < 20, `attempts in a minute: ${opened}`);
  fail = false;
  clock += 4000;
  await sender.tick();
  const kept = opened;
  clock += 500;
  await sender.tick();
  assert.equal(opened, kept, "one publisher is kept while passes succeed");
  await sender.close();
});

test("dependencyUnavailable: an unreachable Redis or database, not a handler's refusal", () => {
  for (const err of [
    Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:6379"), { code: "ECONNREFUSED" }),
    Object.assign(new Error("terminating connection due to administrator command"), { code: "57P01" }),
    Object.assign(new Error("connection failure"), { code: "08006" }),
    new Error("redis timeout"), new Error("redis connect timeout"), new Error("redis connection closed"), new Error("redis not ready"),
    Object.assign(new Error("could not extend file"), { code: "53100" }),
    new Error("Connection terminated unexpectedly"), new Error("timeout exceeded when trying to connect"),
    new Error("Client has encountered a connection error and is not queryable"),
  ]) assert.equal(dependencyUnavailable(err), true, err.message);
  for (const err of [
    new Error("Competition is not known yet"), new Error("redis command rejected"), new Error("REDIS_URL missing"),
    Object.assign(new Error("duplicate key"), { code: "23505" }), Object.assign(new Error("deadlock"), { code: "40P01" }), null, "text",
  ]) assert.equal(dependencyUnavailable(err), false, String(err && err.message));
});
