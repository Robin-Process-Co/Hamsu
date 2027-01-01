import type { NextApiRequest, NextApiResponse } from "next";
import { superAdminRequest } from "./super-admin-request";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Accounts of invented people for acceptance sessions on Stage (D-299, D-362): the singleton Super Admin only. */
export async function testAccountRequest(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  const path = ([] as string[]).concat(req.query.path ?? []);
  const given = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const list = path.length === 0;
  const step = path.length === 2 && UUID.test(path[0]) && (path[1] === "verify" || path[1] === "end") ? path[1] : null;
  if (!list && !step) {
    res.status(404).json({ code: "NOT_FOUND" });
    return;
  }
  if (req.method !== "POST" && !(list && req.method === "GET")) {
    res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
    return;
  }
  const common = { target: "test_account", unavailable: "The test accounts are unavailable. Nothing was changed." };
  if (req.method === "GET") return superAdminRequest(req, res, { ...common, action: "admin.kyc.test_account.view", path: "test-accounts" });
  if (step) {
    return superAdminRequest(req, res, {
      ...common, action: step === "end" ? "admin.kyc.test_account.end" : "admin.kyc.test_account.verify", path: `test-accounts/${path[0]}/${step}`, body: { reason: given.reason }, detail: { entry: path[0] },
    });
  }
  const account = typeof given.userAccountId === "string" && UUID.test(given.userAccountId) ? given.userAccountId : "invalid";
  return superAdminRequest(req, res, {
    ...common, action: "admin.kyc.test_account.add", path: "test-accounts",
    body: { userAccountId: given.userAccountId, days: given.days, reason: given.reason },
    detail: { account, days: typeof given.days === "number" ? given.days : "invalid" },
  });
}
