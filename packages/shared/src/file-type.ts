/** The file types a service may accept as an attachment, each recognised by its first bytes. */
export type AttachmentType = "application/pdf" | "image/jpeg" | "image/png";

const SIGNATURES: Array<[AttachmentType, Buffer]> = [
  ["application/pdf", Buffer.from("%PDF-", "latin1")],
  ["image/jpeg", Buffer.from([0xff, 0xd8, 0xff])],
  ["image/png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
];

/** What a file really is, whatever its name or its sender says; `null` for every other type. */
export function attachmentType(bytes: Buffer): AttachmentType | null {
  return SIGNATURES.find(([, start]) => bytes.subarray(0, start.length).equals(start))?.[0] ?? null;
}
