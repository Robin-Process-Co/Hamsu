/**
 * What kind of video a file is, read from its container: the parts must follow each other to the end of the file and
 * hold a description of a picture track. Nothing is decoded.
 */
export function videoType(bytes: Buffer): "video/mp4" | "video/quicktime" | "video/webm" | null {
  return bytes.toString("latin1", 4, 8) === "ftyp" ? movieType(bytes) : isWebm(bytes) ? "video/webm" : null;
}

/** MP4 and QuickTime: a row of boxes, each with its length and its name. */
function movieType(bytes: Buffer): "video/mp4" | "video/quicktime" | null {
  let hasPicture = false;
  let hasData = false;
  for (let at = 0; at < bytes.length; ) {
    if (at + 8 > bytes.length) return null;
    const name = bytes.toString("latin1", at + 4, at + 8);
    let size = bytes.readUInt32BE(at);
    let head = 8;
    if (size === 0) size = bytes.length - at;
    else if (size === 1) {
      if (at + 16 > bytes.length) return null;
      size = Number(bytes.readBigUInt64BE(at + 8));
      head = 16;
    }
    if (size < head || at + size > bytes.length || !/^[\x20-\x7e\xa9]{4}$/.test(name)) return null;
    if (name === "moov") hasPicture ||= bytes.subarray(at, at + size).includes("vide");
    if (name === "mdat") hasData = true;
    at += size;
  }
  if (!hasPicture || !hasData) return null;
  return bytes.toString("latin1", 8, 12) === "qt  " ? "video/quicktime" : "video/mp4";
}

type Element = { id: number; start: number; /** `null` when the length is not known, as in a live recording. */ end: number | null };

/** One EBML element: an identifier and a length, each as long as its first byte says. */
function element(bytes: Buffer, at: number): Element | null {
  const width = (byte: number) => Math.clz32(byte) - 23;
  const idWidth = at < bytes.length ? width(bytes[at]) : 9;
  if (idWidth > 4 || at + idWidth >= bytes.length) return null;
  const id = bytes.readUIntBE(at, idWidth);
  const from = at + idWidth;
  const sizeWidth = width(bytes[from]);
  if (sizeWidth > 8 || from + sizeWidth > bytes.length) return null;
  let size = BigInt(bytes[from] & (0xff >> sizeWidth));
  for (let i = 1; i < sizeWidth; i += 1) size = (size << 8n) | BigInt(bytes[from + i]);
  const start = from + sizeWidth;
  if (size === (1n << BigInt(7 * sizeWidth)) - 1n) return { id, start, end: null };
  const end = start + Number(size);
  return end > bytes.length ? null : { id, start, end };
}

function isWebm(bytes: Buffer): boolean {
  const header = element(bytes, 0);
  if (header?.id !== 0x1a45dfa3 || header.end === null) return false;
  let docType = "";
  for (let at = header.start; at < header.end; ) {
    const part = element(bytes, at);
    if (!part || part.end === null || part.end > header.end) return false;
    if (part.id === 0x4282) docType = bytes.toString("latin1", part.start, part.end).replace(/\0+$/, "");
    at = part.end;
  }
  const segment = element(bytes, header.end);
  if (docType !== "webm" || segment?.id !== 0x18538067) return false;
  // The tracks are described before the first cluster of pictures.
  for (let at = segment.start; at < (segment.end ?? bytes.length); ) {
    const part = element(bytes, at);
    if (!part || part.end === null) return false;
    if (part.id === 0x1654ae6b) {
      const tracks = bytes.subarray(part.start, part.end);
      return (tracks.includes("V_VP8") || tracks.includes("V_VP9") || tracks.includes("V_AV1")) && part.end < bytes.length;
    }
    at = part.end;
  }
  return false;
}
