import type { NextApiRequest, NextApiResponse } from "next";
import { superAdminRequest } from "./super-admin-request";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The window of one person's own identity check on Stage: the singleton Super Admin only. What somebody wrote stays out of the audit record. */
export async function identityTestRequest(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  const path = ([] as string[]).concat(req.query.path ?? []);
  const given = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const list = path.length === 0;
  const end = path.length === 2 && UUID.test(path[0]) && path[1] === "end";
  if (!list && !end) {
    res.status(404).json({ code: "NOT_FOUND" });
    return;
  }
  if (req.method !== "POST" && !(list && req.method === "GET")) {
    res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
    return;
  }
  const common = { target: "identity_test", unavailable: "The identity checks are unavailable. Nothing was changed." };
  if (req.method === "GET") return superAdminRequest(req, res, { ...common, action: "admin.kyc.identity_test.view", path: "identity-tests" });
  if (end) {
    return superAdminRequest(req, res, {
      ...common, action: "admin.kyc.identity_test.end", path: `identity-tests/${path[0]}/end`, body: { reason: given.reason }, detail: { entry: path[0] },
    });
  }
  const account = typeof given.userAccountId === "string" && UUID.test(given.userAccountId) ? given.userAccountId : "invalid";
  return superAdminRequest(req, res, {
    ...common, action: "admin.kyc.identity_test.open", path: "identity-tests",
    body: { userAccountId: given.userAccountId, hours: given.hours, costApproval: given.costApproval, reason: given.reason },
    detail: { account, hours: typeof given.hours === "number" ? given.hours : "invalid" },
  });
}
