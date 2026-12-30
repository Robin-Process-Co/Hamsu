import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { attachmentType } from "./file-type";
import { readVideo } from "./video-type";

/**
 * The one check of a file that comes from outside. The name, the type the sender gives, the first bytes and the
 * structure must agree with each other and with what the purpose allows. Everything else is refused, and nothing is
 * corrected. A file that passes is still untrusted: it goes to quarantine and is scanned before anyone sees it.
 */
export type FileType = "application/pdf" | "image/jpeg" | "image/png" | "image/webp" | "video/mp4" | "video/webm";

const EXTENSIONS: Record<FileType, readonly string[]> = {
  "application/pdf": ["pdf"], "image/jpeg": ["jpg", "jpeg"], "image/png": ["png"], "image/webp": ["webp"],
  "video/mp4": ["mp4"], "video/webm": ["webm"],
};

type Rule = {
  types: readonly FileType[];
  /** The documented size, or `null` where none is decided yet: the caller then has to name one. */
  maxBytes: number | null;
  /** Ordinary pictures lose their metadata, such as the place a photo was taken. Evidence is kept exactly as it was sent. */
  strip: boolean;
};
const EVIDENCE: readonly FileType[] = ["application/pdf", "image/jpeg", "image/png"];
const PICTURE: readonly FileType[] = ["image/jpeg", "image/png", "image/webp"];

export const FILE_RULES = {
  profile_image: { types: PICTURE, maxBytes: null, strip: true },
  product_image: { types: PICTURE, maxBytes: null, strip: true },
  identity_document: { types: EVIDENCE, maxBytes: 10_485_760, strip: false },
  receipt: { types: EVIDENCE, maxBytes: null, strip: false },
  competition_document: { types: EVIDENCE, maxBytes: 10_485_760, strip: false },
  support_attachment: { types: EVIDENCE, maxBytes: 5_242_880, strip: false },
  verification_video: { types: ["video/mp4", "video/webm"], maxBytes: 5 * 1024 * 1024, strip: false },
} satisfies Record<string, Rule>;
export type FilePurpose = keyof typeof FILE_RULES;

/** Technical limits of one image, one PDF and one video. */
export const FILE_LIMITS = { pixels: 40_000_000, side: 12_000, pages: 200, videoSeconds: 60 } as const;

/** Every reason a file is refused for, with the text for an API answer. */
export const FILE_REFUSALS = {
  DOCUMENT_TYPE_NOT_ALLOWED: "The file type is not accepted here, or the name, the type and the content do not agree",
  DOCUMENT_TOO_LARGE: "The file is larger than the permitted size",
  DOCUMENT_UNREADABLE: "The file cannot be read reliably. If it is a PDF that opens normally, print it to a new PDF and send that",
  DOCUMENT_IMAGE_TOO_LARGE: `The image has more than ${FILE_LIMITS.pixels / 1_000_000} megapixels or a side of more than ${FILE_LIMITS.side} pixels`,
  DOCUMENT_TOO_MANY_PAGES: `The PDF has more than ${FILE_LIMITS.pages} pages`,
  DOCUMENT_PROTECTED: "The PDF is protected with a password or restrictions. Save it without protection and send it again",
  DOCUMENT_ACTIVE_CONTENT: "The PDF contains scripts, attached files or commands. Print it to a new PDF and send that",
  VIDEO_CODEC_NOT_ALLOWED: "The video must be recorded as H.264 (MP4) or as VP8 or VP9 (WebM)",
  VIDEO_LENGTH_NOT_ALLOWED: `The video has no readable length or is longer than ${FILE_LIMITS.videoSeconds} seconds`,
} as const;
export type FileRefusal = keyof typeof FILE_REFUSALS;

/** The sender can do something about it: another file. */
export class FileRefused extends Error {
  constructor(readonly code: FileRefusal) {
    super(FILE_REFUSALS[code]);
  }
}
/** The check itself could not run. No file is accepted then. */
export class FileCheckUnavailable extends Error {}

export type SentFile = { bytes: Buffer; declaredType: string; filename: string };
/** `bytes` is what has to be stored: the same as sent, except for an ordinary picture. */
export type CheckedFile = { bytes: Buffer; contentType: FileType };

const isWebp = (b: Buffer) => b.length > 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP";

