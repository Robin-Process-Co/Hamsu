import { strict as assert } from "assert";
import { test } from "../harness";
import { DEFAULT_TARGETS, dueAt, parsePolicy, slaState, targetsFor } from "../../src/support/calendar";

// Saturday to Wednesday, 09:00–17:00 Tehran (UTC+03:30, no daylight saving since 2022).
const week = Object.fromEntries([6, 0, 1, 2, 3].map((d) => [String(d), [["09:00", "17:00"]]]));
const policy = (change: object = {}) => parsePolicy({
  timezone: "Asia/Tehran", week, holidays: [], targets: DEFAULT_TARGETS, categories: [],
  escalation: { atPercent: 80, groupId: null }, ...change,
});
const at = (iso: string) => new Date(iso);
const due = (start: string, minutes: number, p = policy()) => dueAt(at(start), minutes, "business", p).toISOString();

test("calendar: minutes are counted inside local working hours only", () => {
  // 2026-12-26 is a Saturday. 10:00 Tehran + 30 minutes.
  assert.equal(due("2026-12-26T06:30:00Z", 30), "2026-12-26T07:00:00.000Z");
  // Before opening: counting starts at 09:00.
  assert.equal(due("2026-12-26T01:00:00Z", 30), "2026-12-26T06:00:00.000Z");
  // 16:45 Saturday: 15 minutes that day, 15 on Sunday morning.
  assert.equal(due("2026-12-26T13:15:00Z", 30), "2026-12-27T05:45:00.000Z");
  // Exactly the end of the day is still that day.
  assert.equal(due("2026-12-26T13:00:00Z", 30), "2026-12-26T13:30:00.000Z");
});

test("calendar: non-working days and holidays are skipped", () => {
  // Wednesday 16:45: Thursday and Friday are closed, so it ends on Saturday 2027-01-02.
  assert.equal(due("2026-12-30T13:15:00Z", 30), "2027-01-02T05:45:00.000Z");
  assert.equal(due("2026-12-26T13:15:00Z", 30, policy({ holidays: ["2026-12-27"] })), "2026-12-28T05:45:00.000Z");
});

test("calendar: the approved defaults are working time, and elapsed time only by choice", () => {
  const created = at("2026-12-30T13:15:00Z");
  assert.equal(targetsFor(created, "critical", policy()).firstResponseDueAt.toISOString(), "2027-01-02T05:45:00.000Z");
  assert.equal(targetsFor(created, "critical", policy()).resolutionDueAt, null);
  const roundTheClock = policy({ targets: { ...DEFAULT_TARGETS, critical: { ...DEFAULT_TARGETS.critical, clock: "elapsed" } } });
  assert.equal(targetsFor(created, "critical", roundTheClock).firstResponseDueAt.toISOString(), "2026-12-30T13:45:00.000Z");
});

test("calendar: a daylight-saving change moves the instant, not the wall clock", () => {
  const london = policy({ timezone: "Europe/London", week: { "0": [["09:00", "10:00"]], "6": [["09:00", "10:00"]] } });
  // Saturday 2027-03-27 09:30 GMT, 60 working minutes: 30 left for Sunday, which is BST.
  assert.equal(due("2027-03-27T09:30:00Z", 60, london), "2027-03-28T08:30:00.000Z");
});

test("calendar: an invalid policy is refused, not repaired", () => {
  for (const change of [
    { timezone: "Tehran" }, { timezone: "Asia/Nowhere" }, { week: {} }, { week: { "1": [["17:00", "09:00"]] } },
    { week: { "1": [["09:00", "12:00"], ["11:00", "13:00"]] } }, { holidays: ["2027-02-30"] },
    { targets: { ...DEFAULT_TARGETS, low: { firstResponseMinutes: 0, resolutionMinutes: null, clock: "business" } } },
    { targets: { ...DEFAULT_TARGETS, low: { firstResponseMinutes: 60, resolutionMinutes: 30, clock: "business" } } },
    { categories: [{ key: "a1", nameFa: "الف", nameEn: "" }] }, { escalation: { atPercent: 0, groupId: null } },
  ]) assert.throws(() => policy(change), `accepted: ${JSON.stringify(change)}`);
});

test("calendar: state of one target", () => {
  const due = at("2026-12-26T07:00:00Z");
  const risk = at("2026-12-26T06:54:00Z");
  assert.equal(slaState(due, risk, null, at("2026-12-26T06:00:00Z")), "on_track");
  assert.equal(slaState(due, risk, null, risk), "at_risk");
  assert.equal(slaState(due, risk, null, at("2026-12-26T07:00:01Z")), "breached");
  assert.equal(slaState(due, risk, due, at("2026-12-27T00:00:00Z")), "met");
  assert.equal(slaState(due, risk, at("2026-12-26T08:00:00Z"), due), "breached");
});

test("calendar: numbers sent as text, NaN turned to null or a missing value are refused", () => {
  const valid = policy();
  const critical = (change: object) => ({ ...valid, targets: { ...valid.targets, critical: { ...valid.targets.critical, ...change } } });
  for (const change of [
    { firstResponseMinutes: "30" }, { firstResponseMinutes: "۳۰" }, { firstResponseMinutes: null },
    { resolutionMinutes: "" }, { resolutionMinutes: "abc" }, { resolutionMinutes: undefined },
  ]) assert.throws(() => parsePolicy(critical(change)), JSON.stringify(change));
  assert.throws(() => parsePolicy({ ...valid, escalation: { atPercent: null, groupId: null } }));
  assert.equal(parsePolicy(critical({ resolutionMinutes: null })).targets.critical.resolutionMinutes, null);
});
