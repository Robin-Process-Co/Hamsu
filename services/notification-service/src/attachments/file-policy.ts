/** Accepted support files (D-178). These limits belong to support attachments only. */
import { badRequest } from "../infra/errors";

export const MAX_FILE_BYTES = 5_242_880;
export const MAX_FILES_PER_TICKET = 5;

const KINDS: Record<string, { type: string; magic: number[] }> = {
  pdf: { type: "application/pdf", magic: [0x25, 0x50, 0x44, 0x46, 0x2d] },
  jpg: { type: "image/jpeg", magic: [0xff, 0xd8, 0xff] },
  jpeg: { type: "image/jpeg", magic: [0xff, 0xd8, 0xff] },
  png: { type: "image/png", magic: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
};

export type Upload = { fileName: string; contentType: string; bytes: Buffer };

/** The name, the declared type and the first bytes must agree. */
export function checkFile({ fileName, contentType, bytes }: Upload): { fileName: string; contentType: string } {
  // The name is data for display only; it never becomes part of a storage path.
  const name = String(fileName).replace(/^.*[\\/]/, "").replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "").trim();
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? "";
  const kind = Object.prototype.hasOwnProperty.call(KINDS, extension) ? KINDS[extension] : undefined;
  if (!kind || name.length > 200) throw badRequest("FILE_TYPE_NOT_ALLOWED", "Only PDF, JPG and PNG files are accepted");
  if (!bytes.length) throw badRequest("FILE_EMPTY", "The file is empty");
  if (bytes.length > MAX_FILE_BYTES) throw badRequest("FILE_TOO_LARGE", "A file may be at most 5 MiB");
  if (String(contentType).toLowerCase() !== kind.type || !kind.magic.every((byte, i) => bytes[i] === byte)) {
    throw badRequest("FILE_CONTENT_MISMATCH", "The file is not what its name says");
  }
  return { fileName: name, contentType: kind.type };
}
