import { strict as assert } from "assert";
import {
  isValidIranianMobile,
  isValidIranianNationalId,
  isValidPasswordPolicy,
  normalizeIranianMobile,
  toLatinDigits,
} from "./iran";

/** Lightweight CI checks — no local Windows runtime required (runs in GitHub Actions). */
function run() {
  assert.equal(isValidIranianNationalId("0013542419"), true);
  // Persian and Arabic-Indic entry maps to Latin digits; leading zeros and "+" stay (TASK 13E).
  assert.equal(toLatinDigits("۰۰۱۳۵۴۲۴۱۹"), "0013542419");
  assert.equal(toLatinDigits("٠٠١٣٥٤٢٤١٩"), "0013542419");
  assert.equal(toLatinDigits("+۹۸۹۱۲۳۴۵۶۷۸۹"), "+989123456789");
  assert.equal(normalizeIranianMobile(toLatinDigits("۰۹۱۲۳۴۵۶۷۸۹")), "+989123456789");
  assert.equal(isValidIranianNationalId("0000000000"), false);
  assert.equal(isValidIranianNationalId("123"), false);

  assert.equal(normalizeIranianMobile("09121234567"), "+989121234567");
  assert.equal(normalizeIranianMobile("+989121234567"), "+989121234567");
  assert.equal(isValidIranianMobile("02112345678"), false);

  assert.equal(isValidPasswordPolicy("Abcd123!"), true);
  assert.equal(isValidPasswordPolicy("short1!"), false);
  assert.equal(isValidPasswordPolicy("alllowercase1!"), false);

  // eslint-disable-next-line no-console
  console.log("identity-service validation tests passed");
}

run();
