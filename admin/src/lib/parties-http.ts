import type { NextApiRequest, NextApiResponse } from "next";
import { writeAdminAudit } from "./admin-audit";
import {
  IDENTITY_ORGANIZATIONS_VIEW,
  IDENTITY_USERS_VIEW,
  resolveAdminPermissions,
} from "./admin-rbac";
import { adminMutationOriginAllowed, clientIp, requireSession } from "./http";
import { rejectMainTokenOnAdmin } from "./token-guard";
import { PartiesValidationError } from "./parties-query";

export type PartiesPermission =
  | typeof IDENTITY_USERS_VIEW
  | typeof IDENTITY_ORGANIZATIONS_VIEW
  | "audit:view";

function bearerClaims(req: NextApiRequest): { iss?: string; azp?: string } | null {
  const auth = req.headers.authorization;
  if (!auth || !/^Bearer\s+/i.test(auth)) return null;
  const token = auth.replace(/^Bearer\s+/i, "").trim();
  try {
    const payloadJson = Buffer.from(token.split(".")[1] || "", "base64url").toString("utf8");
    return JSON.parse(payloadJson || "{}") as { iss?: string; azp?: string };
  } catch {
    return null;
  }
}

export async function requirePartiesAccess(
  req: NextApiRequest,
  res: NextApiResponse,
  permission: PartiesPermission,
  audit: {
    action: string;
    partyType: string;
    targetResourceId?: string | null;
    /** POST for a search whose text must not stand in an address. Like every POST with the session cookie it has to come from the panel itself. */
    method?: "GET" | "POST";
  },
): Promise<{ actorId: string; permissions: string[] } | null> {
  if (req.method !== (audit.method ?? "GET")) {
    res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
    return null;
  }

  const claims = bearerClaims(req);
  if (claims && rejectMainTokenOnAdmin(claims)) {
    await writeUnauthorizedAudit({
      actorId: "unauthenticated",
      action: audit.action,
      permission,
      partyType: audit.partyType,
      targetResourceId: audit.targetResourceId,
      ipAddress: clientIp(req),
      reason: "main_session",
    });
    res.status(403).json({
      code: "FORBIDDEN",
      message: "Main-plane tokens are rejected on Admin directory APIs",
    });
    return null;
  }

  const session = await requireSession(req);
  if (!session) {
    await writeUnauthorizedAudit({
      actorId: "unauthenticated",
      action: audit.action,
      permission,
      partyType: audit.partyType,
      targetResourceId: audit.targetResourceId,
      ipAddress: clientIp(req),
      reason: "unauthenticated",
    });
    res.status(401).json({ code: "UNAUTHORIZED", message: "Admin session required" });
    return null;
  }
  if (session.state !== "active") {
    await writeUnauthorizedAudit({
      actorId: session.keycloakUserId,
      action: audit.action,
      permission,
      partyType: audit.partyType,
      targetResourceId: audit.targetResourceId,
      ipAddress: clientIp(req),
      reason: "setup_incomplete",
    });
    res.status(403).json({
      code: "SETUP_INCOMPLETE",
      message: "Complete Admin setup first",
    });
    return null;
  }

  if (audit.method === "POST" && !adminMutationOriginAllowed(req)) {
    await writeUnauthorizedAudit({
      actorId: session.keycloakUserId,
      action: audit.action,
      permission,
      partyType: audit.partyType,
      targetResourceId: audit.targetResourceId,
      ipAddress: clientIp(req),
      reason: "origin_rejected",
    });
    res.status(403).json({ code: "FORBIDDEN", message: "Cross-origin request rejected" });
    return null;
  }

  let permissions: string[] = [];
  try {
    permissions = await resolveAdminPermissions(session);
  } catch {
    res.status(503).json({
      code: "PERMISSION_LOOKUP_FAILED",
      message: "Permission lookup failed",
    });
    return null;
  }

  if (!permissions.includes(permission)) {
    await writeUnauthorizedAudit({
      actorId: session.keycloakUserId,
      action: audit.action,
      permission,
      partyType: audit.partyType,
      targetResourceId: audit.targetResourceId,
      ipAddress: clientIp(req),
      reason: "missing_permission",
    });
    res.status(403).json({
      code: "FORBIDDEN",
      message: `Explicit ${permission} permission required`,
    });
    return null;
  }

  return { actorId: session.keycloakUserId, permissions };
}

async function writeUnauthorizedAudit(input: {
  actorId: string;
  action: string;
  permission: string;
  partyType: string;
  targetResourceId?: string | null;
  ipAddress?: string | null;
  reason: string;
}): Promise<void> {
  try {
    await writeAdminAudit({
      adminActorId: input.actorId,
      action: `${input.action}.denied`,
      status: "denied",
      targetResourceId: input.targetResourceId ?? input.partyType,
      ipAddress: input.ipAddress,
      detail: {
        permission: input.permission,
        partyType: input.partyType,
        reason: input.reason,
      },
    });
  } catch {
    // Denial still fails closed if audit write fails.
  }
}

export async function writePartiesAccessAudit(input: {
  actorId: string;
  action: string;
  permission: string;
  partyType: string;
  targetResourceId?: string | null;
  ipAddress?: string | null;
  filterNames?: string[];
  resultCount?: number;
}): Promise<void> {
  await writeAdminAudit({
    adminActorId: input.actorId,
    action: input.action,
    status: "success",
    targetResourceId: input.targetResourceId ?? input.partyType,
    ipAddress: input.ipAddress,
    detail: {
      permission: input.permission,
      partyType: input.partyType,
      filterNames: input.filterNames || [],
      resultCount: input.resultCount ?? null,
    },
  });
}

export function sendPartiesError(res: NextApiResponse, err: unknown): void {
  if (err instanceof PartiesValidationError) {
    res.status(400).json({ code: err.code, message: err.message });
    return;
  }
  const code = err instanceof Error ? err.message : "DIRECTORY_FAILED";
  if (
    code === "IDENTITY_DATABASE_READ_URL_UNCONFIGURED" ||
    code === "IDENTITY_DATABASE_READ_ROLE_NOT_READONLY"
  ) {
    res.status(503).json({
      code,
      message: "Identity read database is not configured for the directory",
    });
    return;
  }
  res.status(500).json({
    code: "DIRECTORY_FAILED",
    message: "Unable to load directory data",
  });
}
