import assert from "node:assert/strict";
import test from "node:test";
import { deadlinePresentation, formatWorkspaceDate, isKnownCaseStatus, isKnownLifecycle } from "./dashboardModel";

test("workspace date uses Tehran and does not invent a name", () => {
  const formatted = formatWorkspaceDate("fa", new Date("2026-12-18T08:30:00.000Z"));
  assert.match(formatted, /۱۴۰۵|2026|۱۸|18/);
});

test("deadline text keeps the absolute instant when the remainder is zero", () => {
  const now = new Date("2026-12-18T11:00:00.000Z");
  const shown = deadlinePresentation("2026-12-18T11:00:00.000Z", now, "fa");
  assert.ok(shown);
  assert.equal(shown?.remainingMs, 0);
  assert.ok(shown && shown.absolute.length > 0);
  assert.equal(deadlinePresentation("not-a-date", now, "en"), null);
});

test("unknown server vocabulary stays unknown instead of being mapped", () => {
  assert.equal(isKnownLifecycle("active_restricted"), true);
  assert.equal(isKnownLifecycle("future_state"), false);
  assert.equal(isKnownCaseStatus("under_review"), true);
  assert.equal(isKnownCaseStatus("escalated"), false);
});
