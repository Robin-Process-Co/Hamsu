import { timingSafeEqual } from "crypto";
import { isSecurePasswordChannel } from "../secure-password-channel";

/**
 * The secure-channel header is honored only when the authorized edge overwrote
 * the edge credential. A direct caller cannot assert HTTPS by setting the header.
 */
export function edgeCredentialMatches(presented: string | string[] | undefined): boolean {
  const expected = process.env.EDGE_CHANNEL_SECRET || "";
  const header = Array.isArray(presented) ? presented[0] : presented;
  if (expected.length < 16 || !header) return false;
  const left = Buffer.from(header);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function isTrustedSecureChannel(
  secureHeader: string | string[] | undefined,
  edgeHeader: string | string[] | undefined,
): boolean {
  return isSecurePasswordChannel(secureHeader) && edgeCredentialMatches(edgeHeader);
}
