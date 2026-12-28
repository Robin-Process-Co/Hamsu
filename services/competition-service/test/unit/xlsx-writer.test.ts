import assert from "node:assert/strict";
import { inflateRawSync } from "zlib";
import { safeCellText, writeXlsx, XLSX_MAX_CELL_CHARS, XLSX_MAX_ROWS, type XlsxSheet } from "../../src/infra/xlsx-writer";
import { test } from "../harness";

/** An independent reader of the zip container: central directory, then each entry inflated and its CRC checked. */
function unzip(file: Buffer): Map<string, string> {
  const end = file.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end >= 0 && end + 22 === file.length, "end of central directory at the end, no comment");
  const count = file.readUInt16LE(end + 10);
  let at = file.readUInt32LE(end + 16);
  assert.equal(at + file.readUInt32LE(end + 12), end);
  const out = new Map<string, string>();
  for (let i = 0; i < count; i += 1) {
    assert.equal(file.readUInt32LE(at), 0x02014b50);
    const [crc, packedSize, size, nameLength, localAt] = [file.readUInt32LE(at + 16), file.readUInt32LE(at + 20), file.readUInt32LE(at + 24), file.readUInt16LE(at + 28), file.readUInt32LE(at + 42)];
    const name = file.subarray(at + 46, at + 46 + nameLength).toString("ascii");
    assert.equal(file.readUInt32LE(localAt), 0x04034b50);
    assert.equal(file.subarray(localAt + 30, localAt + 30 + nameLength).toString("ascii"), name);
    const data = inflateRawSync(file.subarray(localAt + 30 + nameLength, localAt + 30 + nameLength + packedSize));
    assert.equal(data.length, size);
    let c = 0xffffffff;
    for (const byte of data) {
      c ^= byte;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    assert.equal((c ^ 0xffffffff) >>> 0, crc, `crc of ${name}`);
    out.set(name, data.toString("utf8"));
    at += 46 + nameLength;
  }
  return out;
}

const unescape = (text: string) => text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
/** Every cell of the sheet as [reference, kind, value]. */
function cells(sheetXml: string): [string, "n" | "s", string][] {
  const found: [string, "n" | "s", string][] = [];
  const pattern = /<c r="([A-Z]+\d+)"(?: t="inlineStr")?>(?:<v>([^<]*)<\/v>|<is><t xml:space="preserve">([^<]*)<\/t><\/is>)<\/c>/g;
  for (let m = pattern.exec(sheetXml); m; m = pattern.exec(sheetXml)) found.push([m[1], m[2] !== undefined ? "n" : "s", m[2] !== undefined ? m[2] : unescape(m[3])]);
  return found;
}
const sheet = (rows: (string | null)[][], extra: Partial<XlsxSheet> = {}): XlsxSheet => ({
  name: "Invoices", columns: [{ header: "Number", type: "text" }, { header: "Amount", type: "number" }, { header: "Note", type: "text" }], rows, ...extra,
});

test("xlsx writer: a valid zip of the six parts, and every cell reads back as written", () => {
  const file = writeXlsx(sheet([
    ["INV-1405-000001", "600.00", "روغن پایه <SN-150> & \"co\""],
    ["INV-1405-000002", "-12", null],
  ], { rightToLeft: true }));
  const parts = unzip(file);
  assert.deepEqual([...parts.keys()], ["[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/worksheets/sheet1.xml"]);
  assert.match(parts.get("xl/workbook.xml")!, /<sheet name="Invoices" sheetId="1" r:id="rId1"\/>/);
  const xmlText = parts.get("xl/worksheets/sheet1.xml")!;
  assert.match(xmlText, /rightToLeft="1"/);
  assert.deepEqual(cells(xmlText), [
    ["A1", "s", "Number"], ["B1", "s", "Amount"], ["C1", "s", "Note"],
    ["A2", "s", "INV-1405-000001"], ["B2", "n", "600.00"], ["C2", "s", "روغن پایه <SN-150> & \"co\""],
    ["A3", "s", "INV-1405-000002"], ["B3", "n", "-12"],
  ]);
  // No formula element exists anywhere, and equal input gives equal bytes.
  assert.equal(/<f[ >]/.test(xmlText), false);
  assert.equal(Buffer.compare(file, writeXlsx(sheet([["INV-1405-000001", "600.00", "روغن پایه <SN-150> & \"co\""], ["INV-1405-000002", "-12", null]], { rightToLeft: true }))), 0);
});

