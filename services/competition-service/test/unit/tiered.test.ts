import assert from "node:assert/strict";
import { feeAmountIrr } from "../../src/competition/closure";
import { Frac, parseDecimal } from "../../src/domain/decimal";
import {
  addDays, countsInWindow, parseSchedule, selectTier, tehranDate, tehranDayStart, volumeWindow,
} from "../../src/domain/tiered";
import { test } from "../harness";

const d = (text: string) => parseDecimal(text)!;
const utc = (iso: string) => Date.parse(iso);
/** Decision D-170: the default schedule, in IRR. */
const D170 = [
  { upTo: "100000000000", percent: "1.0" },
  { upTo: "500000000000", percent: "0.8" },
  { upTo: "1000000000000", percent: "0.6" },
  { upTo: null, percent: "0.4" },
];
const tierOf = (volume: string) => {
  const tier = selectTier(d(volume), parseSchedule(D170)!);
  return tier && [tier.index, tier.percent.toDecimal()];
};

test("tiered D-170: every boundary of the default schedule, exactly on, one rial below and one rial above", () => {
  assert.deepEqual(tierOf("0"), [0, "1"]);
  assert.deepEqual(tierOf("1"), [0, "1"]);
  assert.deepEqual(tierOf("99999999999"), [0, "1"]);
  assert.deepEqual(tierOf("100000000000"), [0, "1"]); // exactly on the bound: the tier that ends there
  assert.deepEqual(tierOf("100000000001"), [1, "0.8"]);
  assert.deepEqual(tierOf("499999999999"), [1, "0.8"]);
  assert.deepEqual(tierOf("500000000000"), [1, "0.8"]);
  assert.deepEqual(tierOf("500000000001"), [2, "0.6"]);
  assert.deepEqual(tierOf("999999999999"), [2, "0.6"]);
  assert.deepEqual(tierOf("1000000000000"), [2, "0.6"]);
  assert.deepEqual(tierOf("1000000000001"), [3, "0.4"]);
  assert.deepEqual(tierOf("999999999999999999999999999999"), [3, "0.4"]);
});

test("tiered: comparison is exact below one rial and far above 2^53; a negative volume has no tier", () => {
  assert.deepEqual(tierOf("100000000000.000000000000000001"), [1, "0.8"]);
  assert.deepEqual(tierOf("99999999999.999999999999999999"), [0, "1"]);
  // 2^53 + 1 cannot be told from 2^53 by a binary float; the two fall on different sides of this bound.
  const schedule = parseSchedule([{ upTo: "9007199254740992", percent: "1" }, { upTo: null, percent: "0.5" }])!;
  assert.equal(selectTier(d("9007199254740992"), schedule)!.index, 0);
  assert.equal(selectTier(d("9007199254740993"), schedule)!.index, 1);
  assert.equal(selectTier(Frac.ZERO.sub(d("1")), parseSchedule(D170)!), null);
});

test("tiered D-170: the tier's rate applies to the whole fee basis, not marginally; whole rials, half up", () => {
  const rate = (volume: string) => selectTier(d(volume), parseSchedule(D170)!)!.percent;
  // The same basis under each tier.
  assert.equal(feeAmountIrr(d("250000000000"), rate("100000000000")), "2500000000");
  assert.equal(feeAmountIrr(d("250000000000"), rate("100000000001")), "2000000000");
  assert.equal(feeAmountIrr(d("250000000000"), rate("500000000001")), "1500000000");
  assert.equal(feeAmountIrr(d("250000000000"), rate("1000000000001")), "1000000000");
  // The basis of the fee is never the volume: a large basis in the lowest tier still pays 1.0% of all of it.
  assert.equal(feeAmountIrr(d("2000000000000"), rate("0")), "20000000000");
  // Half a rial rounds up, below half rounds down (0.8% of 62 = 0.496; of 63 = 0.504; 0.4% of 125 = 0.5).
  assert.equal(feeAmountIrr(d("62"), d("0.8")), "0");
  assert.equal(feeAmountIrr(d("63"), d("0.8")), "1");
  assert.equal(feeAmountIrr(d("125"), d("0.4")), "1");
});

