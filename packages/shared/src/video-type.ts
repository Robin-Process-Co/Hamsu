/**
 * What a video is, read from its container: the parts must follow each other to the end of the file, and they name the
 * kind of picture track, its codec and its length. Nothing is decoded.
 */
export type Video = { type: "video/mp4" | "video/webm"; /** The codec of every picture track is one of those below. */ codecAllowed: boolean; durationMs: number };

/** H.264 in MP4, VP8 and VP9 in WebM. */
const MP4_PICTURE = ["avc1", "avc3"];
const WEBM_PICTURE = ["V_VP8", "V_VP9"];

/** `null`: no video of these two kinds, or one that is damaged. QuickTime (.mov) is neither. */
export function readVideo(bytes: Buffer): Video | null {
  return bytes.toString("latin1", 4, 8) === "ftyp" ? readMp4(bytes) : readWebm(bytes);
}

type Box = { name: string; start: number; end: number };

/** The boxes of MP4 that fill a range, each with its length and its name; `null` when they do not fill it exactly. */
function boxes(bytes: Buffer, from: number, to: number): Box[] | null {
  const found: Box[] = [];
  for (let at = from; at < to; ) {
    if (at + 8 > to) return null;
    const name = bytes.toString("latin1", at + 4, at + 8);
    let size = bytes.readUInt32BE(at);
    let head = 8;
    if (size === 0) size = to - at;
    else if (size === 1) {
      if (at + 16 > to) return null;
      size = Number(bytes.readBigUInt64BE(at + 8));
      head = 16;
    }
    if (size < head || at + size > to || !/^[\x20-\x7e\xa9]{4}$/.test(name)) return null;
    found.push({ name, start: at + head, end: at + size });
    at += size;
  }
  return found;
}

/** The single box at the end of a path below `parent`. */
function inside(bytes: Buffer, parent: Box, ...path: string[]): Box | null {
  let box: Box | undefined = parent;
  for (const name of path) {
    box = boxes(bytes, box.start, box.end)?.find((b) => b.name === name);
    if (!box) return null;
  }
  return box;
}

/** Length in milliseconds from a header that holds a time scale and a duration (`mvhd`, `mdhd`). */
function boxDuration(bytes: Buffer, box: Box | null): number {
  if (!box || box.end - box.start < 20) return 0;
  const long = bytes[box.start] === 1;
  const at = box.start + (long ? 20 : 12);
  if (at + (long ? 12 : 8) > box.end) return 0;
  const scale = bytes.readUInt32BE(at);
  return scale ? (Number(long ? bytes.readBigUInt64BE(at + 4) : bytes.readUInt32BE(at + 4)) * 1000) / scale : 0;
}

/** The number in `width` bytes at `at`; `null` when the box ends before it. */
function field(bytes: Buffer, box: Box, at: number, width: 4 | 8 = 4): number | null {
  if (at + width > box.end) return null;
  return width === 8 ? Number(bytes.readBigUInt64BE(at)) : bytes.readUInt32BE(at);
}

/**
 * Length in milliseconds of a recording in fragments, as a browser writes it: the header names no length, so the
 * samples themselves tell it. `scales` holds the time scale of each track. `null` when a fragment is damaged.
 */
