/**
 * Authorization port of every Admin operation (Decisions D-161, D-173).
 *
 * The verifier must validate the operator token and its session, permission and revocation
 * state. Nothing here reads an operator id or a permission from a caller-supplied header.
 * Until the canonical dual-token verifier is bound, every operation is refused.
 */
import { unavailable } from "../infra/errors";
import type { Request } from "../http/session";

/** Approved by the owner on 2026-12-24. No role holds any of them by default. */
export const PERMISSIONS = [
  "communications:view",
  "communications:recipients_manage",
  "communications:templates_manage",
  "communications:templates_publish",
  "communications:channels_manage",
  "communications:delivery_view",
  "communications:delivery_retry",
  "support:view",
  "support:handle",
  "support:assign",
  "support:manage",
  "support:reports_view",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export type AdminAuthority = { authorize(req: Request, permission: Permission): Promise<{ operatorId: string }> };

const closed: AdminAuthority = {
  authorize: async () => {
    throw unavailable("ADMIN_AUTHORITY_NOT_CONFIGURED", "Admin operations are not available");
  },
};

let current = closed;

export const adminAuthority = () => current;
export const setAdminAuthority = (authority: AdminAuthority | null) => {
  current = authority ?? closed;
};
