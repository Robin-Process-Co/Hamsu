import type { NextApiRequest, NextApiResponse } from "next";
import { approvesAlone } from "./approval-mode";
import { chosenFields, holds, keyedIdentityRequest } from "./keyed-identity-request";
import { firstQueryValue, isUuid } from "./parties-query";
import { LEGAL_TEXT_MANAGE, LEGAL_TEXT_PUBLISH, LEGAL_TEXT_VIEW } from "./permission-registry";

type Operation = { action: string; permission: string; query?: readonly string[]; fields?: readonly string[] };

/** What the browser may ask for. The rest of a request is not passed on; identity-service checks the values. */
const OPERATIONS: Record<string, Operation> = {
  "GET ": { action: "admin.legal.list", permission: LEGAL_TEXT_VIEW },
  "GET versions": { action: "admin.legal.versions", permission: LEGAL_TEXT_VIEW, query: ["kind"] },
  "GET text": { action: "admin.legal.text", permission: LEGAL_TEXT_VIEW, query: ["kind", "version"] },
  "GET acceptance-report": { action: "admin.legal.report", permission: LEGAL_TEXT_VIEW },
  "GET drafts": { action: "admin.legal.draft", permission: LEGAL_TEXT_VIEW, query: ["revision"] },
  "POST save": {
    action: "admin.legal.save", permission: LEGAL_TEXT_MANAGE, fields: ["kind", "draftId", "baseRevision", "content", "validFrom", "requiresAcceptance", "changeNote"],
  },
  "POST submit": { action: "admin.legal.submit", permission: LEGAL_TEXT_MANAGE, fields: ["draftId", "revision"] },
  "POST return": { action: "admin.legal.return", permission: LEGAL_TEXT_PUBLISH, fields: ["draftId", "revision", "reason"] },
  "POST publish": {
    action: "admin.legal.publish", permission: LEGAL_TEXT_PUBLISH, fields: ["draftId", "revision", "approvalReference", "legalReviewReference"],
  },
  "POST end-test-texts": { action: "admin.legal.end_test_texts", permission: LEGAL_TEXT_PUBLISH, fields: ["reason"] },
};

/** Admin route of the legal documents (D-347). Who may publish which draft is decided by identity-service. */
export async function legalDocumentRequest(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  const parts = ([] as string[]).concat(req.query.path ?? []);
  const draftId = req.method === "GET" && parts.length === 2 && parts[0] === "drafts" && isUuid(parts[1]) ? parts[1] : null;
  const name = `${req.method} ${draftId ? "drafts" : parts.join("/")}`;
  const operation = Object.prototype.hasOwnProperty.call(OPERATIONS, name) ? OPERATIONS[name] : null;
  if (!operation || (name === "GET drafts" && !draftId)) {
    res.status(404).json({ code: "NOT_FOUND", message: "This operation does not exist" });
    return;
  }
  const body = operation.fields ? chosenFields(req.body, operation.fields) : undefined;
  const asked = new URLSearchParams();
  for (const key of operation.query ?? []) {
    const value = firstQueryValue(req.query[key]);
    if (value) asked.set(key, value);
  }
  await keyedIdentityRequest(req, res, {
    action: operation.action, permissions: [operation.permission], body,
    target: draftId ?? (typeof body?.draftId === "string" && isUuid(body.draftId) ? body.draftId : "legal_document"),
    path: ["legal-documents", ...(draftId ? ["drafts", draftId] : parts)].join("/") + (asked.size > 0 ? `?${asked}` : ""),
    detail: {
      ...(typeof body?.kind === "string" ? { kind: body.kind.slice(0, 40) } : {}), ...(typeof body?.revision === "number" ? { revision: body.revision } : {}),
    },
    unavailable: "The legal documents are unavailable. Nothing was changed.",
    extend: name !== "GET " ? undefined : async (session) => {
      const [mayWrite, mayPublish] = await Promise.all([LEGAL_TEXT_MANAGE, LEGAL_TEXT_PUBLISH].map((key) => holds(session, key)));
      return { mayWrite, mayPublish, approvesAlone: mayPublish && (await approvesAlone(session, "legal_text")) };
    },
  });
}