test("xlsx writer: a text that could be read as a formula is stored as neutralized text, in text and in number columns", () => {
  for (const value of ["=1+1", "+cmd|' /C calc'!A0", "-2+3", "@SUM(A1)", "\t=1", "\r=1", "=HYPERLINK(\"http://x\",\"y\")"]) {
    assert.equal(safeCellText(value), `'${value}`, JSON.stringify(value));
  }
  // A forbidden character in front cannot hide the start: it is dropped first, then the text is checked.
  assert.deepEqual([safeCellText("\u0000=1+1"), safeCellText("\u0008\u0001@SUM(A1)"), safeCellText("\uD800-2+3")], ["'=1+1", "'@SUM(A1)", "'-2+3"]);
  assert.deepEqual(cells(unzip(writeXlsx(sheet([["\u0000=A1", "\u0000=2*3", null]]))).get("xl/worksheets/sheet1.xml")!).slice(3), [["A2", "s", "'=A1"], ["B2", "s", "'=2*3"]]);
  // What is not a formula stays as typed, a negative decimal included.
  for (const value of ["-5.00", "-12", "plain", " =not at the start", "a=b"]) assert.equal(safeCellText(value), value, value);

  const xmlText = unzip(writeXlsx(sheet([["=A1", "=2*3", "+1"], ["x", "1e5", "-"]]))).get("xl/worksheets/sheet1.xml")!;
  assert.deepEqual(cells(xmlText).slice(3), [
    ["A2", "s", "'=A1"], ["B2", "s", "'=2*3"], ["C2", "s", "'+1"],
    // A value of a number column that is not a plain decimal is text, never a number.
    ["A3", "s", "x"], ["B3", "s", "1e5"], ["C3", "s", "'-"],
  ]);
  // A header is text as well.
  const headers = unzip(writeXlsx({ name: "s", columns: [{ header: "=cmd", type: "text" }], rows: [] })).get("xl/worksheets/sheet1.xml")!;
  assert.deepEqual(cells(headers), [["A1", "s", "'=cmd"]]);
});

test("xlsx writer: an amount is a number only while every digit survives; longer amounts are text", () => {
  const xmlText = unzip(writeXlsx(sheet([
    ["a", "123456789012345", null],        // 15 significant digits: exact
    ["b", "1234567890123456", null],       // 16: text
    ["c", "1000000000000.25", null],       // 15 with the fraction: exact
    ["d", "10000000000000.25", null],      // 16: text
    ["e", "0.000120", null],               // leading zeros do not count
    ["f", "-999999999999999", null],
  ]))).get("xl/worksheets/sheet1.xml")!;
  assert.deepEqual(cells(xmlText).filter(([ref]) => ref.startsWith("B")).slice(1), [
    ["B2", "n", "123456789012345"], ["B3", "s", "1234567890123456"], ["B4", "n", "1000000000000.25"],
    ["B5", "s", "10000000000000.25"], ["B6", "n", "0.000120"], ["B7", "n", "-999999999999999"],
  ]);
});

test("xlsx writer: characters XML forbids are dropped, sheet names are made acceptable, and no partial file is produced", () => {
  const parts = unzip(writeXlsx({ name: "a/b[c]:d*e?f\\g and a name longer than thirty-one characters", columns: [{ header: "h", type: "text" }], rows: [["a\u0000b\u0008c\uD800d\ne"]] }));
  assert.deepEqual(cells(parts.get("xl/worksheets/sheet1.xml")!)[1], ["A2", "s", "abcd\ne"]);
  const name = /<sheet name="([^"]*)"/.exec(parts.get("xl/workbook.xml")!)![1];
  assert.deepEqual([name.length <= 31, /[[\]:*?/\\]/.test(name)], [true, false]);
  assert.match(unzip(writeXlsx({ name: " ", columns: [{ header: "h", type: "text" }], rows: [] })).get("xl/workbook.xml")!, /<sheet name="Sheet1"/);

  // A name may not begin or end with an apostrophe, also when the cut to 31 characters would leave one at the end.
  for (const raw of ["'quoted'", "  'x", `${"a".repeat(30)}'tail`, "'''"]) {
    const made = /<sheet name="([^"]*)"/.exec(unzip(writeXlsx({ name: raw, columns: [{ header: "h", type: "text" }], rows: [] })).get("xl/workbook.xml")!)![1];
    assert.deepEqual([made.length > 0 && made.length <= 31, made.startsWith("'"), made.endsWith("'")], [true, false, false], raw);
  }
  // A literal _x0041_ would be read back as "A": its underscore is escaped, other underscores are not.
  const literal = unzip(writeXlsx(sheet([["_x0041_ and a_b and _x00zz_", "1", null]]))).get("xl/worksheets/sheet1.xml")!;
  assert.match(literal, /<t xml:space="preserve">_x005F_x0041_ and a_b and _x00zz_<\/t>/);
  // A cell longer than a spreadsheet program keeps is refused; the longest allowed one is written.
  assert.throws(() => writeXlsx(sheet([["x".repeat(XLSX_MAX_CELL_CHARS + 1), "1", null]])), /Cell A2 holds more than 32767 characters/);
  assert.throws(() => writeXlsx(sheet([["a", "1", `=${"x".repeat(XLSX_MAX_CELL_CHARS)}`]])), /Cell C2 holds more than/);
  assert.equal(cells(unzip(writeXlsx(sheet([["x".repeat(XLSX_MAX_CELL_CHARS), "1", null]]))).get("xl/worksheets/sheet1.xml")!)[3][2].length, XLSX_MAX_CELL_CHARS);

  assert.throws(() => writeXlsx({ name: "s", columns: [], rows: [] }), /between 1 and 200 columns/);
  assert.throws(() => writeXlsx(sheet([["only one cell"]])), /Row 1 has 1 cells/);
  const row = ["n", "1", null];
  assert.throws(() => writeXlsx(sheet(Array.from({ length: XLSX_MAX_ROWS + 1 }, () => row))), /at most 10000 rows/);
  // The limit itself is written whole: header and 10,000 rows, the last one at row 10,001.
  const full = unzip(writeXlsx(sheet(Array.from({ length: XLSX_MAX_ROWS }, () => row)))).get("xl/worksheets/sheet1.xml")!;
  assert.equal((full.match(/<row /g) ?? []).length, XLSX_MAX_ROWS + 1);
  assert.match(full, /<c r="B10001"><v>1<\/v><\/c>/);
});
