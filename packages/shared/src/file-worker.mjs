/**
 * Reads one untrusted file and says whether it is what it claims to be. `file-check.ts` starts it as a process of its
 * own, for one file, without network, child processes, settings or files other than its own code; a crash or an endless
 * file ends only this process.
 *
 * Arguments: the content type, the largest number of pixels, of pixels per side and of pages, and "strip" or "keep".
 * Input: the file. Output: the line "ready", one line of JSON ({"ok":true} or {"code":"…"}), then the rewritten image, if any.
 */
import { constants, inflateSync } from "node:zlib";

const [type, maxPixels, maxSide, maxPages, mode] = process.argv.slice(2);
// The libraries write their warnings to the output, which belongs to the answer.
for (const name of ["log", "info", "warn", "error", "debug"]) console[name] = () => {};

class Refused extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}
const unreadable = () => new Refused("DOCUMENT_UNREADABLE");

async function imageReader() {
  const { default: sharp } = await import("sharp");
  sharp.cache(false);
  sharp.concurrency(1);
  // Only the three accepted formats have a reader here: no SVG, TIFF, GIF or HEIF.
  sharp.block({ operation: ["VipsForeignLoad"] });
  sharp.unblock({ operation: ["VipsForeignLoadJpeg", "VipsForeignLoadPng", "VipsForeignLoadWebp"] });
  return async (bytes) => {
    const { format, width, height, pages } = await sharp(bytes, { limitInputPixels: false }).metadata();
    if (`image/${format}` !== type || !width || !height || (pages ?? 1) !== 1) throw unreadable();
    if (width > Number(maxSide) || height > Number(maxSide) || width * height > Number(maxPixels)) throw new Refused("DOCUMENT_IMAGE_TOO_LARGE");
    const image = () => sharp(bytes, { failOn: "error", limitInputPixels: Number(maxPixels), sequentialRead: true });
    // Decodes every pixel, so a cut or damaged file is noticed here and not by a reviewer.
    if (mode !== "strip") return void (await image().stats());
    // Without a request for metadata the new file has none; the orientation it held is applied to the pixels first.
    return image().rotate().toFormat(format, format === "png" ? {} : { quality: 90 }).toBuffer();
  };
}

/** Names of a PDF that make it more than a page to read. */
const ACTIVE = new Set(["JavaScript", "Launch", "EmbeddedFile", "EmbeddedFiles", "FileAttachment"]);
const INFLATED_LIMIT = 64 * 1024 * 1024;

