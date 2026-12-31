import type { NextApiRequest, NextApiResponse } from "next";
import { firstQueryValue, isUuid } from "./parties-query";
import { superAdminRequest } from "./super-admin-request";

type Review = {
  /** The path below `/internal/identity/`. */
  path: string;
  /** Audit actions of the two reads, written out so that each has its label. */
  list: string;
  view: string;
  target: string;
  /** Each step with its audit action and the only fields that it passes on. */
  steps: Record<string, { action: string; fields: readonly string[] }>;
};

/**
 * Requests that people sent and the Super Admin decides: `GET` list (`?state=closed`), `GET <id>`, `POST <id>/<step>`.
 * What is written goes to identity-service and not into the audit record.
 */
export const requestReview = ({ path, list, view, target, steps }: Review) => async (req: NextApiRequest, res: NextApiResponse): Promise<void> => {
  const [id, step, ...rest] = ([] as string[]).concat(req.query.path ?? []);
  const move = step !== undefined && Object.prototype.hasOwnProperty.call(steps, step) ? steps[step] : null;
  const known = req.method === "GET" ? step === undefined : req.method === "POST" && move !== null;
  if (!known || rest.length > 0 || (id !== undefined && !isUuid(id))) {
    res.status(404).json({ code: "NOT_FOUND", message: "This operation does not exist" });
    return;
  }
  const given = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const closed = !id && firstQueryValue(req.query.state) === "closed";
  await superAdminRequest(req, res, {
    action: move?.action ?? (id ? view : list),
    target: id ?? target,
    path: `${path}${id ? `/${id}` : ""}${move ? `/${step}` : ""}${closed ? "?state=closed" : ""}`,
    body: move ? Object.fromEntries(move.fields.map((name) => [name, given[name]])) : undefined,
    unavailable: "The requests are unavailable. Nothing was changed.",
  });
};
