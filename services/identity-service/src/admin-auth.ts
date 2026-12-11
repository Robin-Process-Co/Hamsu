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
 * Full JWKS validation remains OPEN until Admin IdP issuer/JWKS are configured.
 * When ADMIN_OIDC_ISSUER is unset, APIs refuse rather than accept main-plane tokens.
 */
export function parseAdminBearer(authorization?: string): string | null {
  if (!authorization) return null;
  const m = /^Bearer\s+(.+)$/i.exec(authorization.trim());
  return m?.[1]?.trim() || null;
}

/**
 * Decode JWT payload without verifying signature — used only after issuer gate
 * confirms Admin IdP is configured; production must set ADMIN_OIDC_JWKS_URL later.
 * Rejects tokens that look like main-plane (hamsu-main / hamsu-pwa).
 */
export function decodeAdminTokenUnsafe(token: string): AdminActor {
  const parts = token.split(".");
  if (parts.length < 2) {
    throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Invalid Admin token" });
  }
  try {
    const json = Buffer.from(parts[1], "base64url").toString("utf8");
    const payload = JSON.parse(json) as {
      sub?: string;
      iss?: string;
      azp?: string;
      realm_access?: { roles?: string[] };
      permissions?: string[];
      resource_access?: Record<string, { roles?: string[] }>;
    };
    const iss = payload.iss || "";
    const azp = payload.azp || "";
    if (iss.includes("hamsu-main") || azp === "hamsu-pwa") {
      throw new ForbiddenException({
        code: "FORBIDDEN",
        message: "Main-plane tokens are rejected on Admin command APIs",
      });
    }
    const roles = [
      ...(payload.realm_access?.roles ?? []),
      ...(payload.resource_access?.["hamsu-admin"]?.roles ?? []),
    ];
    const permissions = Array.isArray(payload.permissions) ? payload.permissions : [];
    if (!payload.sub) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Invalid Admin token" });
    }
    return { actorId: payload.sub, roles, permissions };
  } catch (err) {
    if (err instanceof ForbiddenException || err instanceof UnauthorizedException) throw err;
    throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Invalid Admin token" });
  }
}

export function requireAdminIdpConfigured(): void {
  if (!process.env.ADMIN_OIDC_ISSUER) {
    throw new ServiceUnavailableException({
      code: "ADMIN_IDP_UNCONFIGURED",
      message: "Admin IdP is not configured; support command APIs are unavailable",
    });
  }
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

/**
 * Incomplete-registration deactivation: D-124 Permission Catalog key remains OPEN.
 * Interim: only super_admin may execute until a catalog key is decided — do not invent a key.
 */
export function assertCanDeactivateIncomplete(actor: AdminActor): void {
  if (actor.roles.includes("super_admin")) {
    return;
  }
  throw new ForbiddenException({
    code: "FORBIDDEN",
    message:
      "Incomplete-registration deactivation requires super_admin until D-124 permission key is decided",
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
    req.adminActor = decodeAdminTokenUnsafe(token);
    return true;
  }
}