test("tiered schedule: only a complete rising schedule with an open last tier is usable", () => {
  assert.equal(parseSchedule(D170)!.length, 4);
  assert.equal(parseSchedule(null), null);
  assert.equal(parseSchedule([]), null);
  assert.equal(parseSchedule([{ upTo: null, percent: "1" }]), null); // one tier is the Fixed model, not Tiered
  assert.equal(parseSchedule([{ upTo: "100", percent: "1" }, { upTo: "200", percent: "0.5" }]), null); // last tier bounded
  assert.equal(parseSchedule([{ upTo: "200", percent: "1" }, { upTo: "100", percent: "0.8" }, { upTo: null, percent: "0.5" }]), null);
  assert.equal(parseSchedule([{ upTo: "100", percent: "1" }, { upTo: "100", percent: "0.8" }, { upTo: null, percent: "0.5" }]), null);
  assert.equal(parseSchedule([{ upTo: "0", percent: "1" }, { upTo: null, percent: "0.5" }]), null);
  assert.equal(parseSchedule([{ upTo: "100", percent: "101" }, { upTo: null, percent: "0.5" }]), null);
  assert.equal(parseSchedule([{ upTo: "100", percent: "-1" }, { upTo: null, percent: "0.5" }]), null);
  assert.equal(parseSchedule([{ upTo: 100, percent: "1" }, { upTo: null, percent: "0.5" }]), null); // numbers are not accepted as money
  assert.equal(parseSchedule([{ upTo: "100", percent: 1 }, { upTo: null, percent: "0.5" }]), null);
  assert.equal(parseSchedule([{ upTo: "1e3", percent: "1" }, { upTo: null, percent: "0.5" }]), null);
});

test("Tehran calendar D-166: a day starts at Tehran midnight, to the millisecond", () => {
  // Tehran is UTC+03:30: its midnight is 20:30 UTC of the previous UTC date.
  assert.equal(tehranDate(utc("2027-03-10T20:29:59.999Z")), "2027-03-10");
  assert.equal(tehranDate(utc("2027-03-10T20:30:00.000Z")), "2027-03-11");
  assert.equal(tehranDayStart("2027-03-11"), utc("2027-03-10T20:30:00.000Z"));
  assert.equal(tehranDayStart("2027-01-01"), utc("2026-12-31T20:30:00.000Z")); // across a year
  assert.equal(tehranDayStart("2028-03-01"), utc("2028-02-29T20:30:00.000Z")); // after a leap day
  assert.equal(addDays("2027-03-01", -1), "2027-02-28");
  assert.equal(addDays("2028-03-01", -1), "2028-02-29");
  assert.equal(addDays("2027-01-01", -30), "2026-12-02");
  assert.throws(() => tehranDayStart("2027-02-30"));
  assert.throws(() => tehranDayStart("2027-2-3"));
});

test("Tehran calendar D-166: boundaries follow the zone's rules on days when the clock changed, not a fixed offset", () => {
  // 2021-03-22: clocks went from 00:00 to 01:00 (UTC+04:30). The day still starts at the first instant that carries its date.
  assert.equal(tehranDayStart("2021-03-22"), utc("2021-03-21T20:30:00.000Z"));
  assert.equal(tehranDayStart("2021-03-23"), utc("2021-03-22T19:30:00.000Z")); // a 23-hour day
  // 2021-09-22: clocks went back one hour at the end of 21 September, which lasted 25 hours.
  assert.equal(tehranDayStart("2021-09-21"), utc("2021-09-20T19:30:00.000Z"));
  assert.equal(tehranDayStart("2021-09-22"), utc("2021-09-21T20:30:00.000Z"));
  const window = volumeWindow(utc("2021-04-05T12:00:00.000Z"), 30);
  assert.deepEqual([window.date, window.startMs, window.endMs], ["2021-04-05", utc("2021-03-05T20:30:00.000Z"), utc("2021-04-04T19:30:00.000Z")]);
});

