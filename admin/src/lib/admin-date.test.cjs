const assert = require("assert");
const path = require("path");

const { register } = require("ts-node");
register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});

const { formatAdminDateTime } = require("./admin-date.ts");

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

console.log("admin-date tests passed");
