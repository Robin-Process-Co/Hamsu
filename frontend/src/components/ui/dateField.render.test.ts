import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { isoToDayNumber } from "@/lib/date/calendar";
import { DateField, typedDate, type DateFieldLabels } from "./DateField";

const labels: DateFieldLabels = {
  openCalendar: "Open calendar",
  previousMonth: "Previous month",
  nextMonth: "Next month",
  month: "Month",
  year: "Year",
  close: "Close",
  format: "Year/month/day",
  placeholder: "2024/05/20",
};

function render(locale: string, value: string, error?: string) {
  return renderToStaticMarkup(
    createElement(DateField, { id: "d", label: "Date", value, onChange: () => undefined, locale, labels, error }),
  );
}

test("a Persian page shows the canonical value as a Jalali date in Persian digits", () => {
  const html = render("fa", "2026-12-23");
  assert.match(html, /value="۱۴۰۵\/۱۰\/۰۲"/);
  assert.match(html, /<input[^>]*type="text"/);
  assert.match(html, /<input[^>]*dir="ltr"/);
  assert.match(html, /<input[^>]*inputMode="numeric"/);
  assert.equal(html.includes('type="date"'), false);
});

test("an English page shows the same value as a Gregorian date", () => {
  assert.match(render("en", "2026-12-23"), /value="2026\/12\/23"/);
});

test("the calendar button and errors are announced", () => {
  const html = render("fa", "", "Enter a valid date");
  assert.match(html, /<button[^>]*aria-label="Open calendar"[^>]*aria-haspopup="dialog"/);
  assert.match(html, /aria-invalid="true"/);
  assert.match(html, /aria-describedby="d-format d-error"/);
  assert.match(html, /role="alert"/);
});

test("raw invalid text is kept so the person can correct it", () => {
  assert.match(render("fa", "1404/12/30"), /value="1404\/12\/30"/);
});

test("a typed day that does not exist is never given as an ISO day", () => {
  for (const text of ["1405-12-30", "1405-07-31", " 1370-07-31 ", "1405/12/30", "1405-07-3x", "2026-12-32"]) {
    assert.equal(isoToDayNumber(typedDate(text, "jalali")), null, text);
  }
  for (const text of ["2026-02-30", "2026-13-01"]) assert.equal(isoToDayNumber(typedDate(text, "gregorian")), null, text);
  assert.equal(typedDate("1405-07-31", "jalali"), "1405/07/31");
  assert.equal(typedDate("1405-09-29", "jalali"), "2026-12-20");
  assert.equal(typedDate("2026-12-20", "gregorian"), "2026-12-20");
  assert.equal(typedDate("  ", "jalali"), "");
});

test("opening the calendar brings the whole popover into view before focusing the day", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("./DateField.tsx", import.meta.url), "utf8");
  assert.match(source, /popoverRef\.current\?\.scrollIntoView\?\.\(\{ block: "nearest", inline: "nearest" \}\)/);
  assert.match(source, /button\?\.focus\(\{ preventScroll: true \}\)/);
  const css = readFileSync(new URL("./DateField.module.css", import.meta.url), "utf8");
  assert.match(css, /\.popover \{[^}]*scroll-margin-block:/);
});
