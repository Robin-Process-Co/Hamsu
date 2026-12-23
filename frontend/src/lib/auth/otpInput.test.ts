import assert from "node:assert/strict";
import test from "node:test";
import { formatRemaining, normalizeOtpDigits, toAsciiDigits } from "./otpInput.ts";
import { isValidIranianNationalId, normalizeIranianMobile, toLatinDigits } from "../validation/iran.ts";

test("normalizeOtpDigits keeps leading zeros and caps the length", () => {
  assert.equal(normalizeOtpDigits("012345"), "012345");
  assert.equal(normalizeOtpDigits("01234599"), "012345");
  assert.equal(normalizeOtpDigits("۱۲۳۴۵۶"), "123456");
  assert.equal(normalizeOtpDigits("١٢٣٤٥٦"), "123456");
  assert.equal(normalizeOtpDigits("12 34-56"), "123456");
});

test("toAsciiDigits accepts Persian, Arabic-Indic and Latin digits for identifiers", () => {
  assert.equal(toAsciiDigits("۰۰۱۲۳۴۵۶۷۸", 10), "0012345678");
  assert.equal(toAsciiDigits("٠٩١٢٣٤٥٦٧٨٩", 11), "09123456789");
  assert.equal(toAsciiDigits("0012345678", 10), "0012345678");
  assert.equal(toAsciiDigits("۱۰۱-۲۳۴ ۵۶۷۸۹", 11), "10123456789");
  assert.equal(toAsciiDigits("123456789012", 11), "12345678901");
});

test("registration identifiers accept Persian and Arabic-Indic digits", () => {
  assert.equal(isValidIranianNationalId(toLatinDigits("۰۰۱۳۵۴۲۴۱۹")), true);
  assert.equal(normalizeIranianMobile(toLatinDigits("۰۹۱۲۳۴۵۶۷۸۹")), "+989123456789");
  assert.equal(normalizeIranianMobile(toLatinDigits("٠٩١٢٣٤٥٦٧٨٩")), "+989123456789");
  assert.equal(normalizeIranianMobile(toLatinDigits("+989123456789")), "+989123456789");
});

test("formatRemaining uses MM:SS and Persian digits for fa", () => {
  assert.equal(formatRemaining(282, "en"), "04:42");
  assert.equal(formatRemaining(282, "fa"), "۰۴:۴۲");
  assert.equal(formatRemaining(0, "en"), "00:00");
  assert.equal(formatRemaining(-4, "fa"), "۰۰:۰۰");
});