export async function checkFile(purpose: FilePurpose, file: SentFile, maxBytes?: number): Promise<CheckedFile> {
  const rule: Rule = FILE_RULES[purpose];
  const limit = maxBytes ?? rule.maxBytes;
  if (!limit) throw new Error(`No size limit is decided for ${purpose}`);
  if (!file.bytes.length) throw new FileRefused("DOCUMENT_UNREADABLE");
  if (file.bytes.length > limit) throw new FileRefused("DOCUMENT_TOO_LARGE");

  const known: FileType | null = attachmentType(file.bytes) ?? (isWebp(file.bytes) ? "image/webp" : null);
  const video = known ? null : readVideo(file.bytes);
  const contentType = known ?? video?.type ?? null;
  const declared = String(file.declaredType).split(";")[0].trim().toLowerCase();
  const extension = /\.([a-z0-9]+)$/i.exec(String(file.filename))?.[1].toLowerCase() ?? "";
  if (!contentType || !rule.types.includes(contentType) || declared !== contentType || !EXTENSIONS[contentType].includes(extension)) {
    throw new FileRefused("DOCUMENT_TYPE_NOT_ALLOWED");
  }
  // The structure of a video is read above; there is no picture decoder for it here.
  if (video) {
    if (!video.codecAllowed) throw new FileRefused("VIDEO_CODEC_NOT_ALLOWED");
    if (!(video.durationMs > 0 && video.durationMs <= FILE_LIMITS.videoSeconds * 1000)) throw new FileRefused("VIDEO_LENGTH_NOT_ALLOWED");
    return { bytes: file.bytes, contentType };
  }
  return { bytes: (await parseApart(file.bytes, contentType, rule.strip)) ?? file.bytes, contentType };
}

const PARSE_MS = 20_000;
const PARALLEL = 2;
const WAITING = 8;
let running = 0;
const waiting: Array<() => void> = [];

/** At most two files are parsed at a time, so that uploads never take the whole service. */
async function parseApart(bytes: Buffer, type: FileType, strip: boolean): Promise<Buffer | null> {
  if (running >= PARALLEL) {
    if (waiting.length >= WAITING) throw new FileCheckUnavailable("Too many files are waiting to be checked");
    // The place is handed over by the file that finishes, so nobody can slip in between.
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else {
    running += 1;
  }
  try {
    return await parse(bytes, type, strip);
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }
}

// The worker is plain JavaScript and is not compiled: it stays in src, beside this file's source.
const PACKAGE = dirname(__dirname);
const WORKER = join(PACKAGE, "src", "file-worker.mjs");

function parse(bytes: Buffer, type: FileType, strip: boolean): Promise<Buffer | null> {
  const image = type !== "application/pdf";
  const args = [
    // Node's permission model: no network, no child process, no thread, and only the code itself can be read.
    "--permission", `--allow-fs-read=${PACKAGE}`, `--allow-fs-read=${join(PACKAGE, "..", "..", "node_modules")}`,
    // The image library is native code, which the permission model does not hold back. It tells the C library of the system apart by this file.
    ...(image ? ["--allow-addons", "--allow-fs-read=/usr/bin/ldd"] : []),
    "--max-old-space-size=256", WORKER,
    type, String(FILE_LIMITS.pixels), String(FILE_LIMITS.side), String(FILE_LIMITS.pages), strip ? "strip" : "keep",
  ];
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: PACKAGE, env: {}, stdio: ["pipe", "pipe", "ignore"], timeout: PARSE_MS, killSignal: "SIGKILL" });
    const output: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => output.push(chunk));
    // A worker that ends before it has read the file closes the pipe; its end is handled below.
    child.stdin.on("error", () => undefined);
    child.on("error", () => reject(new FileCheckUnavailable("The file check could not start")));
    child.on("close", (exit) => {
      const all = Buffer.concat(output);
      const first = all.indexOf("\n");
      if (first < 0 || all.toString("latin1", 0, first) !== "ready") return reject(new FileCheckUnavailable("The file check did not start"));
      const second = all.indexOf("\n", first + 1);
      // Started, then crashed or ran out of time or memory: the file did that.
      if (exit !== 0 || second < 0) return reject(new FileRefused("DOCUMENT_UNREADABLE"));
      let answer: { ok?: true; code?: FileRefusal } | null = null;
      try {
        answer = JSON.parse(all.toString("utf8", first + 1, second));
      } catch {
        // An answer that cannot be read accepts nothing.
      }
      if (answer?.ok !== true) return reject(new FileRefused(answer?.code && Object.keys(FILE_REFUSALS).includes(answer.code) ? answer.code : "DOCUMENT_UNREADABLE"));
      const rewritten = all.subarray(second + 1);
      if (strip && !rewritten.length) return reject(new FileCheckUnavailable("The file check gave no image back"));
      resolve(strip ? rewritten : null);
    });
    child.stdin.end(bytes);
  });
}
