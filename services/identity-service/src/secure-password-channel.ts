import { BadRequestException } from "@nestjs/common";

/**
 * Main-plane edge sets this to "1" only on HTTPS and clears it on public HTTP.
 * Application code treats any other value as an insecure password channel.
 */
export const SECURE_PASSWORD_CHANNEL_HEADER = "x-hamsu-registration-secure";

export function isSecurePasswordChannel(value: string | string[] | undefined): boolean {
  const header = Array.isArray(value) ? value[0] : value;
  return header === "1";
}

/** Reject password-bearing requests that did not arrive through the HTTPS edge. */
export function assertSecurePasswordChannel(value: string | string[] | undefined): void {
  if (!isSecurePasswordChannel(value)) {
    throw new BadRequestException({
      code: "SECURE_CHANNEL_REQUIRED",
      message: "Password submission requires a secure connection",
    });
  }
}
