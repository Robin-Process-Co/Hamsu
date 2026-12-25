import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { COMPANY_TYPES, COUNTRY_CODES, countryOptions } from "../countries.ts";
import { companyVerificationNoteKey, isPastIsoDate, legalEntityFieldErrors, toLatinDigits } from "./legalEntity.ts";

const valid = {
  legalName: "Synthetic Trading Co",
  countryOfIncorporation: "IR",
  companyType: "private_joint_stock",
  companyTypeOther: "",
  registrationNumber: "۵۴۳۲۱",
  registrationDate: "",
  ceoFirstName: "Sara",
  ceoLastName: "Example",
  ceoNationality: "DE",
};
const keys = (input: typeof valid) => legalEntityFieldErrors(input, (key) => key);

test("the structured minimum passes and an empty form flags every required field", () => {
  assert.deepEqual(keys(valid), {});
  const empty = Object.fromEntries(Object.keys(valid).map((k) => [k, ""])) as typeof valid;
  assert.deepEqual(Object.keys(keys(empty)).sort(), [
    "ceoFirstName",
    "ceoLastName",
    "ceoNationality",
    "companyType",
    "countryOfIncorporation",
    "legalName",
    "registrationNumber",
  ]);
});

test("invalid values get specific messages; the registration date is optional", () => {
  assert.equal(keys({ ...valid, registrationNumber: "<x>" }).registrationNumber, "registrationNumberInvalid");
  assert.equal(keys({ ...valid, registrationDate: "2999-01-01" }).registrationDate, "registrationDateInvalid");
  assert.equal(keys({ ...valid, companyType: "other" }).companyTypeOther, "fieldRequired");
  assert.deepEqual(keys({ ...valid, companyType: "other", companyTypeOther: "GmbH" }), {});
  assert.equal(keys({ ...valid, ceoNationality: "Iranian" }).ceoNationality, "selectRequired");
  assert.deepEqual(keys({ ...valid, countryOfIncorporation: "AE", ceoNationality: "IR" }), {});
});

test("digits and dates normalize the same way as the server", () => {
  assert.equal(toLatinDigits("۱۲۳٤٥"), "12345");
  assert.equal(isPastIsoDate("2024-02-29"), true);
  assert.equal(isPastIsoDate("2023-02-29"), false);
});

test("the note on company verification follows the country, in both languages", () => {
  assert.equal(companyVerificationNoteKey(""), null);
  assert.equal(companyVerificationNoteKey("IR"), "auth:legalEntityLaterNote");
  for (const code of COUNTRY_CODES.filter((c) => c !== "IR")) {
    assert.equal(companyVerificationNoteKey(code), "auth:foreignCompanyLaterNote", code);
  }
  for (const language of ["fa", "en"]) {
    const words = JSON.parse(readFileSync(join(process.cwd(), "public", "locales", language, "auth.json"), "utf8"));
    assert.ok(words.legalEntityLaterNote && words.foreignCompanyLaterNote, language);
    assert.notEqual(words.legalEntityLaterNote, words.foreignCompanyLaterNote);
  }
});

test("country and company-type lists are identical to the identity-service lists", () => {
  const server = readFileSync(
    join(process.cwd(), "..", "services", "identity-service", "src", "validation", "legal-entity.ts"),
    "utf8",
  );
  const codes = [...server.slice(server.indexOf("COUNTRY_CODES"), server.indexOf(".split")).matchAll(/"([A-Z ]+?)"/g)]
    .map((m) => m[1])
    .join(" ")
    .split(/\s+/)
    .filter(Boolean);
  assert.deepEqual([...COUNTRY_CODES], codes);
  assert.equal(COUNTRY_CODES.length, 249);
  for (const type of COMPANY_TYPES) assert.ok(server.includes(`"${type}"`), type);
});

test("country options are localized, start with Iran and can exclude it", () => {
  const fa = countryOptions("fa");
  assert.equal(fa[0].value, "IR");
  assert.equal(fa.length, 249);
  assert.ok(fa.every((option) => option.label && option.label !== "undefined"));
  assert.equal(countryOptions("en", ["IR"]).some((option) => option.value === "IR"), false);
});
