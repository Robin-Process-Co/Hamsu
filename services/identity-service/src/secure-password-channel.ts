import { BadRequestException } from "@nestjs/common";
import { isTrustedSecureChannel } from "./oidc/edge-trust";

/**
 * Main-plane edge sets this to "1" only on HTTPS and clears it on public HTTP.
 * Application code treats any other value as an insecure password channel.
 */
export const SECURE_PASSWORD_CHANNEL_HEADER = "x-hamsu-registration-secure";

export function isSecurePasswordChannel(value: string | string[] | undefined): boolean {
  if (Array.isArray(value)) {
    return value.length === 1 && value[0] === "1";
  }
  return value === "1";
}

/** Reject password-bearing requests that did not arrive through the trusted HTTPS edge. */
export function assertSecurePasswordChannel(
  secureHeader: string | string[] | undefined,
  edgeHeader: string | string[] | undefined,
): void {
  if (!isTrustedSecureChannel(secureHeader, edgeHeader)) {
    throw new BadRequestException({
      code: "SECURE_CHANNEL_REQUIRED",
      message: "Password submission requires a secure connection",
    });
  }
}
