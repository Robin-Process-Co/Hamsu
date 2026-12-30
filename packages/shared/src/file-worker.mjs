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

/** The names in a piece of PDF syntax. A name may spell any character as #xx. */
function names(text) {
  const found = new Set();
  for (const [, name] of text.matchAll(/\/([^\x00\t\n\f\r ()<>[\]{}/%]+)/g)) {
    found.add(name.replace(/#([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))));
  }
  return found;
}

/**
 * Looks at every object outside of stream contents, and at the objects packed into object streams. The contents of the
 * other streams are left out: they are pictures, fonts and page drawings, where a name can appear by chance.
 */
function inspectSyntax(bytes) {
  const text = bytes.toString("latin1");
  const inspect = (found) => {
    if (found.has("Encrypt")) throw new Refused("DOCUMENT_PROTECTED");
    for (const name of found) if (ACTIVE.has(name)) throw new Refused("DOCUMENT_ACTIVE_CONTENT");
  };
  const start = />>[\x00\t\n\f\r ]*stream\r?\n/g;
  let from = 0;
  let inflated = 0;
  for (;;) {
    start.lastIndex = from;
    const match = start.exec(text);
    const plain = text.slice(from, match ? match.index : undefined);
    inspect(names(plain));
    if (!match) return;
    const body = match.index + match[0].length;
    const end = text.indexOf("endstream", body);
    if (end < 0) throw unreadable();
    from = end;
    const dictionary = names(plain.slice(plain.lastIndexOf(" obj") + 1));
    if (!dictionary.has("ObjStm")) continue;
    let objects = bytes.subarray(body, end);
    if (dictionary.has("Filter")) {
      if (!dictionary.has("FlateDecode") || dictionary.has("Predictor") || [...dictionary].filter((n) => /Decode$/.test(n)).length > 1) throw unreadable();
      try {
        objects = inflateSync(objects, { finishFlush: constants.Z_SYNC_FLUSH, maxOutputLength: INFLATED_LIMIT - inflated + 1 });
      } catch {
        throw unreadable();
      }
    }
    if ((inflated += objects.length) > INFLATED_LIMIT) throw unreadable();
    inspect(names(objects.toString("latin1")));
  }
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
