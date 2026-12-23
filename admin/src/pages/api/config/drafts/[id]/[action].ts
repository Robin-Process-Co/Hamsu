import type { NextApiRequest, NextApiResponse } from "next";
import { actOnDraft, requireConfigAccess } from "../../../../../lib/config-admin";
import {
  actionPermission, configRevision, configText, configValueShape, DRAFT_ACTIONS, isConfigUuid, type DraftAction,
} from "../../../../../lib/config-admin-policy";

/** One workflow action on a draft: edit, submit, withdraw (config:manage) or approve, reject (config:approve). */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const action = req.query.action;
  if (typeof action !== "string" || !(DRAFT_ACTIONS as readonly string[]).includes(action)) {
    res.status(404).json({ code: "NOT_FOUND" });
    return;
  }
  const access = await requireConfigAccess(req, res, actionPermission(action as DraftAction), "POST", `draft.${action}`);
  if (!access) return;
  const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const revision = configRevision(body.revision);
  if (!isConfigUuid(req.query.id) || revision === null) {
    res.status(400).json({ code: "VALIDATION", message: "A draft and its revision are required" });
    return;
  }
  if (action === "edit" && !configValueShape(body.value)) {
    res.status(400).json({ code: "VALIDATION", message: "A value is required" });
    return;
  }
  const justification = configText(body.justification);
  if (action === "reject" && !justification) {
    res.status(400).json({ code: "JUSTIFICATION_REQUIRED", message: "A reason is required to reject a draft" });
    return;
  }
  const result = await actOnDraft(req, access, req.query.id, action as DraftAction, {
    revision, value: body.value, note: configText(body.note), justification,
  });
  res.status(result.status).json(result.body);
}