function fragmentsDuration(bytes: Buffer, top: Box[], movie: Box[], scales: Map<number, number>): number | null {
  const usual = new Map<number, number>();
  const extended = movie.find((b) => b.name === "mvex");
  for (const box of extended ? boxes(bytes, extended.start, extended.end) ?? [] : []) {
    if (box.name === "trex") usual.set(field(bytes, box, box.start + 4) ?? 0, field(bytes, box, box.start + 12) ?? 0);
  }
  const tracks = new Map<number, { first: number; end: number; sum: number }>();
  for (const fragment of top.filter((b) => b.name === "moof")) {
    const parts = boxes(bytes, fragment.start, fragment.end);
    if (!parts) return null;
    for (const part of parts.filter((b) => b.name === "traf")) {
      const inner = boxes(bytes, part.start, part.end);
      const header = inner?.find((b) => b.name === "tfhd");
      const id = header ? field(bytes, header, header.start + 4) : null;
      if (!inner || !header || id === null || !scales.has(id)) return null;
      const flags = bytes.readUInt32BE(header.start) & 0xffffff;
      const each = flags & 0x8
        ? field(bytes, header, header.start + 8 + (flags & 0x1 ? 8 : 0) + (flags & 0x2 ? 4 : 0))
        : usual.get(id) ?? 0;
      if (each === null) return null;
      let length = 0;
      for (const run of inner.filter((b) => b.name === "trun")) {
        const has = field(bytes, run, run.start);
        const count = field(bytes, run, run.start + 4);
        if (has === null || count === null) return null;
        const own = [0x100, 0x200, 0x400, 0x800].filter((bit) => has & bit).length * 4;
        const from = run.start + 8 + (has & 0x1 ? 4 : 0) + (has & 0x4 ? 4 : 0);
        if (from + count * own > run.end) return null;
        if (!(has & 0x100)) length += count * each;
        else for (let i = 0; i < count; i += 1) length += bytes.readUInt32BE(from + i * own);
      }
      const known = tracks.get(id);
      const time = inner.find((b) => b.name === "tfdt");
      const start = time ? field(bytes, time, time.start + 4, bytes[time.start] === 1 ? 8 : 4) : known?.end ?? 0;
      if (start === null) return null;
      tracks.set(id, {
        first: Math.min(known?.first ?? start, start), end: Math.max(known?.end ?? 0, start + length), sum: (known?.sum ?? 0) + length,
      });
    }
  }
  // The sum as well: start times that repeat do not make a recording shorter.
  return Math.max(0, ...[...tracks].map(([id, t]) => (Math.max(t.end - t.first, t.sum) * 1000) / scales.get(id)!));
}

function readMp4(bytes: Buffer): Video | null {
  const top = boxes(bytes, 0, bytes.length);
  if (!top || bytes.toString("latin1", 8, 12) === "qt  ") return null;
  const movie = top.filter((b) => b.name === "moov");
  if (movie.length !== 1 || !top.some((b) => b.name === "mdat")) return null;
  const parts = boxes(bytes, movie[0].start, movie[0].end);
  if (!parts) return null;
  let durationMs = boxDuration(bytes, parts.find((b) => b.name === "mvhd") ?? null);
  const codecs: string[] = [];
  const scales = new Map<number, number>();
  for (const track of parts.filter((b) => b.name === "trak")) {
    const handler = inside(bytes, track, "mdia", "hdlr");
    if (!handler || handler.end - handler.start < 12) return null;
    const head = inside(bytes, track, "tkhd");
    const id = head ? field(bytes, head, head.start + (bytes[head.start] === 1 ? 20 : 12)) : null;
    const media = inside(bytes, track, "mdia", "mdhd");
    const scale = media ? field(bytes, media, media.start + (bytes[media.start] === 1 ? 20 : 12)) : null;
    if (id && scale) scales.set(id, scale);
    if (bytes.toString("latin1", handler.start + 8, handler.start + 12) !== "vide") continue;
    const described = inside(bytes, track, "mdia", "minf", "stbl", "stsd");
    // Four bytes of version and four with the number of descriptions come first.
    const kinds = described && described.end - described.start > 8 ? boxes(bytes, described.start + 8, described.end) : null;
    if (!kinds?.length) return null;
    codecs.push(...kinds.map((b) => b.name));
    durationMs = Math.max(durationMs, boxDuration(bytes, media));
  }
  if (!codecs.length) return null;
  const fragments = fragmentsDuration(bytes, top, parts, scales);
  if (fragments === null) return null;
  return { type: "video/mp4", codecAllowed: codecs.every((c) => MP4_PICTURE.includes(c)), durationMs: Math.max(durationMs, fragments) };
}

type Element = { id: number; start: number; end: number; /** The length is not written, as in a live recording. */ open: boolean };

/** One EBML element: an identifier and a length, each as long as its first byte says. */
function element(bytes: Buffer, at: number, to: number): Element | null {
  const width = (byte: number) => Math.clz32(byte) - 23;
  const idWidth = at < to ? width(bytes[at]) : 9;
  if (idWidth > 4 || at + idWidth >= to) return null;
  const id = bytes.readUIntBE(at, idWidth);
  const from = at + idWidth;
  const sizeWidth = width(bytes[from]);
  if (sizeWidth > 8 || from + sizeWidth > to) return null;
  let size = BigInt(bytes[from] & (0xff >> sizeWidth));
  for (let i = 1; i < sizeWidth; i += 1) size = (size << 8n) | BigInt(bytes[from + i]);
  const start = from + sizeWidth;
  if (size === (1n << BigInt(7 * sizeWidth)) - 1n) return { id, start, end: to, open: true };
  const end = start + Number(size);
  return end > to ? null : { id, start, end, open: false };
}