/** Every name in a text, with its place. A name may spell any character as #xx. */
function names(text) {
  return [...text.matchAll(/\/([^\x00\t\n\f\r ()<>[\]{}/%]+)/g)].map((m) => ({ at: m.index, name: spelled(m[1]) }));
}
const spelled = (name) => name.replace(/#([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));

function inspect(found) {
  for (const { name } of found) {
    if (name === "Encrypt") throw new Refused("DOCUMENT_PROTECTED");
    if (ACTIVE.has(name)) throw new Refused("DOCUMENT_ACTIVE_CONTENT");
  }
}

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)$/;
const DEPTH = 100;
/** Two numbers before the word "obj": an object and not a chance of three letters in compressed data. */
const HEADER = /\d[\x00\t\n\f\r ]+\d+[\x00\t\n\f\r ]*obj$/;
/** What an object can be besides a dictionary. */
const OTHER = /[[(</]|(?:[+-]?(?:\d+\.?\d*|\.\d+)|true|false|null)(?![^\x00\t\n\f\r ()<>[\]{}/%])/y;

/**
 * The dictionary that starts at `at`, right after the word "obj", and the place of the stream data behind it. `null`
 * when the object is no dictionary. Readers pass over what does not belong there, each in its own way, and then see
 * other entries than this one. So everything that is not exactly the syntax of the format refuses the file.
 */
function dictionaryAt(text, at) {
  const space = /(?:[\x00\t\n\f\r ]+|%[^\r\n]*)*/y;
  space.lastIndex = at;
  space.test(text);
  const start = space.lastIndex;
  if (!text.startsWith("<<", start)) {
    OTHER.lastIndex = start;
    // BI opens a picture inside a page drawing. Some readers take it as a stream here as well, with entries of its own.
    if (text.startsWith("BI", start) || (HEADER.test(text.slice(Math.max(0, at - 40), at)) && !OTHER.test(text))) throw unreadable();
    return null;
  }
  // Space, comment, name, hex string, bracket, word. A string in parentheses is read below, since they may be nested.
  const token = /[\x00\t\n\f\r ]+|%[^\r\n]*|\/[^\x00\t\n\f\r ()<>[\]{}/%]*|<<|>>|<[\x00\t\n\f\r 0-9a-fA-F]*>|[[\](]|[^\x00\t\n\f\r ()<>[\]{}/%]+/y;
  token.lastIndex = start;
  const parts = [];
  const next = () => {
    for (;;) {
      const start = token.lastIndex;
      const found = token.exec(text)?.[0];
      if (found === undefined) return { at: start, text: "" };
      if (/^[\x00\t\n\f\r %]/.test(found)) continue;
      if (found === "(") {
        let depth = 1;
        let end = token.lastIndex;
        for (; depth > 0; end += 1) {
          if (end >= text.length) throw unreadable();
          if (text[end] === "\\") end += 1;
          else if (text[end] === "(") depth += 1;
          else if (text[end] === ")") depth -= 1;
        }
        token.lastIndex = end;
      }
      return { at: start, text: found[0] === "/" ? `/${spelled(found.slice(1))}` : found };
    }
  };
  const value = (part, depth) => {
    parts.push(part);
    const { text: word } = part;
    if (depth > DEPTH) throw unreadable();
    if (word === "<<") {
      for (let key = next(); ; key = next()) {
        parts.push(key);
        if (key.text === ">>") return;
        if (key.text[0] !== "/") throw unreadable();
        value(next(), depth + 1);
      }
    }
    if (word === "[") {
      for (let item = next(); ; item = next()) {
        if (item.text === "]") return void parts.push(item);
        value(item, depth + 1);
      }
    }
    if (/^\d+$/.test(word)) {
      // A reference has three parts: 5 0 R.
      const after = token.lastIndex;
      if (!/^\d+$/.test(next().text) || next().text !== "R") token.lastIndex = after;
      else parts.push({ at: part.at, text: "R" });
      return;
    }
    if (!/^[/(<]/.test(word) && !NUMBER.test(word) && !["true", "false", "null"].includes(word)) throw unreadable();
  };
  value(next(), 0);
  const { text: end } = next();
  if (end === "endobj") return { parts, stream: false, body: null };
  if (end !== "stream") throw unreadable();
  const line = / *\r?\n/y;
  line.lastIndex = token.lastIndex;
  return { parts, stream: true, body: line.test(text) ? line.lastIndex : null };
}

/** Whether the data is compressed: `true` for one FlateDecode, `false` for none. Everything else is not read here. */
function deflated(parts) {
  const at = parts.flatMap((p, i) => (p.text === "/Filter" ? [i] : []));
  if (parts.some((p) => p.text === "/F")) throw unreadable();
  if (!at.length) return false;
  const value = parts.slice(at[0] + 1, at[0] + 4).map((p) => p.text);
  if (at.length > 1 || !(value[0] === "/FlateDecode" || value.join("") === "[/FlateDecode]")) throw unreadable();
  return true;
}

/**
 * No name of active content may stand anywhere in the file, nor in the objects packed into object streams. Where a
 * comment, a string or a stream begins and ends is not asked for that: a reader follows the places in the file's own
 * table, so an object can also lie in there. The other compressed streams are pictures, fonts and page drawings.
 */
function inspectSyntax(bytes) {
  const text = bytes.toString("latin1");
  const all = names(text);
  inspect(all);
  const seen = new Set();
  const packed = new Set();
  let inflated = 0;
  for (const { index } of text.matchAll(/obj/g)) {
    const stream = dictionaryAt(text, index + 3);
    if (!stream?.stream) continue;
    const has = (...wanted) => wanted.every((name) => stream.parts.some((p) => p.text === `/${name}`));
    // An object stream is one by its use; its type may be missing.
    const objects = has("ObjStm") || has("N", "First");
    // The library reads these two as well, and has no limit of its own.
    if (!objects && !has("XRef") && !has("W", "Size") && !has("Metadata", "XML")) continue;
    const compressed = deflated(stream.parts);
    if (stream.body === null) throw unreadable();
    if (objects && (has("DecodeParms") || has("DP"))) throw unreadable();
    for (const p of stream.parts) if (p.text === "/ObjStm") packed.add(p.at);
    // The same data can be reached from several places, each time with another dictionary.
    if (!compressed || seen.has(stream.body)) continue;
    seen.add(stream.body);
    let data;
    try {
      // To the end of the file: the data says itself where it ends.
      data = inflateSync(bytes.subarray(stream.body), { finishFlush: constants.Z_SYNC_FLUSH, maxOutputLength: INFLATED_LIMIT - inflated + 1 });
    } catch {
      throw unreadable();
    }
    if ((inflated += data.length) > INFLATED_LIMIT) throw unreadable();
    inspect(names(data.toString("latin1")));
  }
  // Nothing may be left over: an object stream that was not found as an object is not guessed at.
  if (all.some(({ at, name }) => name === "ObjStm" && !packed.has(at))) throw unreadable();
}

async function pdfReader() {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  return async (bytes) => {
    inspectSyntax(bytes);
    let pdf;
    try {
      pdf = await getDocument({
        data: new Uint8Array(bytes), stopAtErrors: true, enableXfa: false, disableFontFace: true, useSystemFonts: false, useWasm: false, verbosity: 0,
      }).promise;
    } catch (err) {
      throw err?.name === "PasswordException" ? new Refused("DOCUMENT_PROTECTED") : unreadable();
    }
    if ((await pdf.getMetadata()).info.EncryptFilterName) throw new Refused("DOCUMENT_PROTECTED");
    if (pdf.numPages < 1) throw unreadable();
    if (pdf.numPages > Number(maxPages)) throw new Refused("DOCUMENT_TOO_MANY_PAGES");
    if ((await pdf.getJSActions()) || (await pdf.getAttachments())) throw new Refused("DOCUMENT_ACTIVE_CONTENT");
    for (let page = 1; page <= pdf.numPages; page += 1) await pdf.getPage(page);
  };
}

const write = (chunk) => new Promise((resolve, reject) => process.stdout.write(chunk, (err) => (err ? reject(err) : resolve())));

const read = type === "application/pdf" ? await pdfReader() : await imageReader();
await write("ready\n");
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
let answer = { ok: true };
let rewritten;
try {
  rewritten = await read(Buffer.concat(chunks));
} catch (err) {
  answer = { code: err instanceof Refused ? err.code : "DOCUMENT_UNREADABLE" };
}
await write(`${JSON.stringify(answer)}\n`);
if (rewritten) await write(rewritten);
process.exit(0);
