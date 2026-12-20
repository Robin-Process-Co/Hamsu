import {
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import {
  verifyAdminIdpToken,
  type AdminIdpToken,
} from "../admin-auth";

/**
 * Final KYC command caller (D-141).
 * The Admin IdP client `hamsu-admin-kyc-command` is the caller.
 * `azp` is the client identity Keycloak puts on the access token.
 * Audience is the dedicated `aud` value, not an operator role.
 */
export function assertKycCommandClaims(
  payload: AdminIdpToken,
  expectedClient: string,
  expectedAudience: string,
): void {
  const aud = payload.aud;
  const audiences = Array.isArray(aud) ? aud : aud ? [aud] : [];
  if (!audiences.includes(expectedAudience)) {
    throw new ForbiddenException({
      code: "KYC_COMMAND_AUDIENCE_REJECTED",
      message: "Token audience is not the final KYC command API",
    });
  }
  if (!payload.azp || payload.azp !== expectedClient) {
    throw new ForbiddenException({
      code: "KYC_COMMAND_CLIENT_REJECTED",
      message: "Token client is not the Admin KYC command client",
    });
  }
  if (payload.client_id && payload.client_id !== expectedClient) {
    throw new ForbiddenException({
      code: "KYC_COMMAND_CLIENT_REJECTED",
      message: "Token client is not the Admin KYC command client",
    });
  }
}

export async function authenticateKycCommandCaller(token: string | null): Promise<void> {
  const expectedClient = process.env.KYC_COMMAND_CLIENT_ID?.trim();
  const expectedAudience = process.env.KYC_COMMAND_AUDIENCE?.trim();
  if (!expectedClient || !expectedAudience) {
    throw new ServiceUnavailableException({
      code: "KYC_COMMAND_CALLER_UNCONFIGURED",
      message: "Final KYC command caller is not configured",
    });
  }
  if (!token) {
    throw new UnauthorizedException({
      code: "UNAUTHORIZED",
      message: "Admin command caller token required",
    });
  }
  const payload = await verifyAdminIdpToken(token);
  assertKycCommandClaims(payload, expectedClient, expectedAudience);
}
