/** keepConsumer: one attempt at a time, own-handle close, stop waits. Runs against dist. */
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { keepConsumer } = require("../dist/index.js");

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("a start slower than the retry interval runs once, and its consumer is kept", async () => {
  let starts = 0;
  let closes = 0;
  const stop = keepConsumer(async () => { starts++; await wait(120); return async () => { closes++; }; }, () => assert.fail("no error expected"), 20);
  await wait(300);
  assert.deepEqual([starts, closes], [1, 0]);
  await stop();
  assert.deepEqual([starts, closes], [1, 1]);
  await wait(80);
  assert.equal(starts, 1, "nothing starts after stop");
});

test("a consumer that reports closed is replaced; the late notice of an old one does not clear the new one", async () => {
  const notices = [];
  let closes = 0;
  const stop = keepConsumer(async (onClosed) => { notices.push(onClosed); return async () => { closes++; }; }, () => assert.fail("no error expected"), 20);
  await wait(60);
  assert.equal(notices.length, 1);
  notices[0]();
  await wait(60);
  assert.equal(notices.length, 2, "started again after the close");
  notices[0](); // the first consumer's notice arrives again, late
  await wait(60);
  assert.equal(notices.length, 2, "the live consumer was not cleared by another's notice");
  await stop();
  assert.equal(closes, 1, "only the live consumer is closed by stop");
});

test("stop during an attempt waits for it and closes what it produced; a failed start is reported and retried", async () => {
  let closes = 0;
  let starts = 0;
  const stopEarly = keepConsumer(async () => { starts++; await wait(100); return async () => { closes++; }; }, () => assert.fail("no error expected"), 20);
  await wait(10);
  await stopEarly();
  assert.deepEqual([starts, closes], [1, 1]);

  const errors = [];
  let tries = 0;
  const stop = keepConsumer(async () => { if (++tries < 3) throw new Error(`try ${tries}`); return async () => undefined; }, (err) => errors.push(err.message), 20);
  await wait(120);
  assert.deepEqual([tries, errors], [3, ["try 1", "try 2"]]);
  await stop();
});

test("a consumer that is already gone when its start returns is closed, not kept", async () => {
  let closes = 0;
  let starts = 0;
  const stop = keepConsumer(async (onClosed) => { starts++; onClosed(); return async () => { closes++; }; }, () => assert.fail("no error expected"), 30);
  await wait(50);
  assert.ok(starts >= 2 && closes === starts, `starts=${starts} closes=${closes}`);
  await stop();
});

test("a start that throws at once, before returning a promise, is reported and retried", async () => {
  const errors = [];
  let tries = 0;
  const stop = keepConsumer(() => { if (++tries < 3) throw new Error(`sync ${tries}`); return Promise.resolve(async () => undefined); }, (err) => errors.push(err.message), 20);
  await wait(120);
  assert.deepEqual([tries, errors], [3, ["sync 1", "sync 2"]]);
  await stop();
});

