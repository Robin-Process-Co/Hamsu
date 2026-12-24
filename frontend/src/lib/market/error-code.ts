/**
 * Stable error code of a failed market response.
 *
 * A gateway (edge nginx or Kong) that refuses an oversized body answers 413 without the
 * service's JSON code. Callers that send a file name the code to show for that case, so the
 * user sees the localized size message rather than a generic error.
 */
export function marketErrorCode(status: number, body: unknown, tooLargeCode?: string): string {
  const code = (body as { code?: unknown } | null)?.code;
  if (typeof code === "string") return code;
  if (status === 401) return "UNAUTHORIZED";
  if (status === 413 && tooLargeCode) return tooLargeCode;
  return "UNEXPECTED";
}