test("window D-166: the 30 complete days before the allocation's day; start inclusive, end exclusive, today excluded", () => {
  const first = utc("2027-03-10T20:30:00.000Z"); // 00:00:00.000 on 11 March, Tehran
  const last = utc("2027-03-11T20:29:59.999Z"); // 23:59:59.999 on 11 March, Tehran
  const window = volumeWindow(first, 30);
  assert.deepEqual(window, { date: "2027-03-11", windowDays: 30, startMs: utc("2027-02-08T20:30:00.000Z"), endMs: first });
  // The same window for every instant of the day.
  assert.deepEqual(volumeWindow(last, 30), window);
  assert.deepEqual(volumeWindow(utc("2027-03-11T08:00:00.000Z"), 30), window);
  assert.equal(window.endMs - window.startMs, 30 * 86_400_000);
  // One millisecond later it is the next day, and the window moves by exactly one day.
  const next = volumeWindow(last + 1, 30);
  assert.deepEqual([next.date, next.startMs, next.endMs], ["2027-03-12", utc("2027-02-09T20:30:00.000Z"), last + 1]);

  const recordedInTime = window.startMs; // any instant before the day began
  assert.equal(countsInWindow(window, window.startMs, recordedInTime), true); // first instant of the first day: inside
  assert.equal(countsInWindow(window, window.startMs - 1, recordedInTime), false); // one millisecond earlier: expired
  assert.equal(countsInWindow(window, window.endMs - 1, window.endMs - 1), true); // last instant of yesterday: inside
  assert.equal(countsInWindow(window, window.endMs, window.endMs), false); // today is never counted
  // Entry and expiry of one fact, day by day: it enters the day after it qualifies and counts for exactly 30 days.
  const qualified = utc("2027-03-10T12:00:00.000Z"); // 10 March, Tehran
  const counted = (date: string) => countsInWindow(volumeWindow(tehranDayStart(date) + 1, 30), qualified, qualified);
  assert.equal(counted("2027-03-10"), false);
  assert.equal(counted("2027-03-11"), true);
  assert.equal(counted("2027-04-09"), true);
  assert.equal(counted("2027-04-10"), false);
});

test("window D-166: the length is configurable; a fact recorded late waits for the next day and is not back-dated", () => {
  const now = utc("2027-03-11T08:00:00.000Z");
  assert.equal(volumeWindow(now, 1).startMs, utc("2027-03-09T20:30:00.000Z"));
  assert.equal(volumeWindow(now, 7).startMs, utc("2027-03-03T20:30:00.000Z"));
  assert.equal(volumeWindow(now, 90).startMs, utc("2026-12-10T20:30:00.000Z"));
  for (const bad of [0, -1, 1.5, Number.NaN, 3661]) assert.throws(() => volumeWindow(now, bad));
  assert.throws(() => volumeWindow(Number.NaN, 30));

  const today = volumeWindow(now, 30);
  const tomorrow = volumeWindow(now + 86_400_000, 30);
  const qualified = utc("2027-03-08T10:00:00.000Z"); // qualified three days ago
  const recordedToday = utc("2027-03-11T05:00:00.000Z"); // processed after today's midnight
  assert.equal(countsInWindow(today, qualified, recordedToday), false);
  assert.equal(countsInWindow(tomorrow, qualified, recordedToday), true);
  // Recorded so late that the fact has already left the window: it never counts.
  const old = utc("2027-02-01T10:00:00.000Z");
  assert.equal(countsInWindow(today, old, recordedToday), false);
  assert.equal(countsInWindow(tomorrow, old, recordedToday), false);
});
