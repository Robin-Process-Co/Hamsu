import type { NextApiRequest, NextApiResponse } from "next";
import type { AdminSession } from "./admin-auth-service";
import { sessionIsSuperAdminSingleton } from "./admin-rbac";
import { identityReadQuery } from "./identity-read-db";
import { superAdminRequest } from "./super-admin-request";

const VIEW = "admin.kyc.approval_mode.view";
const CHANGE = "admin.kyc.approval_mode.change";

/** Whether this operator completes such an approval alone. For display; identity-service decides again. */
export async function approvesAlone(session: AdminSession, process: "company_approval" | "legal_text" | "evidence_policy"): Promise<boolean> {
  if (!(await sessionIsSuperAdminSingleton(session))) return false;
  const { rows } = await identityReadQuery<{ approvers: number }>(
    `SELECT approvers FROM approval_mode_change WHERE process = $1 ORDER BY approval_mode_change_id DESC LIMIT 1`, [process]);
  return (rows[0]?.approvers ?? 1) === 1;
}

/** One or two people for an approval (D-352): the singleton Super Admin only. */
export async function approvalModeRequest(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  if (req.method !== "GET" && req.method !== "POST") {
    res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
    return;
  }
  const given = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const body = req.method === "POST" ? { process: given.process, approvers: given.approvers, reason: given.reason } : undefined;
  await superAdminRequest(req, res, {
    action: body ? CHANGE : VIEW, target: "approval_mode", path: "approval-modes", body,
    detail: body ? { process: typeof body.process === "string" ? body.process.slice(0, 40) : "invalid", approvers: body.approvers === 1 || body.approvers === 2 ? body.approvers : "invalid" } : {},
    unavailable: "The setting is unavailable. Nothing was changed.",
  });
}
