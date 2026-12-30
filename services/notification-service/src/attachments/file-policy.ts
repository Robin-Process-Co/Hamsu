/**
 * Accepted support files (D-178). Type, content and size are decided by the one file check of the
 * shared package (`support_attachment`: PDF, JPG and PNG up to 5 MiB); the name and count are ours.
 */
import { checkFile, FILE_RULES, FileCheckUnavailable, FileRefused } from "@hamsu/shared";
import { badRequest, unavailable } from "../infra/errors";

export const MAX_FILE_BYTES = FILE_RULES.support_attachment.maxBytes;
export const MAX_FILES_PER_TICKET = 5;

export type Upload = { fileName: string; contentType: string; bytes: Buffer };

/** Parses the file in a separate process: call it outside a database transaction. */
export async function checkUpload({ fileName, contentType, bytes }: Upload): Promise<{ fileName: string; contentType: string }> {
  // The name is data for display only; it never becomes part of a storage path.
  const name = String(fileName).replace(/^.*[\\/]/, "").replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "").trim();
  if (name.length > 200) throw badRequest("FILE_NAME_TOO_LONG", "A file name may be at most 200 characters");
  try {
    const checked = await checkFile("support_attachment", { bytes, declaredType: contentType, filename: name });
    return { fileName: name, contentType: checked.contentType };
  } catch (err) {
    if (err instanceof FileRefused) throw badRequest(err.code, err.message);
    if (err instanceof FileCheckUnavailable) throw unavailable("FILE_CHECK_UNAVAILABLE", "The file could not be checked. Try again later");
    throw err;
  }
}
