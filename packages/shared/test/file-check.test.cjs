/** The shared check of a file from outside, with the real libraries in the real worker process. Runs against dist. */
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { deflateSync } = require("node:zlib");
const sharp = require("sharp");
const { checkFile, FILE_LIMITS, FileCheckUnavailable, FileRefused, FILE_REFUSALS } = require("../dist/index.js");

const code = (purpose, file, maxBytes) =>
  checkFile(purpose, file, maxBytes).then(() => "ok", (err) => {
    if (err instanceof FileRefused) return err.code;
    throw err;
  });
const file = (bytes, declaredType, filename) => ({ bytes, declaredType, filename });
const asPdf = (bytes) => file(bytes, "application/pdf", "a.pdf");
const canvas = (width = 8, height = 6) => sharp({ create: { width, height, channels: 3, background: { r: 200, g: 30, b: 30 } } });

/** A PDF of empty pages with a correct cross-reference table. `extra` are further objects, from number 100 on. */
function pdf({ pages = 1, catalog = "", trailer = "", extra = [], packed = null } = {}) {
  const kids = Array.from({ length: pages }, (_, i) => 3 + i);
  const objects = [
    [1, `<< /Type /Catalog /Pages 2 0 R ${catalog} >>`],
    [2, `<< /Type /Pages /Count ${pages} /Kids [${kids.map((n) => `${n} 0 R`).join(" ")}] >>`],
    ...kids.map((n) => [n, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>"]),
    ...extra.map((body, i) => [100_000 + i, body]),
  ];
  const parts = [Buffer.from("%PDF-1.7\n")];
  const offsets = [];
  const size = () => parts.reduce((sum, part) => sum + part.length, 0);
  for (const [n, body] of objects) {
    offsets.push([n, size()]);
    parts.push(Buffer.from(`${n} 0 obj\n${body}\nendobj\n`, "latin1"));
  }
  if (packed) {
    const body = deflateSync(Buffer.from(`200000 0 ${packed}`));
    parts.push(Buffer.from(`199999 0 obj\n<< /Type /ObjStm /N 1 /First 9 /Filter /FlateDecode /Length ${body.length} >>\nstream\n`), body, Buffer.from("\nendstream\nendobj\n"));
  }
  const start = size();
  parts.push(Buffer.from(`xref\n0 1\n0000000000 65535 f \n${offsets.map(([n, at]) => `${n} 1\n${String(at).padStart(10, "0")} 00000 n \n`).join("")}` +
    `trailer\n<< /Size 200001 /Root 1 0 R ${trailer} >>\nstartxref\n${start}\n%%EOF\n`));
  return Buffer.concat(parts);
}

test("evidence passes unchanged, whatever its type", async () => {
  for (const [bytes, type, name] of [
    [await canvas().jpeg().toBuffer(), "image/jpeg", "a.JPG"], [await canvas().png().toBuffer(), "image/png; charset=binary", "a.png"], [pdf({ pages: 2 }), "application/pdf", "سند.pdf"],
  ]) {
    const checked = await checkFile("identity_document", file(bytes, type, name));
    assert.deepEqual([checked.contentType, checked.bytes.equals(bytes)], [type.split(";")[0], true]);
  }
});

test("name, declared type and content must agree with each other and with the purpose", async () => {
  const png = await canvas().png().toBuffer();
  const webp = await canvas().webp().toBuffer();
  for (const wrong of [
    file(png, "image/jpeg", "a.png"), file(png, "image/png", "a.jpg"), file(png, "image/png", "a.png.exe"), file(png, "image/png", "png"), file(png, "image/png", undefined),
    file(webp, "image/webp", "a.webp"),
    file(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"), "image/svg+xml", "a.svg"), file(Buffer.from("<html><script>"), "text/html", "a.html"),
    file(Buffer.from("MZ program"), "application/pdf", "a.pdf"), file(Buffer.from("PK\u0003\u0004 archive"), "application/zip", "a.zip"),
  ]) assert.equal(await code("identity_document", wrong), "DOCUMENT_TYPE_NOT_ALLOWED", `${wrong.declaredType} ${wrong.filename}`);
  assert.equal(await code("profile_image", asPdf(pdf()), 1_000_000), "DOCUMENT_TYPE_NOT_ALLOWED");
});

test("sizes: the documented one, another one from the caller, and none by accident", async () => {
  const png = file(await canvas().png().toBuffer(), "image/png", "a.png");
  assert.equal(await code("identity_document", { ...png, bytes: Buffer.concat([png.bytes, Buffer.alloc(10_485_761 - png.bytes.length)]) }), "DOCUMENT_TOO_LARGE");
  assert.equal(await code("identity_document", png, png.bytes.length - 1), "DOCUMENT_TOO_LARGE");
  assert.equal(await code("identity_document", { ...png, bytes: Buffer.alloc(0) }), "DOCUMENT_UNREADABLE");
  await assert.rejects(checkFile("profile_image", png), /No size limit is decided/);
});

test("a picture is read to its last pixel and within its limits", async () => {
  const noise = await sharp(Buffer.from(Array.from({ length: 64 * 64 * 3 }, (_, i) => (i * 7919) % 251)), { raw: { width: 64, height: 64, channels: 3 } }).png().toBuffer();
  assert.equal(await code("identity_document", file(noise.subarray(0, noise.length >> 1), "image/png", "a.png")), "DOCUMENT_UNREADABLE");
  assert.equal(await code("identity_document", file(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]), "image/jpeg", "a.jpg")), "DOCUMENT_UNREADABLE");
  for (const [width, height] of [[FILE_LIMITS.side + 1, 1], [8_000, 5_001]]) {
    assert.equal(await code("identity_document", file(await canvas(width, height).png().toBuffer(), "image/png", "a.png")), "DOCUMENT_IMAGE_TOO_LARGE", `${width}x${height}`);
  }
  assert.equal(await code("identity_document", file(await canvas(FILE_LIMITS.side, 2).png().toBuffer(), "image/png", "a.png")), "ok");
});

test("an ordinary picture loses its metadata and keeps its look", async () => {
  const photo = await canvas(8, 6).withExif({ IFD0: { Copyright: "synthetic owner" } }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  assert.ok((await sharp(photo).metadata()).exif, "the photo has metadata before");
  const { bytes, contentType } = await checkFile("profile_image", file(photo, "image/jpeg", "me.jpg"), 1_000_000);
  const after = await sharp(bytes).metadata();
  assert.deepEqual([contentType, after.format, after.exif, after.orientation, after.width, after.height], ["image/jpeg", "jpeg", undefined, undefined, 6, 8]);
  const webp = await checkFile("product_image", file(await canvas().webp().toBuffer(), "image/webp", "a.webp"), 1_000_000);
  assert.equal((await sharp(webp.bytes).metadata()).format, "webp");
});

test("a PDF that is more than pages to read is refused", async () => {
  const many = await code("identity_document", asPdf(pdf({ pages: FILE_LIMITS.pages })));
  assert.equal(many, "ok");
  const js = "<< /S /JavaScript /JS (app.alert\\(1\\)) >>";
  for (const [expected, bytes] of [
    ["DOCUMENT_TOO_MANY_PAGES", pdf({ pages: FILE_LIMITS.pages + 1 })],
    ["DOCUMENT_ACTIVE_CONTENT", pdf({ catalog: `/OpenAction ${js}` })],
    ["DOCUMENT_ACTIVE_CONTENT", pdf({ catalog: `/OpenAction ${js.replace("/JavaScript", "/J#61vaScript")}` })],
    ["DOCUMENT_ACTIVE_CONTENT", pdf({ extra: ["<< /S /Launch /F (calc.exe) >>"] })],
    ["DOCUMENT_ACTIVE_CONTENT", pdf({ extra: ["<< /Type /EmbeddedFile /Length 1 >>\nstream\nx\nendstream"] })],
    ["DOCUMENT_ACTIVE_CONTENT", pdf({ packed: js })],
    ["DOCUMENT_PROTECTED", pdf({ trailer: "/Encrypt 100000 0 R /ID [<00> <00>]", extra: ["<< /Filter /Standard /V 2 /R 3 /Length 128 /P -4 /O <00> /U <00> >>"] })],
    ["DOCUMENT_UNREADABLE", Buffer.from("%PDF-1.7 no document")],
  ]) assert.equal(await code("identity_document", asPdf(bytes)), expected);
  // A compressed page drawing is not syntax: a word in it says nothing about the file.
  const drawing = deflateSync(Buffer.from("/JavaScript")).toString("latin1");
  assert.equal(await code("identity_document", asPdf(pdf({ extra: [`<< /Filter /FlateDecode /Length ${drawing.length} >>\nstream\n${drawing}\nendstream`] }))), "ok");
});

test("an object cannot hide in a PDF behind a comment, a string or a stream", async () => {
  const check = (options) => code("identity_document", asPdf(pdf(options)));
  const launch = "<< /S /Launch /F (calc.exe) >>";
  const data = deflateSync(Buffer.from(`200000 0 ${launch}`)).toString("latin1");
  const plain = deflateSync(Buffer.from("200000 0 << /Title (nothing) >>")).toString("latin1");
  const stream = (dictionary, body = data) => `<< ${dictionary} /Length ${body.length} >>\nstream\n${body}\nendstream`;
  const flate = "/N 1 /First 9 /Filter /FlateDecode";
  assert.equal(await check({ extra: [stream(`/Type /ObjStm ${flate}`, plain)] }), "ok");
  assert.equal(await check({ extra: [stream(`/Type /ObjStm ${flate.replace("/FlateDecode", "[ /FlateDecode ]")}`, plain)] }), "ok");
  // What comes before the object makes a careless reader take it for the inside of a stream.
  for (const before of ["<< /A 1 >>\n% >>stream\n", "(>>stream\n)", "<< /A (>> stream\r\n) >>", "<< /Length 9 >>\nstream\n"]) {
    const after = "<< /A 1 >>\n%endstream";
    for (const hidden of [launch, "<< /Subtype /FileAttachment >>", "<< /S /JavaScript /JS (app.alert\\(1\\)) >>", stream(`/Type /ObjStm ${flate}`)]) {
      assert.equal(await check({ extra: [before, hidden, after] }), "DOCUMENT_ACTIVE_CONTENT", JSON.stringify([before, hidden.slice(0, 40)]));
    }
  }
  // The dictionary of an object stream: words in its strings and comments, another order, no type, a spelled name.
  for (const dictionary of [`/Type /ObjStm /N 1 /First 9 /X (1 0 obj) /Filter /FlateDecode`, `/Type /ObjStm /X (<< \\) >>stream\n) ${flate}`,
    `/Type /ObjStm % 1 0 obj <<\n ${flate}`, flate, `/Type /Obj#53tm ${flate}`]) {
    assert.equal(await check({ extra: [stream(dictionary)] }), "DOCUMENT_ACTIVE_CONTENT", dictionary);
  }
  // Packed in a way that is not read here, or an object stream that is none: refused and not guessed.
  for (const dictionary of ["/Type /ObjStm /N 1 /First 9 /Filter [/ASCIIHexDecode /FlateDecode]", "/Type /ObjStm /N 1 /First 9 /Filter 5 0 R /X /FlateDecode",
    `/Type /ObjStm ${flate} /F /LZWDecode`, `/Type /ObjStm ${flate} /DecodeParms << /Predictor 12 >>`, `/Type /ObjStm ${flate} ] `]) {
    assert.equal(await check({ extra: [stream(dictionary, plain)] }), "DOCUMENT_UNREADABLE", dictionary);
  }
  // Readers pass over what does not belong in a dictionary. Here it refuses the file, with or without a type.
  for (const junk of ["]", ">", ")", "}", "<zz>", "1", "/A >>", "/A 1 >>", "/A ]", "/A [ >>", "/A word", "/A 1.2.3", "/A 1 0 R 5", "/A (open", "/A <41"]) {
    for (const type of ["", "/Type /ObjStm"]) {
      assert.equal(await check({ extra: [stream(`${junk} ${type} ${flate}`)] }), "DOCUMENT_UNREADABLE", `${junk} ${type}`);
    }
  }
  // An object that is no value of the format. The first is a picture of a page drawing, which some readers take for a stream.
  const inline = `BI /N 1 /First 9 /F /Fl ID ${data} EI`;
  for (const body of [inline, `% a comment\n${inline}`, `7\nendobj\n5 0 % a comment\nobj ${inline}`, "word", "truex", "R", ">>", "{ }", ""]) {
    assert.equal(await check({ extra: [body] }), "DOCUMENT_UNREADABLE", JSON.stringify(body.slice(0, 30)));
  }
  assert.equal(await check({ extra: ["<< /A 1 >> /B"] }), "DOCUMENT_UNREADABLE", "more after the dictionary");
  assert.equal(await check({ extra: [stream(flate).replace("stream\n", "stream\r")] }), "DOCUMENT_UNREADABLE", "where the data begins is not certain");
  // Everything that the format allows in a dictionary.
  const full = "<< /A [1 5 0 R 2 3 -1.5 .5 +3 4. true false null <4A 4b> (a\\(b(c)\\\\) [] <<>>] /B 5 0 R /C#20D /E /K % a comment >>\n 7 /G <</H/I/J(k)/L[/M/N]>>>>";
  assert.equal(await check({ extra: [full, `${full}\nstream\n\nendstream`, "[1 2]", "7", "-.5", "(>>)", "<4A>", "/A", "true", "null", "5 0 R"] }), "ok");
  // The word that ends a stream, inside its data, does not end it: the data is stored here and not compressed.
  const stored = deflateSync(Buffer.from(`200000 0 (endstream) ${launch}`), { level: 0 }).toString("latin1").replaceAll("Launch", "L\0unch");
  assert.equal(await check({ extra: [stream(`/Type /ObjStm ${flate}`, stored)] }), "DOCUMENT_UNREADABLE", "damaged after that word");
  // More than the limit, in the table of the file and in packed objects.
  const large = deflateSync(Buffer.alloc(65 * 1024 * 1024)).toString("latin1");
  for (const dictionary of ["/Type /XRef /W [1 2 1] /Size 1 /Filter /FlateDecode", `/Type /ObjStm ${flate}`]) {
    assert.equal(await check({ extra: [stream(dictionary, large)] }), "DOCUMENT_UNREADABLE", dictionary);
  }
});

const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const box = (name, ...body) => { const b = Buffer.concat(body); return Buffer.concat([u32(8 + b.length), Buffer.from(name, "latin1"), b]); };
/** An MP4 whose boxes are complete and whose picture data is nothing. */
const movie = ({ brand = "isom", track = "vide", codec = "avc1", seconds = 4, extra = [] } = {}) => Buffer.concat([
  box("ftyp", Buffer.from(brand), u32(0)),
  box("moov",
    box("mvhd", u32(0), u32(0), u32(0), u32(1000), u32(seconds * 1000), Buffer.alloc(80)),
    box("trak", box("mdia",
      box("mdhd", u32(0), u32(0), u32(0), u32(90_000), u32(seconds * 90_000), u32(0)),
      box("hdlr", u32(0), u32(0), Buffer.from(track), Buffer.alloc(13)),
      box("minf", box("stbl", box("stsd", u32(0), u32(1), box(codec, Buffer.alloc(78)))))))),
  box("mdat", Buffer.alloc(9)), ...extra,
]);
/**
 * An MP4 as a browser records it: no length in the header, one second in each fragment. `own`: each sample names its
 * length. Otherwise the fragment does, or the header does for all of them.
 */
const recording = ({ seconds = 4, codec = "avc1", own = true, usual = false, start = 0, time = (s) => s, track = 1, count = 30 } = {}) => Buffer.concat([
  box("ftyp", Buffer.from("iso5"), u32(0)),
  box("moov",
    box("mvhd", u32(0), u32(0), u32(0), u32(1000), u32(0), Buffer.alloc(80)),
    box("trak",
      box("tkhd", u32(7), u32(0), u32(0), u32(1), Buffer.alloc(68)),
      box("mdia",
        box("mdhd", u32(0), u32(0), u32(0), u32(30_000), u32(0), u32(0)),
        box("hdlr", u32(0), u32(0), Buffer.from("vide"), Buffer.alloc(13)),
        box("minf", box("stbl", box("stsd", u32(0), u32(1), box(codec, Buffer.alloc(78))))))),
    box("mvex", box("trex", u32(0), u32(1), u32(1), u32(usual ? 1000 : 0), u32(0), u32(0)))),
  ...Array.from({ length: seconds }, (_, s) => [
    box("moof", box("mfhd", u32(0), u32(s + 1)), box("traf",
      own || usual ? box("tfhd", u32(0x020000), u32(track)) : box("tfhd", u32(0x020008), u32(track), u32(1000)),
      box("tfdt", u32(0x01000000), u32(0), u32(start + time(s) * 30_000)),
      own ? box("trun", u32(0x000301), u32(count), u32(0), ...Array.from({ length: 30 }, () => Buffer.concat([u32(1000), u32(9)])))
        : box("trun", u32(0x000001), u32(count), u32(0)))),
    box("mdat", Buffer.alloc(9)),
  ]).flat(),
]);
const el = (id, ...body) => { const b = Buffer.concat(body); assert.ok(b.length < 0x3fff); return Buffer.concat([Buffer.from(id, "hex"), Buffer.from([0x40 | (b.length >> 8), b.length & 0xff]), b]); };
const OPEN = Buffer.from("01ffffffffffffff", "hex");
/** A WebM as a browser records it: neither the whole nor its cluster has a written length. */
const webm = ({ docType = "webm", codec = "V_VP9", kind = 1, seconds = 4, more = [] } = {}) => Buffer.concat([
  el("1a45dfa3", el("4282", Buffer.from(docType))), Buffer.from("18538067", "hex"), OPEN,
  el("1549a966", el("2ad7b1", Buffer.from("0f4240", "hex"))),
  el("1654ae6b", el("ae", el("83", Buffer.from([kind])), el("86", Buffer.from(codec)))), ...more,
  Buffer.from("1f43b675", "hex"), OPEN, el("e7", u32(seconds * 1000 - 500)), el("a3", Buffer.from("8101f480", "hex"), Buffer.alloc(5)),
]);

test("a video is read by its container, its codec and its length", async () => {
  const video = (bytes, type, name) => code("verification_video", file(bytes, type, name));
  const mp4 = (options) => video(movie(options), "video/mp4", "a.mp4");
  const web = (options) => video(webm(options), "video/webm", "a.webm");
  assert.equal(await mp4(), "ok");
  assert.equal(await video(webm(), "video/webm;codecs=vp9", "a.webm"), "ok");
  assert.equal(await web({ codec: "V_VP8" }), "ok");
  for (const [bytes, type, name] of [
    [movie({ brand: "qt  " }), "video/quicktime", "IMG_1.MOV"], [movie({ brand: "qt  " }), "video/mp4", "a.mp4"], [movie(), "video/quicktime", "a.mov"],
    [movie({ track: "soun" }), "video/mp4", "a.mp4"], [movie().subarray(0, -1), "video/mp4", "a.mp4"],
    [movie({ extra: [Buffer.from("<html>")] }), "video/mp4", "a.mp4"], [box("ftyp", Buffer.from("isom")), "video/mp4", "a.mp4"],
    [webm({ docType: "matroska" }), "video/webm", "a.webm"], [webm({ kind: 2, codec: "A_OPUS" }), "video/webm", "a.webm"], [webm().subarray(0, -3), "video/webm", "a.webm"],
    [webm({ more: [el("1941a469", Buffer.from("attached file"))] }), "video/webm", "a.webm"], [Buffer.concat([webm(), Buffer.from("<html>")]), "video/webm", "a.webm"],
    [await canvas().png().toBuffer(), "image/png", "a.png"],
  ]) assert.equal(await video(bytes, type, name), "DOCUMENT_TYPE_NOT_ALLOWED", `${type} ${name}`);
  for (const codec of ["hvc1", "av01", "mp4v"]) assert.equal(await mp4({ codec }), "VIDEO_CODEC_NOT_ALLOWED", codec);
  assert.equal(await web({ codec: "V_AV1" }), "VIDEO_CODEC_NOT_ALLOWED");
  const limit = FILE_LIMITS.videoSeconds;
  for (const seconds of [limit, limit + 1]) {
    const expected = seconds > limit ? "VIDEO_LENGTH_NOT_ALLOWED" : "ok";
    assert.deepEqual([await mp4({ seconds }), await web({ seconds })], [expected, expected], `${seconds} s`);
  }
  assert.equal(await mp4({ seconds: 0 }), "VIDEO_LENGTH_NOT_ALLOWED");
  // A browser writes MP4 in fragments and names no length: the samples tell it, whatever the start times say.
  const live = (options) => video(recording(options), "video/mp4;codecs=avc1.42E01E", "a.mp4");
  for (const way of [{}, { own: false }, { own: false, usual: true }, { start: 90_000_000 }]) {
    assert.deepEqual([await live(way), await live({ ...way, seconds: limit }), await live({ ...way, seconds: limit + 1 })],
      ["ok", "ok", "VIDEO_LENGTH_NOT_ALLOWED"], JSON.stringify(way));
  }
  assert.equal(await live({ seconds: limit + 1, time: () => 0 }), "VIDEO_LENGTH_NOT_ALLOWED", "every fragment claims to start at zero");
  assert.equal(await live({ time: (s) => s * 40 }), "VIDEO_LENGTH_NOT_ALLOWED", "a gap counts");
  assert.equal(await live({ seconds: 0 }), "DOCUMENT_TYPE_NOT_ALLOWED", "a header without pictures");
  assert.equal(await live({ codec: "hvc1" }), "VIDEO_CODEC_NOT_ALLOWED");
  for (const damaged of [{ track: 2 }, { count: 4_000_000 }]) assert.equal(await live(damaged), "DOCUMENT_TYPE_NOT_ALLOWED", JSON.stringify(damaged));
});

test("two files are read at a time, some wait, and more are turned away", async () => {
  const png = file(await canvas().png().toBuffer(), "image/png", "a.png");
  const results = await Promise.allSettled(Array.from({ length: 12 }, () => checkFile("identity_document", png)));
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 10);
  assert.ok(results.filter((r) => r.status === "rejected").every((r) => r.reason instanceof FileCheckUnavailable));
  assert.equal(await code("identity_document", png), "ok", "the places are free again");
});

test("a check that cannot start accepts nothing", async () => {
  const png = file(await canvas().png().toBuffer(), "image/png", "a.png");
  const node = process.execPath;
  process.execPath = "/nonexistent/node";
  try {
    await assert.rejects(checkFile("identity_document", png), FileCheckUnavailable);
  } finally {
    process.execPath = node;
  }
});

test("the worker can neither reach the network nor start programs nor read other files", () => {
  const { spawnSync } = require("node:child_process");
  const { join } = require("node:path");
  const shared = join(__dirname, "..");
  const attempt = (script) => spawnSync(process.execPath, ["--permission", `--allow-fs-read=${shared}`, "-e", script], { env: {}, encoding: "utf8" });
  for (const script of [
    "require('fs').readFileSync('/etc/passwd')", "require('child_process').execFileSync('/bin/true')",
    "require('net').connect(9, '127.0.0.1').on('error', (e) => { throw e; })",
  ]) assert.match(attempt(script).stderr, /ERR_ACCESS_DENIED/, script);
  assert.ok(Object.values(FILE_REFUSALS).every(Boolean));
});
