import { deflateRawSync } from "zlib";

/**
 * A minimal writer of one-sheet `.xlsx` files, without a third-party library (TD-038).
 *
 * It writes what an export of records needs and nothing else: one sheet, a header row, text
 * cells and exact number cells. No formulas, styles, dates or shared strings. A file is built
 * whole in memory, so the caller bounds the rows (`XLSX_MAX_ROWS`).
 *
 * Formula injection: every text cell is an inline string, which a spreadsheet program never
 * evaluates. In addition, a text that begins with `=`, `+`, `-`, `@`, a tab or a carriage return
 * is prefixed with an apostrophe, so it stays text when the user saves the sheet as CSV and
 * opens that again. A plain decimal number such as `-5.00` is not prefixed.
 */

export const XLSX_MAX_ROWS = 10_000;
export const XLSX_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export type XlsxColumn = {
  header: string;
  /**
   * `number`: written as a number when the value is a plain decimal of at most 15 significant
   * digits, the most a spreadsheet program keeps exactly; anything longer is written as text so
   * no digit of an amount is ever rounded. `text`: always text.
   */
  type: "text" | "number";
  /** Column width in characters; a default is used when absent. */
  width?: number;
};
export type XlsxSheet = { name: string; columns: XlsxColumn[]; rows: (string | null)[][]; rightToLeft?: boolean };

const PLAIN_DECIMAL = /^-?\d+(\.\d+)?$/;
const FORMULA_START = /^[=+\-@\t\r]/;
// Characters XML 1.0 does not allow, lone surrogates included; they are dropped, never escaped.
const XML_ILLEGAL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** The most characters a spreadsheet program keeps in one cell; a longer text makes it offer a repair. */
export const XLSX_MAX_CELL_CHARS = 32_767;

const clean = (text: string) => text.replace(XML_ILLEGAL, "");
const xml = (text: string) =>
  clean(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * The text as it is stored in a text cell: neutralized when a spreadsheet program could read it
 * as a formula. Forbidden characters are dropped first, so one of them in front of `=` cannot
 * hide the start of the text from this check.
 */
export function safeCellText(value: string): string {
  const text = clean(value);
  return FORMULA_START.test(text) && !PLAIN_DECIMAL.test(text) ? `'${text}` : text;
}

// A literal `_x0041_` is read back as "A" by a spreadsheet program; escaping its underscore keeps it as typed.
const keepEscapes = (text: string) => text.replace(/_(?=x[0-9A-Fa-f]{4}_)/g, "_x005F_");

const exactNumber = (value: string) => PLAIN_DECIMAL.test(value) && value.replace(/^-|\.|^-?0+(?=\d)/g, "").replace(/^0+/, "").length <= 15;

function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

function cell(ref: string, value: string | null, type: XlsxColumn["type"]): string {
  if (value === null || value === "") return "";
  if (type === "number" && exactNumber(value)) return `<c r="${ref}"><v>${value}</v></c>`;
  const text = safeCellText(value);
  if (text.length > XLSX_MAX_CELL_CHARS) throw new Error(`Cell ${ref} holds more than ${XLSX_MAX_CELL_CHARS} characters`);
  return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(keepEscapes(text))}</t></is></c>`;
}

/** A sheet name a spreadsheet program accepts: at most 31 characters, none of `[]:*?/\`, not blank. */
function sheetName(name: string): string {
  // An apostrophe may not open or close the name, also after the cut to 31 characters.
  const cleaned = name.replace(XML_ILLEGAL, "").replace(/[[\]:*?/\\]/g, " ").trim().slice(0, 31).replace(/^['\s]+|['\s]+$/g, "");
  return cleaned === "" ? "Sheet1" : cleaned;
}

function sheetXml(sheet: XlsxSheet): string {
  const width = sheet.columns.length;
  const rowXml = (values: (string | null)[], rowNo: number, types: XlsxColumn["type"][]) =>
    `<row r="${rowNo}">${values.map((v, i) => cell(`${columnName(i)}${rowNo}`, v, types[i])).join("")}</row>`;
  const rows = [rowXml(sheet.columns.map((c) => c.header), 1, sheet.columns.map(() => "text" as const))];
  sheet.rows.forEach((values, index) => {
    if (values.length !== width) throw new Error(`Row ${index + 1} has ${values.length} cells, the sheet has ${width} columns`);
    rows.push(rowXml(values, index + 2, sheet.columns.map((c) => c.type)));
  });
  const cols = sheet.columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.min(Math.max(c.width ?? 18, 4), 100)}" customWidth="1"/>`).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"${sheet.rightToLeft ? ' rightToLeft="1"' : ""}><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>${rows.join("")}</sheetData></worksheet>`;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** A zip archive of deflated entries. Names are ASCII; the timestamp is fixed, so equal input gives equal bytes. */
function zip(entries: { name: string; data: Buffer }[]): Buffer {
  const DOS_TIME = 0;
  const DOS_DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "ascii");
    const packed = deflateRawSync(entry.data);
    const crc = crc32(entry.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(0, 8);
    header.writeUInt16LE(8, 10);
    header.writeUInt16LE(DOS_TIME, 12);
    header.writeUInt16LE(DOS_DATE, 14);
    header.writeUInt32LE(crc, 16);
    header.writeUInt32LE(packed.length, 20);
    header.writeUInt32LE(entry.data.length, 24);
    header.writeUInt16LE(name.length, 28);
    header.writeUInt32LE(offset, 42);
    parts.push(local, name, packed);
    central.push(header, name);
    offset += local.length + name.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

/**
 * Builds the file. Throws when the sheet has no column, more rows than `XLSX_MAX_ROWS`, or a
 * row whose length differs from the columns, or a cell longer than `XLSX_MAX_CELL_CHARS`: a
 * partial, misaligned or repair-prone file is never produced.
 */
export function writeXlsx(sheet: XlsxSheet): Buffer {
  if (sheet.columns.length === 0 || sheet.columns.length > 200) throw new Error("A sheet needs between 1 and 200 columns");
  if (sheet.rows.length > XLSX_MAX_ROWS) throw new Error(`A sheet holds at most ${XLSX_MAX_ROWS} rows`);
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const files: [string, string][] = [
    ["[Content_Types].xml", `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
    ["_rels/.rels", `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `${head}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xml(sheetName(sheet.name))}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", `${head}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs></styleSheet>`],
    ["xl/worksheets/sheet1.xml", sheetXml(sheet)],
  ];
  return zip(files.map(([name, text]) => ({ name, data: Buffer.from(text, "utf8") })));
}
