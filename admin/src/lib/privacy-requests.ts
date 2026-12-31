import type { NextApiRequest, NextApiResponse } from "next";
import { firstQueryValue, isUuid } from "./parties-query";
import { superAdminRequest } from "./super-admin-request";

const STEPS: Record<string, { action: string; fields: readonly string[] }> = {
  take: { action: "admin.privacy.take", fields: [] },
  answer: { action: "admin.privacy.answer", fields: ["answer", "authorityCheck"] },
  decline: { action: "admin.privacy.decline", fields: ["answer"] },
};

/**
 * Requests of people about their own data (D-350): `GET` list (`?state=closed`), `GET <id>`, `POST <id>/take|answer|decline`.
 * The Super Admin only. What is written goes to identity-service and not into the audit record.
 */
export async function privacyRequest(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  const [id, step, ...rest] = ([] as string[]).concat(req.query.path ?? []);
  const move = step !== undefined && Object.prototype.hasOwnProperty.call(STEPS, step) ? STEPS[step] : null;
  const known = req.method === "GET" ? step === undefined : req.method === "POST" && move !== null;
  if (!known || rest.length > 0 || (id !== undefined && !isUuid(id))) {
    res.status(404).json({ code: "NOT_FOUND", message: "This operation does not exist" });
    return;
  }
  const given = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const closed = !id && firstQueryValue(req.query.state) === "closed";
  await superAdminRequest(req, res, {
    action: move?.action ?? (id ? "admin.privacy.view" : "admin.privacy.list"),
    target: id ?? "privacy_request",
    path: `privacy-requests${id ? `/${id}` : ""}${move ? `/${step}` : ""}${closed ? "?state=closed" : ""}`,
    body: move ? Object.fromEntries(move.fields.map((name) => [name, given[name]])) : undefined,
    unavailable: "The requests are unavailable. Nothing was changed.",
  });
}
