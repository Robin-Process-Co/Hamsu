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
  // Page drawings are not syntax: a word in them says nothing about the file.
  assert.equal(await code("identity_document", asPdf(pdf({ extra: ["<< /Length 11 >>\nstream\n/JavaScript\nendstream"] }))), "ok");
});

test("a video is recognised by its container", async () => {
  const box = (name, body = Buffer.alloc(0)) => { const b = Buffer.alloc(8); b.writeUInt32BE(8 + body.length); b.write(name, 4, "latin1"); return Buffer.concat([b, body]); };
  const movie = (brand, track = "vide") => Buffer.concat([box("ftyp", Buffer.from(`${brand}\0\0\0\0`, "latin1")), box("moov", Buffer.from(`hdlr${track}`)), box("mdat", Buffer.alloc(9))]);
  const webm = (docType, codec) => Buffer.concat([
    Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x80 | (3 + docType.length), 0x42, 0x82, 0x80 | docType.length]), Buffer.from(docType),
    Buffer.from("1853806701ffffffffffffff1654ae6b", "hex"), Buffer.from([0x80 | codec.length]), Buffer.from(codec), Buffer.from("1f43b67580", "hex"),
  ]);
  const video = (bytes, type, name) => code("verification_video", file(bytes, type, name));
  assert.equal(await video(movie("isom"), "video/mp4", "a.mp4"), "ok");
  assert.equal(await video(movie("qt  "), "video/quicktime", "IMG_1.MOV"), "ok");
  assert.equal(await video(webm("webm", "V_VP9"), "video/webm;codecs=vp9", "a.webm"), "ok");
  for (const [bytes, type, name] of [
    [movie("qt  "), "video/mp4", "a.mp4"], [movie("isom", "soun"), "video/mp4", "a.mp4"], [movie("isom").subarray(0, -1), "video/mp4", "a.mp4"],
    [Buffer.concat([movie("isom"), Buffer.from("<html>")]), "video/mp4", "a.mp4"], [box("ftyp", Buffer.from("isom")), "video/mp4", "a.mp4"],
    [webm("matroska", "V_VP9"), "video/webm", "a.webm"], [webm("webm", "A_OPUS"), "video/webm", "a.webm"], [webm("webm", "V_VP9").subarray(0, 20), "video/webm", "a.webm"],
    [await canvas().png().toBuffer(), "image/png", "a.png"],
  ]) assert.equal(await video(bytes, type, name), "DOCUMENT_TYPE_NOT_ALLOWED");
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
