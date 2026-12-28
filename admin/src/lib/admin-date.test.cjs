const assert = require("assert");
const path = require("path");

const { register } = require("ts-node");
register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});

const { formatAdminDate, formatAdminDateTime, formatSince } = require("./admin-date.ts");

// 2026-12-23T08:30:15Z is 2 Dey 1405, 12:00:15 in Tehran (UTC+03:30).
const text = formatAdminDateTime("2026-12-23T08:30:15Z");
assert.match(text, /۱۴۰۵/, text);
assert.match(text, /دی/, text);
assert.match(text, /۲/, text);
assert.match(text, /۱۲:۰۰/, text);
assert.doesNotMatch(text, /2026|۲۰۲۶|December/, text);
assert.doesNotMatch(text, /[0-9]/, text);
assert.doesNotMatch(text, /:۱۵/, text);
assert.match(formatAdminDateTime("2026-12-23T08:30:15Z", { seconds: true }), /۱۲:۰۰:۱۵/);

// Nowruz boundary: 2025-03-20T20:30:00Z is 1 Farvardin 1404, 00:00 in Tehran.
const nowruz = formatAdminDateTime("2025-03-20T20:30:00Z");
assert.match(nowruz, /۱۴۰۴/, nowruz);
assert.match(nowruz, /فروردین/, nowruz);
assert.match(nowruz, /۰۰:۰۰/, nowruz);

for (const empty of [null, undefined, "", "not-a-date"]) assert.equal(formatAdminDateTime(empty), "—");

// Date-only values never shift a day and show no time: 2024-05-20 is 31 Ordibehesht 1403.
const regDate = formatAdminDate("2024-05-20");
assert.match(regDate, /۱۴۰۳/, regDate);
assert.match(regDate, /اردیبهشت/, regDate);
assert.match(regDate, /۳۱/, regDate);
assert.doesNotMatch(regDate, /:/, regDate);
assert.match(formatAdminDate("2025-03-21"), /فروردین/);
assert.match(formatAdminDate("2025-03-21"), /^۱ /);
for (const bad of [null, "", "2023-02-29", "20/05/2024"]) assert.equal(formatAdminDate(bad), "—");

// Whole units, never rounded up, and never in the future.
const T = Date.parse("2026-12-27T12:00:00Z");
assert.match(formatSince("2026-12-27T11:01:00Z", T), /۵۹ دقیقه/);
assert.match(formatSince("2026-12-25T12:30:00Z", T), /۴۷ ساعت/);
assert.match(formatSince("2026-12-22T12:30:00Z", T), /۴ روز/);
assert.match(formatSince("2026-12-27T12:05:00Z", T), /۰ دقیقه/);
assert.equal(formatSince("not-a-date", T), "—");

console.log("admin-date tests passed");
