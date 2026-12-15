const assert = require("assert");

/** Mirrors admin/src/lib/otp-digits.ts */
function normalizeOtpDigits(raw) {
  let out = "";
  for (const ch of raw) {
    const code = ch.codePointAt(0);
    if (code === undefined) continue;
    if (code >= 0x30 && code <= 0x39) {
      out += ch;
      continue;
    }
    if (code >= 0x0660 && code <= 0x0669) {
      out += String(code - 0x0660);
      continue;
    }
    if (code >= 0x06f0 && code <= 0x06f9) {
      out += String(code - 0x06f0);
      continue;
    }
  }
  return out;
}

function normalizeOtpInput(raw, maxLen = 6) {
  return normalizeOtpDigits(raw).slice(0, maxLen);
}

function isCompleteTotpCode(raw, digits = 6) {
  const normalized = normalizeOtpDigits(raw);
  return normalized.length === digits && /^\d+$/.test(normalized);
}

assert.equal(normalizeOtpDigits("012345"), "012345");
assert.equal(normalizeOtpDigits("۱۲۳۴۵۶"), "123456");
assert.equal(normalizeOtpDigits("٠١٢٣٤٥"), "012345");
assert.equal(normalizeOtpInput("۱۲۳۴۵۶۷۸"), "123456");
assert.equal(isCompleteTotpCode("۱۲۳۴۵۶"), true);
assert.equal(isCompleteTotpCode("12345"), false);
assert.equal(isCompleteTotpCode(""), false);
assert.equal(isCompleteTotpCode("12 34 56"), true);

/** Empty TOTP while a challenge cookie exists must not be treated as require_totp success. */
function loginPostEmptyTotpWithChallenge(hasChallengeCookie, totpRaw) {
  const totp = totpRaw ? normalizeOtpDigits(String(totpRaw)).trim() : "";
  if (hasChallengeCookie && !totp) {
    return {
      ok: false,
      code: "VALIDATION",
      message: "کد تایید دو مرحله‌ای الزامی است.",
      require_totp: false,
    };
  }
  return { ok: true, require_totp: true };
}
assert.equal(loginPostEmptyTotpWithChallenge(true, "").ok, false);
assert.equal(loginPostEmptyTotpWithChallenge(true, "").require_totp, false);
assert.equal(loginPostEmptyTotpWithChallenge(true, "۱۲۳۴۵۶").ok, true);

/** Already on TOTP step + require_totp response is a client validation failure, not silence. */
function totpStepRequireTotpResponse(step, body) {
  if (step === "totp" && body.require_totp) {
    return {
      stayOnTotp: true,
      message: "کد تایید دو مرحله‌ای الزامی است.",
    };
  }
  return { stayOnTotp: false, message: null };
}
assert.equal(totpStepRequireTotpResponse("totp", { require_totp: true }).message.includes("کد"), true);
assert.equal(totpStepRequireTotpResponse("credentials", { require_totp: true }).message, null);

console.log("otp-digits.test.cjs: ok");
