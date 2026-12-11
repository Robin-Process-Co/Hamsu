import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import type { Request } from "express";

export type AdminActor = {
  actorId: string;
  roles: string[];
  permissions: string[];
};

/**
 * Fail-closed Admin IdP bearer gate for main-plane support command APIs (D-055 / D-060).
 * Unsigned JWT payload decoding is not accepted. Until ADMIN_OIDC_ISSUER and
 * ADMIN_OIDC_JWKS_URL are configured (and verified verification is wired), APIs refuse.
 * Admin operator scenarios remain unwritten — do not invent permissions here.
 */
export function parseAdminBearer(authorization?: string): string | null {
  if (!authorization) return null;
  const m = /^Bearer\s+(.+)$/i.exec(authorization.trim());
  return m?.[1]?.trim() || null;
}

export function requireAdminIdpConfigured(): void {
  if (!process.env.ADMIN_OIDC_ISSUER || !process.env.ADMIN_OIDC_JWKS_URL) {
    throw new ServiceUnavailableException({
      code: "ADMIN_IDP_UNCONFIGURED",
      message:
        "Admin IdP issuer/JWKS are not configured; support command APIs are unavailable",
    });
  }
}

/**
 * Placeholder for verified Admin JWT validation once JWKS verification is wired.
 * Currently always unavailable so unverified tokens cannot authorize support commands.
 */
export function authenticateAdminBearer(_token: string): AdminActor {
  requireAdminIdpConfigured();
  // JWKS cryptographic verification is not yet implemented in-repo.
  // Fail closed rather than trusting unverified claims.
  throw new ServiceUnavailableException({
    code: "ADMIN_TOKEN_VERIFY_UNAVAILABLE",
    message:
      "Admin token signature verification is not yet available; support commands remain blocked",
  });
}

/** Final non-Iranian identity decide uses documented `kyc:decide` (D-076 / §12). */
export function assertCanDecideKyc(actor: AdminActor): void {
  if (actor.permissions.includes("kyc:decide") || actor.roles.includes("super_admin")) {
    return;
  }
  throw new ForbiddenException({
    code: "FORBIDDEN",
    message: "Explicit kyc:decide (or day-one super_admin) required",
  });
}

@Injectable()
export class AdminBearerGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    requireAdminIdpConfigured();
    const req = context.switchToHttp().getRequest<Request & { adminActor?: AdminActor }>();
    const token = parseAdminBearer(req.headers.authorization);
    if (!token) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Admin bearer required" });
    }
    // Reject obvious main-plane tokens before the verify-unavailable response.
    const parts = token.split(".");
    if (parts.length >= 2) {
      try {
        const payload = JSON.parse(
          Buffer.from(parts[1], "base64url").toString("utf8"),
        ) as { iss?: string; azp?: string };
        const iss = payload.iss || "";
        const azp = payload.azp || "";
        if (iss.includes("hamsu-main") || azp === "hamsu-pwa") {
          throw new ForbiddenException({
            code: "FORBIDDEN",
            message: "Main-plane tokens are rejected on Admin command APIs",
          });
        }
      } catch (err) {
        if (err instanceof ForbiddenException) throw err;
      }
    }
    req.adminActor = authenticateAdminBearer(token);
    return true;
  }
}
