/**
 * Authorization port of every Admin operation (Decisions D-161, D-173).
 *
 * The process binds the canonical two-token verifier (`command-authority.ts`) at start.
 * Nothing names an operator except the verified operator token. Unbound, every operation
 * is refused.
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
  // D-325 and D-356: disruptions that move confirmation deadlines.
  "confirmation_disruption:report",
  "confirmation_disruption:validate",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export type AdminAuthority = {
  /** `sensitive`: the operator token is accepted once (publications, and writes of recipients, addresses and routes). */
  authorize(req: Request, permission: Permission, options?: { sensitive?: boolean }): Promise<{ operatorId: string; superAdmin?: boolean }>;
};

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
