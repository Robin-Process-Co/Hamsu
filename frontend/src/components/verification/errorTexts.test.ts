import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const frontendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const service = path.join(frontendRoot, "../services/identity-service/src");
/** What answers the steps of the verification page. */
const SOURCES = ["kyc/kyc.service.ts", "kyc/provider-call.ts", "kyc/upload.guard.ts", "legal/identity-consent.ts", "participation/identity-test-window.ts"];
/** Answers of the same service file to the Super Admin, who opens and ends the time for a check in the Admin panel. */
const ADMIN_ONLY = new Set(["IDENTITY_TESTS_CLOSED", "ACCOUNT_NOT_FOUND", "ACCOUNT_NOT_ACTIVE", "IDENTITY_TEST_REFUSED", "IDENTITY_TEST_RUNNING", "IDENTITY_TEST_ASKED", "IDENTITY_TEST_LIMIT", "IDENTITY_TEST_NO_SMS", "IDENTITY_TEST_NOT_FOUND", "IDENTITY_TEST_ENDED"]);
/** The consent panel has its own sentence for this one. */
const SHOWN_ELSEWHERE = new Set(["CONSENT_VERSION_CHANGED"]);

test("every refusal of a verification step has its own sentence in both languages", () => {
  const codes = new Set(SOURCES.flatMap((file) =>
    [...readFileSync(path.join(service, file), "utf8").matchAll(/\bcode: "([A-Z_]+)"/g)].map((match) => match[1])
      .filter((code) => !file.startsWith("participation/") || !ADMIN_ONLY.has(code))));
  assert.ok(codes.has("TEST_ACCOUNT_NOT_SENT") && codes.has("CONSENT_NOT_AVAILABLE") && codes.has("IDENTITY_TEST_CODES_USED") && codes.size > 20, "the codes are read from the service");
  for (const locale of ["fa", "en"]) {
    const texts = JSON.parse(readFileSync(path.join(frontendRoot, `public/locales/${locale}/verification.json`), "utf8")).error as Record<string, string>;
    assert.deepEqual([...codes].filter((code) => !SHOWN_ELSEWHERE.has(code) && !texts[code]), [], locale);
  }
});
