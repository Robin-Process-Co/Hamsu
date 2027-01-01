/** Entry of a day and a time on Admin screens (design-system.md §11.5). */
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
require("ts-node").register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true, jsx: "react-jsx" },
  project: path.join(__dirname, "../../tsconfig.json"),
});
require.extensions[".css"] = (module) => { module.exports = new Proxy({}, { get: (_, name) => String(name) }); };
const { INVALID_DAY, isDay, parseTimeInput, typedDay } = require("./date-input.ts");
const calendar = require("./date/calendar.ts");

// Main and Admin are built apart, so the conversion is the same file in both, not a second version of it.
const source = (from) => readFileSync(path.join(__dirname, from), "utf8").replace(/\r\n/g, "\n");
assert.equal(source("date/calendar.ts"), source("../../../frontend/src/lib/date/calendar.ts"), "the date module of Main, unchanged");

for (const text of ["1405/09/29", "۱۴۰۵/۹/۲۹", "١٤٠٥-٠٩-٢٩"]) assert.deepEqual(calendar.parseDateInput(text, "jalali"), { kind: "valid", iso: "2026-12-20" }, text);
assert.equal(calendar.parseDateInput("1405/12/30", "jalali").kind, "invalid", "1405 is no leap year");
assert.deepEqual([isDay("2026-12-20"), isDay(""), isDay("1405/12/30"), isDay("2026-02-30")], [true, false, false, false]);

// With dashes a day that does not exist looks like an ISO day. It must never pass for one.
for (const text of ["1405-12-30", "1405-07-31", " 1405-07-31 ", "1405/12/30", "1405-07-3x", "2026-12-32"]) assert.equal(isDay(typedDay(text)), false, text);
assert.deepEqual(["1405-07-31", "1405-09-29", "۱۴۰۵/۹/۲۹", "  "].map(typedDay), ["1405/07/31", "2026-12-20", "2026-12-20", ""]);

for (const [text, time] of [["9:15", "09:15"], ["۰۹:۱۵", "09:15"], ["٢٣.٥٩", "23:59"], [" 0:00 ", "00:00"]]) assert.equal(parseTimeInput(text), time, text);
for (const text of ["", "9", "24:00", "12:60", "9:5", "9:15 PM", "-1:00"]) assert.equal(parseTimeInput(text), null, text);

const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { DateField, TimeField } = require("../components/ui/DateField.tsx");
const day = (value, error) => renderToStaticMarkup(createElement(DateField, { id: "d", label: "روز", value, error, onChange: () => undefined }));
assert.match(day("2026-12-20"), /<input[^>]*value="۱۴۰۵\/۰۹\/۲۹"/);
assert.match(day("1405/12/30", INVALID_DAY), /<input[^>]*value="1405\/12\/30"/, "a wrong date stays for correction");
assert.match(day("", INVALID_DAY), /aria-invalid="true"[^>]*aria-describedby="d-hint d-error"/);
assert.match(day(""), /تقویم شمسی/);
assert.equal(/type="(date|time|datetime-local)"/.test(day("") + renderToStaticMarkup(createElement(TimeField, { label: "ساعت", value: "", onChange: () => undefined }))), false, "no field that follows the browser's calendar");
