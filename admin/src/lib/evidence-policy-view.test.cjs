const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
require("ts-node").register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});
const view = require("./evidence-policy-view.ts");
const { COUNTRY_CODES } = require("./countries.ts");

const at = "2027-01-01T08:00:00.000Z";
const draft = {
  version: 2, status: "draft", ruleCount: 1, isAuthor: true, preparedBy: "operator", preparedAt: at, changeNote: "n", approvedBy: null, approvalReference: null,
  soleApproval: null, effectiveFrom: null, effectiveUntil: null, retiredBy: null, retireReason: null,
};
const approved = { ...draft, version: 1, status: "approved", approvedBy: "operator", approvalReference: "r", soleApproval: true, effectiveFrom: at };
const retired = { ...approved, status: "retired", effectiveUntil: at, retiredBy: "operator", retireReason: "Replaced by version 2" };
const rights = { mayPrepare: true, mayApprove: true, approvesAlone: false };
const list = (versions, newest, inForce) => ({ ...rights, newest, inForce, versions });

assert.equal(view.parsePolicies(list([draft, approved], 2, 1)).versions.length, 2);
assert.equal(view.parsePolicies(list([], 0, null)).newest, 0);
// The version in force is never guessed: an answer that contradicts itself is not shown.
for (const broken of [null, {}, list([draft, approved], 2, null), list([draft], 2, 1), list([draft], 1, null), list([approved, { ...approved, version: 2 }], 2, 1), list([{ ...draft, status: "open" }], 2, null),
  list([{ ...approved, effectiveFrom: null }], 1, 1), list([{ ...approved, effectiveUntil: at }], 1, 1), list([{ ...retired, effectiveUntil: null }], 1, null), list([{ ...draft, isAuthor: undefined }], 2, null),
  { ...list([draft], 2, null), approvesAlone: undefined }]) assert.equal(view.parsePolicies(broken), null, JSON.stringify(broken));

const passport = { partyType: "natural_person", scheme: "passport", issuingCountry: "DE", jurisdiction: "", issuingAuthority: "", characters: "letters_digits", minLength: 9, maxLength: 9, canEstablishParty: true };
const unknownShape = { ...passport, characters: null, minLength: null, maxLength: null };
assert.equal(view.parsePolicy({ ...draft, ...rights, rules: [passport, unknownShape] }).rules.length, 2);
for (const rule of [null, { ...passport, scheme: "driving_licence" }, { ...passport, scheme: "toString" }, { ...passport, characters: null }, { ...passport, minLength: "9" }, { ...passport, canEstablishParty: undefined }]) {
  assert.equal(view.parsePolicy({ ...draft, ...rights, rules: [rule] }), null, JSON.stringify(rule));
}

assert.deepEqual([[draft, 2], [draft, 3], [draft, null], [approved, 2], [retired, 2]].map(([entry, newest]) => view.versionState(entry, newest).name), ["draft", "overtaken", "draft", "in-force", "ended"]);
assert.equal(view.endReason("Replaced by version 12"), "نسخهٔ ۱۲ جای آن را گرفت.");
assert.equal(view.endReason("دلیل"), "دلیل");
assert.equal(view.endReason(null), null);
assert.equal(view.numberShape(passport), "رقم و حرف انگلیسی، ۹ نویسه");
assert.equal(view.numberShape({ ...passport, characters: "digits", minLength: 8 }), "فقط رقم، ۸ تا ۹ نویسه");
assert.equal(view.numberShape(unknownShape), "قالب دیگری دارد");

// Reading the form gives back the rule that it came from.
assert.deepEqual(view.readRule(view.ruleForm(passport), []), { rule: passport, problems: {} });
const form = (more) => ({ ...view.ruleForm(passport), ...more });
const problems = (more, others = []) => Object.keys(view.readRule(form(more), others).problems).sort();
assert.deepEqual(Object.keys(view.readRule(view.EMPTY_RULE, []).problems).sort(), ["characters", "issuingCountry", "maxLength", "minLength"]);
assert.deepEqual(view.readRule(form({ minLength: "۸", maxLength: " ٩ " }), []).rule.minLength, 8);
for (const bad of ["0", "65", "-1", "8.5", "1e1", "abc", "۱۲۳"]) assert.deepEqual(problems({ maxLength: bad }), ["maxLength"], bad);
assert.deepEqual(problems({ minLength: "10" }), ["maxLength"]);
assert.deepEqual(problems({}, [passport]), ["rule"]);
assert.deepEqual(problems({}, [{ ...passport, issuingCountry: "FR" }]), []);
// Another number shape does not make it another document.
assert.deepEqual(problems({}, [{ ...passport, maxLength: 12 }]), ["rule"]);

