import type { NextApiRequest, NextApiResponse } from "next";
import { approvesAlone } from "./approval-mode";
import { chosenFields, holds, keyedIdentityRequest } from "./keyed-identity-request";
import { EVIDENCE_POLICY_APPROVE, EVIDENCE_POLICY_PREPARE } from "./permission-registry";

/** What the browser may ask for. The rest of a request is not passed on; identity-service checks the values. */
const COMMANDS: Record<string, { action: string; permission: string; fields: readonly string[] }> = {
  prepare: { action: "admin.evidence_policy.prepare", permission: EVIDENCE_POLICY_PREPARE, fields: ["basedOn", "rules", "changeNote"] },
  approve: { action: "admin.evidence_policy.approve", permission: EVIDENCE_POLICY_APPROVE, fields: ["version", "approvalReference"] },
  retire: { action: "admin.evidence_policy.retire", permission: EVIDENCE_POLICY_APPROVE, fields: ["version", "reason"] },
};
const TARGET = "evidence_policy";
const PATH = "evidence-policies";
const UNAVAILABLE = "The evidence policy is unavailable. Nothing was changed.";

/**
 * Admin route of the evidence policy for foreign persons and companies (D-318, D-356). Whoever prepares or approves may
 * read. Who may approve which version is decided by identity-service.
 */
export async function evidencePolicyRequest(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  const parts = ([] as string[]).concat(req.query.path ?? []);
  const [name = ""] = parts;
  if (req.method === "GET" && (parts.length === 0 || (parts.length === 1 && /^[1-9]\d{0,5}$/.test(name)))) {
    await keyedIdentityRequest(req, res, {
      action: name ? "admin.evidence_policy.view" : "admin.evidence_policy.list", permissions: [EVIDENCE_POLICY_PREPARE, EVIDENCE_POLICY_APPROVE],
      target: TARGET, path: name ? `${PATH}/${name}` : PATH, detail: name ? { version: Number(name) } : {}, unavailable: UNAVAILABLE,
      extend: async (session) => {
        const [mayPrepare, mayApprove] = await Promise.all([EVIDENCE_POLICY_PREPARE, EVIDENCE_POLICY_APPROVE].map((key) => holds(session, key)));
        return { mayPrepare, mayApprove, approvesAlone: mayApprove && (await approvesAlone(session, "evidence_policy")) };
      },
    });
    return;
  }
  const command = req.method === "POST" && parts.length === 1 && Object.prototype.hasOwnProperty.call(COMMANDS, name) ? COMMANDS[name] : null;
  if (!command) {
    res.status(404).json({ code: "NOT_FOUND", message: "This operation does not exist" });
    return;
  }
  const body = chosenFields(req.body, command.fields);
  await keyedIdentityRequest(req, res, {
    action: command.action, permissions: [command.permission], target: TARGET, path: `${PATH}/${name}`, body,
    detail: typeof body.version === "number" ? { version: body.version } : {}, unavailable: UNAVAILABLE,
  });
}
