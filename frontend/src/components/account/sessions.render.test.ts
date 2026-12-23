import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SessionList } from "./SessionList";
import { formatSessionTime, orderSessions, sessionEndsAt } from "./sessionsModel";

const base = { createdAt: "2026-12-22T08:00:00.000Z", absoluteExpiresAt: "2026-12-22T20:00:00.000Z" };
const current = { ...base, handle: "AAAAAAAAAAAAAAAAAAAAAA", current: true, lastActivityAt: "2026-12-22T09:00:00.000Z", idleExpiresAt: "2026-12-22T09:30:00.000Z" };
const older = { ...base, handle: "BBBBBBBBBBBBBBBBBBBBBB", current: false, lastActivityAt: "2026-12-22T08:10:00.000Z", idleExpiresAt: "2026-12-22T08:40:00.000Z" };
const newer = { ...base, handle: "CCCCCCCCCCCCCCCCCCCCCC", current: false, lastActivityAt: "2026-12-22T08:50:00.000Z", idleExpiresAt: "2026-12-22T19:59:00.000Z" };

test("current session first, then most recent activity", () => {
  assert.deepEqual(orderSessions([older, newer, current]).map((s) => s.handle), [current.handle, newer.handle, older.handle]);
});

test("a session ends at the earlier of the idle and absolute limits", () => {
  assert.equal(sessionEndsAt(current), current.idleExpiresAt);
  assert.equal(sessionEndsAt({ ...current, idleExpiresAt: "2026-12-22T21:00:00.000Z" }), current.absoluteExpiresAt);
});

test("Persian times use the Jalali calendar in Tehran time", () => {
  const fa = formatSessionTime(current.lastActivityAt, "fa");
  assert.match(fa, /دی/);
  assert.match(fa, /۱۲:۳۰/);
  assert.equal(formatSessionTime("not-a-date", "fa"), "");
});

test("only other sessions get an end button; the current one points to sign-out", () => {
  const html = renderToStaticMarkup(
    createElement(SessionList, {
      sessions: [older, current],
      locale: "en",
      pendingHandle: null,
      pendingOthers: false,
      onRevoke: () => undefined,
      onRevokeOthers: () => undefined,
    }),
  );
  assert.equal((html.match(/sessions\.revoke</g) || []).length, 1);
  assert.match(html, /sessions\.currentHint/);
  assert.match(html, /sessions\.revokeOthers/);
  assert.equal(html.includes(older.handle), false, "handles are not rendered into the page");
});

test("revoke-others is disabled when no other session exists", () => {
  const html = renderToStaticMarkup(
    createElement(SessionList, {
      sessions: [current],
      locale: "en",
      pendingHandle: null,
      pendingOthers: false,
      onRevoke: () => undefined,
      onRevokeOthers: () => undefined,
    }),
  );
  assert.match(html, /<button[^>]*disabled=""[^>]*>(?:<[^>]+>)*sessions\.revokeOthers/);
  assert.match(html, /sessions\.noOthers/);
});