const company = { partyType: "legal_entity", scheme: "company_registration", jurisdiction: "de-by", issuingAuthority: " registry_1 " };
assert.deepEqual(problems(company), []);
const read = view.readRule(form(company), []).rule;
assert.deepEqual([read.jurisdiction, read.issuingAuthority], ["DE-BY", "REGISTRY_1"]);
assert.deepEqual(problems({ ...company, jurisdiction: "", issuingAuthority: "" }), ["issuingAuthority", "jurisdiction"]);
for (const bad of ["FR", "DEU", "DE-", "DE-BY-X", "DE_BY"]) assert.deepEqual(problems({ ...company, jurisdiction: bad }), ["jurisdiction"], bad);
for (const bad of ["ثبت", "-A", "A B", "A".repeat(65)]) assert.deepEqual(problems({ ...company, issuingAuthority: bad }), ["issuingAuthority"], bad);

// Another document drops what it cannot have, so nothing unseen is sent.
const lei = view.withScheme(form({ ...company, canEstablishParty: true }), "lei");
assert.deepEqual([lei.issuingCountry, lei.jurisdiction, lei.issuingAuthority, lei.canEstablishParty], ["", "", "", false]);
assert.deepEqual(view.readRule(lei, []).problems, {});
assert.equal(view.withScheme(form({ issuingCountry: "IR", scheme: "residence_identifier" }), "passport").issuingCountry, "");
assert.equal(view.withScheme(form({ issuingCountry: "IR", scheme: "residence_identifier" }), "tax_identifier").issuingCountry, "IR");
assert.deepEqual(view.schemesFor("natural_person"), ["passport", "national_identity_document", "residence_identifier", "tax_identifier"]);
assert.deepEqual(view.schemesFor("legal_entity"), ["company_registration", "lei", "tax_identifier"]);
assert.equal(view.countriesFor("passport").some((country) => country.code === "IR"), false);
assert.equal(view.countriesFor("residence_identifier").length, COUNTRY_CODES.length);

assert.equal(view.versionProblem([], "n").at, "rules");
assert.equal(view.versionProblem([unknownShape], "n").at, "rules");
assert.equal(view.versionProblem(Array(501).fill(passport), "n").at, "rules");
assert.equal(view.versionProblem([passport], "  ").at, "note");
assert.equal(view.versionProblem([passport], "n"), null);

// The service has the last word; these lists must not drift from it.
const service = (file) => fs.readFileSync(path.join(__dirname, "../../../services/identity-service", file), "utf8");
const codes = (text) => [...text.slice(text.indexOf("COUNTRY_CODES")).split(".split(")[0].matchAll(/\b[A-Z]{2}\b/g)].map((match) => match[0]);
assert.deepEqual([...COUNTRY_CODES], codes(service("src/validation/legal-entity.ts")));
const policy = service("src/policy/evidence-policy.ts");
assert.deepEqual(Object.keys(view.SCHEMES), [...policy.split("EVIDENCE_SCHEMES = [")[1].split("]")[0].matchAll(/"(\w+)"/g)].map((match) => match[1]));
assert.match(policy, /new Set<Scheme>\(\["lei", "tax_identifier"\]\)/);
assert.deepEqual(Object.keys(view.SCHEMES).filter((scheme) => view.SCHEMES[scheme].supporting), ["lei", "tax_identifier"]);
for (const errorCode of view.STALE_CODES) assert.ok(policy.includes(`"${errorCode}"`) && !view.evidenceError(errorCode, 409).includes("409"), errorCode);
assert.match(view.evidenceError(null, 503), /چیزی عوض نشد/);

console.log("evidence-policy-view.test.cjs: ok");
