import assert from "node:assert/strict";
import { checkValue, checkValues, compareDecimal, parseDefinition, type AttributeDefinition } from "../../src/catalog/attributes";
import { cleanFilename, verifiedContentType } from "../../src/documents/documents";
import { test } from "../harness";

const define = (extra: Record<string, unknown>) =>
  parseDefinition({ key: "a", dataType: "decimal", labelFa: "الف", labelEn: "A", ...extra }, 0);
const field = (fn: () => unknown) => {
  try { fn(); return "ok"; } catch (err) { return (err as { definitionField?: string }).definitionField ?? String(err); }
};

test("attribute engine: every data type accepts a valid value and refuses an invalid one", () => {
  const cases: Array<[Record<string, unknown>, unknown, unknown, unknown]> = [
    [{ dataType: "short_text" }, " SN-150 ", "SN-150", 5],
    [{ dataType: "long_text" }, "notes", "notes", ""],
    [{ dataType: "integer" }, "95", "95", "95.5"],
    [{ dataType: "decimal" }, "010.50", "10.5", "1e3"],
    [{ dataType: "numeric_range" }, { min: "60", max: "70" }, { min: "60", max: "70" }, { min: "70", max: "60" }],
    [{ dataType: "single_select", options: [{ value: "x", labelFa: "ایکس", labelEn: "X" }] }, "x", "x", "y"],
    [{ dataType: "multi_select", options: [{ value: "x", labelFa: "ایکس", labelEn: "X" }, { value: "y", labelFa: "وای", labelEn: "Y" }] }, ["x", "y"], ["x", "y"], ["x", "x"]],
    [{ dataType: "boolean" }, false, false, "true"],
    [{ dataType: "date" }, "2027-02-28", "2027-02-28", "2027-02-30"],
    [{ dataType: "document_reference" }, "0F8FAD5B-D9CB-469F-A165-70867728950E", "0f8fad5b-d9cb-469f-a165-70867728950e", "file.pdf"],
  ];
  for (const [extra, good, canonical, bad] of cases) {
    const definition = define(extra);
    assert.deepEqual(checkValue(definition, good), { value: canonical }, String(extra.dataType));
    assert.ok("code" in checkValue(definition, bad), `${extra.dataType} must refuse ${JSON.stringify(bad)}`);
  }
});

test("attribute engine: bounds use exact decimals; length and required are configurable", () => {
  const bounded = define({ minValue: "0.1", maxValue: "0.3" });
  assert.deepEqual(checkValue(bounded, "0.3"), { value: "0.3" });
  assert.deepEqual(checkValue(bounded, "0.3000000001"), { code: "ABOVE_MAXIMUM" });
  assert.deepEqual(checkValue(bounded, "0.09"), { code: "BELOW_MINIMUM" });
  assert.equal(compareDecimal("0.1", "0.10"), 0);
  assert.equal(compareDecimal("-2", "1"), -1);
  assert.deepEqual(checkValue(define({ dataType: "short_text", maxLength: 3 }), "abcd"), { code: "TOO_LONG" });

  const definitions: AttributeDefinition[] = [define({ key: "need", required: true }), define({ key: "free" })];
  const options = { applicability: "organizer_specification" as const, prefix: "specifications" };
  assert.deepEqual(checkValues(definitions, {}, { ...options, complete: false }).problems, []);
  assert.deepEqual(checkValues(definitions, {}, { ...options, complete: true }).problems, [{ field: "specifications.need", code: "REQUIRED" }]);
  assert.deepEqual(
    checkValues(definitions, { need: "1", gone: "2" }, { ...options, complete: true }).problems,
    [{ field: "specifications.gone", code: "UNKNOWN_ATTRIBUTE" }],
  );
});

test("attribute engine: organizer specifications and participant requirements are separate sets", () => {
  const definitions = [
    define({ key: "spec" }),
    define({ key: "licensed", dataType: "boolean", applicability: "participant_requirement", required: true }),
  ];
  const organizer = checkValues(definitions, { licensed: true }, { applicability: "organizer_specification", complete: true, prefix: "s" });
  assert.deepEqual(organizer.problems, [{ field: "s.licensed", code: "UNKNOWN_ATTRIBUTE" }]);
  const participant = (declared: Record<string, unknown>) =>
    checkValues(definitions, declared, { applicability: "participant_requirement", complete: true, prefix: "d" }).problems;
  assert.deepEqual(participant({ licensed: true }), []);
  // A required yes/no declaration is a confirmation: "no" does not meet it.
  assert.deepEqual(participant({ licensed: false }), [{ field: "d.licensed", code: "REQUIRED" }]);
});

test("attribute definitions: invalid configuration is refused with the field that is wrong", () => {
  assert.equal(field(() => define({ key: "Bad Key" })), "attributes[0].key");
  assert.equal(field(() => define({ dataType: "currency" })), "attributes[0].dataType");
  assert.equal(field(() => define({ minValue: "5", maxValue: "1" })), "attributes[0].minValue");
  assert.equal(field(() => define({ dataType: "boolean", minValue: "1" })), "attributes[0].minValue");
  assert.equal(field(() => define({ dataType: "single_select" })), "attributes[0].options");
  assert.equal(field(() => define({ options: [] })), "attributes[0].options");
  assert.equal(field(() => define({ applicability: "participant_requirement", visibility: "organizer_and_admin" })), "attributes[0].visibility");
  assert.equal(field(() => define({ dataType: "document_reference", applicability: "participant_requirement" })), "attributes[0].dataType");
});

test("documents: the file signature decides the type; declared type and extension must agree", () => {
  const pdf = Buffer.from("%PDF-1.7 body");
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
  assert.equal(verifiedContentType(pdf, "application/pdf", "COA.PDF"), "application/pdf");
  assert.equal(verifiedContentType(jpg, "image/jpeg", "scan.jpeg"), "image/jpeg");
  assert.equal(verifiedContentType(png, "image/png; charset=binary", "a.png"), "image/png");
  assert.equal(verifiedContentType(pdf, "image/png", "a.pdf"), null);
  assert.equal(verifiedContentType(pdf, "application/pdf", "a.pdf.exe"), null);
  assert.equal(verifiedContentType(Buffer.from("MZ\u0090\u0000 program"), "application/pdf", "a.pdf"), null);
  assert.equal(verifiedContentType(Buffer.from("<html><script>"), "image/png", "a.png"), null);
});

test("documents: a file name is reduced to a safe display name", () => {
  assert.equal(cleanFilename("..\\..\\secret\\گواهی آنالیز.pdf"), "گواهی آنالیز.pdf");
  assert.equal(cleanFilename("/etc/passwd"), "passwd");
  assert.equal(cleanFilename("a\u202egnp.exe"), "agnp.exe");
  assert.equal(cleanFilename("  "), null);
  assert.equal(cleanFilename(".."), null);
  assert.equal(cleanFilename("x".repeat(201)), null);
});
