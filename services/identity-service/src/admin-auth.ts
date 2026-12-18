import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import type { Request } from "express";
import { createPublicKey, createVerify } from "crypto";

export type AdminActor = {
  actorId: string;
  roles: string[];
  permissions: string[];
};

type Jwk = {
  kty: string;
  kid?: string;
  alg?: string;
  n?: string;
  e?: string;
  crv?: string;
  x?: string;
  y?: string;
};

type Jwks = { keys: Jwk[] };

let jwksCache: { fetchedAt: number; keys: Jwk[] } | null = null;

/**
 * Fail-closed Admin IdP bearer gate for main-plane support command APIs (D-055 / D-060).
 * Verifies JWT signatures against ADMIN_OIDC_JWKS_URL. Unsigned decode is not accepted.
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

async function loadJwks(): Promise<Jwk[]> {
  const url = process.env.ADMIN_OIDC_JWKS_URL!;
  const now = Date.now();
  if (jwksCache && now - jwksCache.fetchedAt < 5 * 60 * 1000) {
    return jwksCache.keys;
  }
  const res = await fetch(url);
  if (!res.ok) {
    throw new ServiceUnavailableException({
      code: "ADMIN_JWKS_UNAVAILABLE",
      message: "Unable to fetch Admin IdP JWKS",
    });
  }
  const body = (await res.json()) as Jwks;
  jwksCache = { fetchedAt: now, keys: body.keys || [] };
  return jwksCache.keys;
}

function b64urlToBuf(input: string): Buffer {
  return Buffer.from(input, "base64url");
}

function verifyRs256(token: string, jwk: Jwk): boolean {
  const [h, p, s] = token.split(".");
  if (!h || !p || !s || !jwk.n || !jwk.e) return false;
  const key = createPublicKey({
    key: {
      kty: "RSA",
      n: jwk.n,
      e: jwk.e,
    },
    format: "jwk",
  });
  const verifier = createVerify("RSA-SHA256");
  verifier.update(`${h}.${p}`);
  verifier.end();
  return verifier.verify(key, b64urlToBuf(s));
}

export type AdminIdpToken = {
  iss?: string;
  sub?: string;
  exp?: number;
  iat?: number;
  azp?: string;
  aud?: string | string[];
  client_id?: string;
  realm_access?: { roles?: string[] };
};

/**
 * Verifies an Admin IdP JWT (signature, issuer, expiry). Does not map RBAC.
 * Final KYC decide must not treat this payload as a `kyc:decide` grant (D-134).
 */
export async function verifyAdminIdpToken(token: string): Promise<AdminIdpToken> {
  requireAdminIdpConfigured();
  const issuer = process.env.ADMIN_OIDC_ISSUER!;
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Malformed token" });
  }
  let header: { alg?: string; kid?: string };
  let payload: AdminIdpToken;
  try {
    header = JSON.parse(b64urlToBuf(parts[0]).toString("utf8"));
    payload = JSON.parse(b64urlToBuf(parts[1]).toString("utf8"));
  } catch {
    throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Malformed token" });
  }

  if (payload.iss?.includes("hamsu-main") || payload.azp === "hamsu-pwa") {
    throw new ForbiddenException({
      code: "FORBIDDEN",
      message: "Main-plane tokens are rejected on Admin command APIs",
    });
  }
  if (payload.iss !== issuer && payload.iss !== issuer.replace(/\/$/, "")) {
    const normalizedIss = (payload.iss || "").replace(/\/$/, "");
    const normalizedExpected = issuer.replace(/\/$/, "");
    if (normalizedIss !== normalizedExpected) {
      throw new UnauthorizedException({
        code: "UNAUTHORIZED",
        message: "Token issuer is not the Admin IdP",
      });
    }
  }
  if (!payload.exp || payload.exp * 1000 <= Date.now()) {
    throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Token expired" });
  }
  if (header.alg !== "RS256") {
    throw new UnauthorizedException({
      code: "UNAUTHORIZED",
      message: "Unsupported Admin token algorithm",
    });
  }

  const keys = await loadJwks();
  const jwk = keys.find((k) => !header.kid || k.kid === header.kid) || keys[0];
  if (!jwk || !verifyRs256(token, jwk)) {
    throw new UnauthorizedException({
      code: "UNAUTHORIZED",
      message: "Admin token signature verification failed",
    });
  }
  return payload;
}

export async function authenticateAdminBearer(token: string): Promise<AdminActor> {
  const payload = await verifyAdminIdpToken(token);
  const roles = payload.realm_access?.roles || [];
  const permissions: string[] = [];
  if (roles.includes("super_admin")) {
    // Day-one defaults from rbac.md — do not invent additional catalog keys here.
    permissions.push(
      "kyc:decide",
      "audit:view",
      "audit:export",
      "opportunity:cancel",
      "fx:resolve_hold",
      "organizer:clear_under_review",
      "organizer:reset_self_cancel_count",
      "smtp:manage",
      "registration_email_delivery:view",
    );
  }

  return {
    actorId: String(payload.sub || ""),
    roles,
    permissions,
  };
}

/** Final KYC/eligibility decide uses documented `kyc:decide` (D-076 / §12). */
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
 * Restricted evidence access. Until D-124 splits queue/evidence scopes, fail-closed on
 * `kyc:decide` — queue visibility alone must not expose document metadata.
 */
export function assertCanAccessRestrictedEvidence(actor: AdminActor): void {
  assertCanDecideKyc(actor);
}

/**
 * Operator Admin IdP bearer for non-decide support routes (D-060).
 * Final KYC approve/reject does not use this guard (D-134).
 * A client-supplied permission header is not consulted.
 */
@Injectable()
export class AdminBearerGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    requireAdminIdpConfigured();
    const req = context.switchToHttp().getRequest<Request & { adminActor?: AdminActor }>();
    const token = parseAdminBearer(req.headers.authorization);
    if (!token) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Admin bearer required" });
    }
    req.adminActor = await authenticateAdminBearer(token);
    return true;
  }
}
