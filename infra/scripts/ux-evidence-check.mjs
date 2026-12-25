// Confidentiality check of the UX audit's evidence (Decision D-212): synthetic data only.
//
//   node infra/scripts/ux-evidence-check.mjs [ux-audit-evidence]
//
// The text in a picture cannot be read back, so ux-audit.mjs passes the text of every page through
// `confidential` before it takes a picture and lists the picture in results.json. This check then
// refuses any file that is not listed there, and scans results.json itself. It looks for the shapes
// of real data; it does not prove that a text is harmless. A finding names the kind, never the value.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Values that the synthetic pages show on purpose. */
const SAMPLE_MOBILE = "9121234567"; // the example in the help text of the registration form
const SYNTHETIC_ID = /^00000000-0000-4000-8000-/i;

const checksum = (digits, valid) => !/^(\d)\1+$/.test(digits) && valid([...digits].map(Number));
const nationalId = (d) => { const r = d.slice(0, 9).reduce((sum, n, i) => sum + n * (10 - i), 0) % 11; return d[9] === (r < 2 ? r : 11 - r); };
const card = (d) => d.reduce((sum, n, i) => sum + (i % 2 ? n : n > 4 ? n * 2 - 9 : n * 2), 0) % 10 === 0;

/** The kinds of real-looking data in a text; empty when there are none. */
export function confidential(source) {
  const found = new Set();
  let text = String(source).replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x6f0)).replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660));
  text = text.replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi, (id) => { if (!SYNTHETIC_ID.test(id)) found.add("record identifier"); return " "; });
  text = text.replace(/\b[0-9a-f]{40}\b/g, " "); // the audited commit
  for (const [, domain] of text.matchAll(/[\w.+-]+@([\w-]+(?:\.[\w-]+)+)/g)) if (!/(^|\.)example\.test$/i.test(domain)) found.add("email address");
  for (const [, number] of text.matchAll(/(?<![0-9A-Za-z])(?:\+98|0098|0)[ -]?(9\d{2}[ -]?\d{3}[ -]?\d{4})(?!\d)/g)) if (number.replace(/\D/g, "") !== SAMPLE_MOBILE) found.add("mobile number");
  for (const [number] of text.matchAll(/(?<![0-9A-Za-z.])\d{10}(?![0-9A-Za-z])/g)) if (checksum(number, nationalId)) found.add("national identifier");
  for (const [number] of text.matchAll(/(?<![0-9A-Za-z.])\d{4}([ -]?)\d{4}\1\d{4}\1\d{4}(?![0-9A-Za-z])/g)) if (checksum(number.replace(/\D/g, ""), card)) found.add("card number");
  if (/\bIR\d{2}[ ]?(?:\d[ ]?){22}/.test(text)) found.add("bank account");
  for (const [address] of text.matchAll(/(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/g)) if (!/^(127\.|0\.0\.0\.0$)/.test(address)) found.add("network address");
  if (/\beyJ[\w-]{8,}\.[\w-]{8,}|-----BEGIN |\bBearer\s+[\w.~+/-]{16,}|\bgh[pousr]_\w{20,}|\bhvs\.\w{20,}/.test(text)) found.add("credential");
  return [...found];
}

/** The check must recognise what it is there for, so it proves that on every run. */
function selfTest() {
  const real = {
    "record identifier": "7f3c1a52-9b1d-4c7e-8a55-2d9e6f0b1c34", "email address": "person@example.com", "mobile number": "۰۹۳۵ ۵۵۵ ۰۱۰۱",
    "national identifier": "۰۰۱۲۳۴۵۶۷۹", "card number": "4111 1111 1111 1111", "bank account": `IR${"12".repeat(12)}`,
    "network address": "198.51.100.7", credential: `eyJ${"a".repeat(12)}.${"b".repeat(12)}`,
  };
  for (const [kind, text] of Object.entries(real)) if (confidential(text).join() !== kind) throw new Error(`self-test: ${kind} gave "${confidential(text)}"`);
  const synthetic = `account-one@example.test 0912 123 4567 1234567890 0000000000 00000000-0000-4000-8000-000000000503 INV-1405-1000000 ۱۲۳۴۵۶۷۸۹۰ 127.0.0.1:3000 ${"a1".repeat(20)}`;
  if (confidential(synthetic).length) throw new Error(`self-test: synthetic data gave "${confidential(synthetic)}"`);
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function checkEvidence(dir) {
  const problems = [];
  const report = readFileSync(`${dir}/results.json`, "utf8");
  for (const kind of confidential(report)) problems.push(`results.json: ${kind}`);
  const listed = new Set(JSON.parse(report).results.flatMap((r) => r.pictures));
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "results.json") continue;
    if (!entry.isFile() || !listed.has(entry.name)) problems.push(`${entry.name}: not a picture whose page text was checked`);
    else if (!readFileSync(`${dir}/${entry.name}`).subarray(0, 8).equals(PNG)) problems.push(`${entry.name}: not a PNG file`);
  }
  return { problems, pictures: listed.size };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  selfTest();
  const { problems, pictures } = checkEvidence(process.argv[2] || "ux-audit-evidence");
  for (const problem of problems) console.log(`FAIL ${problem}`);
  console.log(problems.length ? "ux-evidence-check: nothing is uploaded" : `ux-evidence-check: ok, ${pictures} pictures`);
  process.exit(problems.length ? 1 : 0);
}
