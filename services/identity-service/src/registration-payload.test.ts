/**
 * Structured legal-entity registration (D-123 amendment 2026-12-22, TASK 13C):
 * category isolation, legacy compatibility and DTO validation. No database.
 */
import assert from "assert";
import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import { StartRegistrationDto } from "./dto/registration.dto";
import { accountCategoryOf, legalEntityColumns, pickRegistrationFields } from "./registration-payload";
import { isPastIsoDate, toLatinDigits } from "./validation/legal-entity";
import { countedMailbox } from "./validation/mailbox";

const base = { email: "synthetic@example.test", termsAccepted: true };
const legal = {
  ...base,
  category: "legal_entity",
  legalName: "Synthetic Trading Co",
  countryOfIncorporation: "IR",
  companyType: "private_joint_stock",
  registrationNumber: "۵۴۳۲۱",
  registrationDate: "2015-06-30",
  ceoFirstName: "Sara",
  ceoLastName: "Example",
  ceoNationality: "DE",
};

function errorsOf(body: Record<string, unknown>): string[] {
  const dto = plainToInstance(StartRegistrationDto, body);
  return validateSync(dto, { whitelist: true, forbidNonWhitelisted: true }).map((e) => e.property).sort();
}

// --- The address, and the form that limits count by (§5.2).
for (const email of ["a.b+c@example.test", "o'neil@example.test", "box@b\u00fccher.test", "b\u00fccher@example.test"]) assert.deepEqual(errorsOf({ ...legal, email }), [], email);
for (const email of ['"box"@example.test', '"b\\ox"@example.test', '"b ox"@example.test', "bo\u00adx@example.test", "\uff42ox@example.test"]) {
  assert.deepEqual(errorsOf({ ...legal, email }), ["email"], email);
}
for (const [one, other] of [
  ["Box@Example.test", " box@example.test "], ["a.b.c@gmail.com", "abc@googlemail.com"], ["a.b+x@gmail.com", "ab+x@gmail.com"],
  ["box@b\u00fccher.test", "box@xn--bcher-kva.test"],
]) {
  assert.ok(countedMailbox(one));
  assert.deepEqual(countedMailbox(one), countedMailbox(other), one);
}
assert.notEqual(countedMailbox("a.b@example.test")?.mailbox, countedMailbox("ab@example.test")?.mailbox, "dots count elsewhere");
assert.notEqual(countedMailbox("a+x@gmail.com")?.address, countedMailbox("a@gmail.com")?.address);
assert.equal(countedMailbox("a+x@gmail.com")?.mailbox, "a@gmail.com");

// --- DTO: the structured minimum validates; free text is no longer accepted.
assert.deepEqual(errorsOf(legal), []);
assert.equal(plainToInstance(StartRegistrationDto, legal).registrationNumber, "54321", "Persian digits normalize");
assert.deepEqual(errorsOf({ ...legal, registrationDate: undefined }), [], "registration date is optional");
assert.deepEqual(errorsOf({ ...legal, companyRegistrationInfo: "free text" }), ["companyRegistrationInfo"]);
assert.deepEqual(errorsOf({ ...legal, ceoIdentityInfo: "free text" }), ["ceoIdentityInfo"]);
assert.deepEqual(
  errorsOf({ ...base, category: "legal_entity" }),
  ["ceoFirstName", "ceoLastName", "ceoNationality", "companyType", "countryOfIncorporation", "legalName", "registrationNumber"],
  "every missing structured field is reported",
);
assert.deepEqual(errorsOf({ ...legal, countryOfIncorporation: "Iran" }), ["countryOfIncorporation"]);
assert.deepEqual(errorsOf({ ...legal, ceoNationality: "XX" }), ["ceoNationality"]);
assert.deepEqual(errorsOf({ ...legal, companyType: "llc" }), ["companyType"]);
assert.deepEqual(errorsOf({ ...legal, companyType: "other" }), ["companyTypeOther"]);
assert.deepEqual(errorsOf({ ...legal, companyType: "other", companyTypeOther: "GmbH" }), []);
assert.deepEqual(errorsOf({ ...legal, registrationNumber: "<script>" }), ["registrationNumber"]);
assert.deepEqual(errorsOf({ ...legal, registrationDate: "2015-02-30" }), ["registrationDate"]);
assert.deepEqual(errorsOf({ ...legal, registrationDate: "2999-01-01" }), ["registrationDate"]);
// Company jurisdiction and CEO nationality are independent: a foreign CEO of an Iranian company is valid.
assert.deepEqual(errorsOf({ ...legal, countryOfIncorporation: "AE", ceoNationality: "IR" }), []);

// --- Non-Iranian individual nationality is a country code other than IR.
const foreign = { ...base, category: "individual", individualOrigin: "non_iranian", firstName: "A", lastName: "B" };
assert.deepEqual(errorsOf({ ...foreign, nationality: "AE" }), []);
assert.deepEqual(errorsOf({ ...foreign, nationality: "IR" }), ["nationality"]);
assert.deepEqual(errorsOf({ ...foreign, nationality: "Emirati" }), ["nationality"]);

// --- Category isolation: abandoned category data never reaches the stored request.
const switched = {
  ...legal,
  category: "individual",
  individualOrigin: "non_iranian",
  firstName: "Ali",
  lastName: "Example",
  nationality: "AE",
  nationalId: "0012345678",
  mobile: "09120000000",
};
const individual = pickRegistrationFields(switched, accountCategoryOf(switched as never));
assert.equal(accountCategoryOf(switched as never), "non_iranian_individual");
for (const key of ["legalName", "companyType", "registrationNumber", "ceoFirstName", "nationalId", "mobile"]) {
  assert.equal(key in individual, false, `${key} is dropped for a non-Iranian individual`);
}
assert.equal(individual.nationality, "AE");
const company = pickRegistrationFields({ ...switched, category: "legal_entity", companyTypeOther: "stale" }, "legal_entity_operator");
for (const key of ["firstName", "lastName", "nationality", "nationalId", "mobile", "individualOrigin", "companyTypeOther"]) {
  assert.equal(key in company, false, `${key} is dropped for a legal entity`);
}

// --- Persistence columns: structured rows compose the display name; legacy requests stay verbatim.
const structured = legalEntityColumns({ ...legal, registrationNumber: "54321" });
assert.equal(structured.organization.registration_data_format, "structured");
assert.equal(structured.organization.company_registration_info, null);
assert.equal(structured.organization.company_type_other, null);
assert.equal(structured.operator.ceo_full_name, "Sara Example");
assert.equal(structured.operator.ceo_nationality_country_code, "DE");
const legacy = legalEntityColumns({
  legalName: "Old Co",
  countryOfIncorporation: "IR",
  companyRegistrationInfo: "Reg 12 Tehran",
  ceoFullName: "Old CEO",
  ceoIdentityInfo: "free text",
});
assert.equal(legacy.organization.registration_data_format, "legacy_text");
assert.equal(legacy.organization.company_registration_info, "Reg 12 Tehran");
assert.equal(legacy.organization.registration_number, null, "legacy text is never parsed");
assert.equal(legacy.operator.ceo_identity_info, "free text");
assert.equal(legacy.operator.ceo_first_name, null);

// --- Helpers.
assert.equal(toLatinDigits("۱۲۳٤٥"), "12345");
assert.equal(isPastIsoDate("2024-02-29"), true);
assert.equal(isPastIsoDate("2023-02-29"), false);
assert.equal(isPastIsoDate("1799-12-31"), false);

console.log("registration-payload.test.ts: ok");
