/** Competition operating hours: reading the weekly schedule and judging a schedule against it. Runs against dist. */
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { longestWindowMinutes, parseWeeklyHours, scheduleWindowProblem } = require("../dist/index.js");

const day = { open: "08:00", close: "20:00" };
// The documented default (D-262): Saturday to Thursday 08:00 to 20:00, Friday closed.
const WEEK = { saturday: day, sunday: day, monday: day, tuesday: day, wednesday: day, thursday: day, friday: null };
const TZ = "Asia/Tehran"; // UTC+03:30, no daylight saving
/** An instant given as Tehran wall time. */
const tehran = (date, time) => Date.parse(`${date}T${time}+03:30`);
const code = (start, end, week = WEEK) => scheduleWindowProblem(start, end, week, TZ)?.code ?? null;

test("a weekly schedule is read strictly", () => {
  assert.deepEqual(parseWeeklyHours(WEEK), WEEK);
  assert.equal(longestWindowMinutes(WEEK), 720);
  assert.equal(longestWindowMinutes({ ...WEEK, saturday: { open: "06:00", close: "23:59" } }), 1079);
  const closed = Object.fromEntries(Object.keys(WEEK).map((k) => [k, null]));
  assert.deepEqual([parseWeeklyHours(closed) !== null, longestWindowMinutes(closed)], [true, 0]);
  const { friday, ...sixDays } = WEEK;
  for (const bad of [
    null, [], "08:00-20:00", sixDays, { ...WEEK, holiday: null },
    { ...WEEK, saturday: { open: "20:00", close: "08:00" } }, // would cross midnight
    { ...WEEK, saturday: { open: "08:00", close: "08:00" } },
    { ...WEEK, saturday: { open: "8:00", close: "20:00" } },
    { ...WEEK, saturday: { open: "08:00", close: "24:00" } },
    { ...WEEK, saturday: { open: "08:00", close: "20:00", note: "x" } },
    { ...WEEK, saturday: { open: "08:00" } },
    { ...WEEK, saturday: "closed" },
    { ...WEEK, friday: undefined },
  ]) assert.equal(parseWeeklyHours(bad), null, JSON.stringify(bad));
});

test("a competition fits only inside the window of one Tehran day; the end may be exactly the closing time", () => {
  // 2027-01-02 is a Saturday, 2027-01-01 a Friday.
  assert.equal(code(tehran("2027-01-02", "08:00:00.000"), tehran("2027-01-02", "20:00:00.000")), null);
  assert.equal(code(tehran("2027-01-02", "10:00:00.000"), tehran("2027-01-02", "14:00:00.000")), null);
  assert.equal(code(tehran("2027-01-02", "07:59:59.999"), tehran("2027-01-02", "12:00:00.000")), "STARTS_BEFORE_OPENING");
  assert.equal(code(tehran("2027-01-02", "16:00:00.000"), tehran("2027-01-02", "20:00:00.001")), "ENDS_AFTER_CLOSING");
  assert.equal(code(tehran("2027-01-01", "10:00:00.000"), tehran("2027-01-01", "14:00:00.000")), "DAY_CLOSED");
  assert.equal(code(tehran("2027-01-02", "19:00:00.000"), tehran("2027-01-03", "09:00:00.000")), "SCHEDULE_SPANS_DAYS");
  // The day is the Tehran day, not the UTC day: 22:00 to 23:00 UTC on Friday is Saturday 01:30 to 02:30 in Tehran.
  const night = { ...WEEK, saturday: { open: "00:00", close: "23:59" } };
  assert.equal(code(Date.parse("2027-01-01T22:00:00Z"), Date.parse("2027-01-01T23:00:00Z"), night), null);
  // 20:00 to 21:00 UTC on Friday crosses Tehran midnight (23:30 to 00:30).
  assert.equal(code(Date.parse("2027-01-01T20:00:00Z"), Date.parse("2027-01-01T21:00:00Z"), night), "SCHEDULE_SPANS_DAYS");
  const problem = scheduleWindowProblem(tehran("2027-01-02", "16:00:00.000"), tehran("2027-01-02", "21:00:00.000"), WEEK, TZ);
  assert.deepEqual(problem, { code: "ENDS_AFTER_CLOSING", field: "endTime", weekday: "saturday", open: "08:00", close: "20:00" });
});