/** The elements that fill a range, all with a written length. */
function elements(bytes: Buffer, parent: Element): Element[] | null {
  const found: Element[] = [];
  for (let at = parent.start; at < parent.end; ) {
    const part = element(bytes, at, parent.end);
    if (!part || part.open) return null;
    found.push(part);
    at = part.end;
  }
  return found;
}

const text = (bytes: Buffer, part?: Element) => (part ? bytes.toString("latin1", part.start, part.end).replace(/\0+$/, "") : "");
function whole(bytes: Buffer, part?: Element): number {
  const width = part ? part.end - part.start : 0;
  return part && width >= 1 && width <= 6 ? bytes.readUIntBE(part.start, width) : 0;
}
function decimal(bytes: Buffer, part?: Element): number {
  const width = part ? part.end - part.start : 0;
  const value = part && width === 4 ? bytes.readFloatBE(part.start) : part && width === 8 ? bytes.readDoubleBE(part.start) : 0;
  return Number.isFinite(value) ? value : 0;
}

const SEGMENT = 0x18538067;
const INFO = 0x1549a966;
const TRACKS = 0x1654ae6b;
const CLUSTER = 0x1f43b675;
const TIMESTAMP = 0xe7;
const SIMPLE_BLOCK = 0xa3;
const BLOCK_GROUP = 0xa0;
/** Index, cues, tags, padding, checksum, and the position and size notes of a cluster. Attached files are not among them. */
const PASSED_OVER = new Set([0x114d9b74, 0x1c53bb6b, 0x1254c367, 0xec, 0xbf, 0xa7, 0xab]);

function readWebm(bytes: Buffer): Video | null {
  const header = element(bytes, 0, bytes.length);
  if (header?.id !== 0x1a45dfa3 || header.open) return null;
  if (text(bytes, elements(bytes, header)?.find((e) => e.id === 0x4282)) !== "webm") return null;
  const segment = element(bytes, header.end, bytes.length);
  if (segment?.id !== SEGMENT || segment.end !== bytes.length) return null;

  let codecs: string[] | null = null;
  let scale = 1_000_000;
  let written = 0;
  let cluster = 0;
  let last = -1;
  const block = (at: number, end: number) => {
    // The number of the track, then the time after the start of the cluster.
    const width = Math.clz32(bytes[at]) - 23;
    if (at + width + 2 <= end) last = Math.max(last, cluster + bytes.readInt16BE(at + width));
  };
  for (let at = segment.start; at < segment.end; ) {
    const part = element(bytes, at, segment.end);
    if (!part || (part.open && part.id !== CLUSTER)) return null;
    at = part.end;
    if (part.id === CLUSTER) at = part.start; // Its parts are read here as well, so that one without a length needs no other way.
    else if (part.id === INFO) {
      const info = elements(bytes, part);
      if (!info) return null;
      scale = whole(bytes, info.find((e) => e.id === 0x2ad7b1)) || scale;
      written = decimal(bytes, info.find((e) => e.id === 0x4489));
    } else if (part.id === TRACKS) {
      const tracks = elements(bytes, part)?.filter((e) => e.id === 0xae).map((track) => elements(bytes, track));
      if (codecs || !tracks || tracks.some((t) => !t)) return null;
      codecs = tracks.filter((t) => whole(bytes, t!.find((e) => e.id === 0x83)) === 1).map((t) => text(bytes, t!.find((e) => e.id === 0x86)));
    } else if (part.id === TIMESTAMP) cluster = whole(bytes, part);
    else if (part.id === SIMPLE_BLOCK) block(part.start, part.end);
    else if (part.id === BLOCK_GROUP) {
      const inner = elements(bytes, part)?.find((e) => e.id === 0xa1);
      if (!inner) return null;
      block(inner.start, inner.end);
    } else if (!PASSED_OVER.has(part.id)) return null;
  }
  if (!codecs?.length || last < 0) return null;
  // A recording made in a browser often has no written length; the last picture or sound tells it.
  return { type: "video/webm", codecAllowed: codecs.every((c) => WEBM_PICTURE.includes(c)), durationMs: (Math.max(last, written) * scale) / 1e6 };
}
