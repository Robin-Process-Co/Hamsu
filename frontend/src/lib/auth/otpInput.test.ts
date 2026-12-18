import assert from "node:assert/strict";
import test from "node:test";
import { formatRemaining, normalizeOtpDigits } from "./otpInput.ts";

test("normalizeOtpDigits keeps leading zeros and caps the length", () => {
  assert.equal(normalizeOtpDigits("012345"), "012345");
  assert.equal(normalizeOtpDigits("01234599"), "012345");
  assert.equal(normalizeOtpDigits("۱۲۳۴۵۶"), "123456");
  assert.equal(normalizeOtpDigits("١٢٣٤٥٦"), "123456");
  assert.equal(normalizeOtpDigits("12 34-56"), "123456");
});

test("formatRemaining uses MM:SS and Persian digits for fa", () => {
  assert.equal(formatRemaining(282, "en"), "04:42");
  assert.equal(formatRemaining(282, "fa"), "۰۴:۴۲");
  assert.equal(formatRemaining(0, "en"), "00:00");
  assert.equal(formatRemaining(-4, "fa"), "۰۰:۰۰");
});
