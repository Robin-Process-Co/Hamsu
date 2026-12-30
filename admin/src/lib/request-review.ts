import type { NextApiRequest, NextApiResponse } from "next";
import { firstQueryValue, isUuid } from "./parties-query";
import { superAdminRequest } from "./super-admin-request";

type Review = {
  /** The path below `/internal/identity/`. */
  path: string;
  /** Beginning of the audit action, without the dot. */
  action: string;
  target: string;
  /** Each step with the only fields that it passes on. */
  steps: Record<string, readonly string[]>;
};

/**
 * Requests that people sent and the Super Admin decides: `GET` list (`?state=closed`), `GET <id>`, `POST <id>/<step>`.
 * What is written goes to identity-service and not into the audit record.
 */
export const requestReview = ({ path, action, target, steps }: Review) => async (req: NextApiRequest, res: NextApiResponse): Promise<void> => {
  const [id, step, ...rest] = ([] as string[]).concat(req.query.path ?? []);
  const fields = step !== undefined && Object.prototype.hasOwnProperty.call(steps, step) ? steps[step] : null;
  const known = req.method === "GET" ? step === undefined : req.method === "POST" && fields !== null;
  if (!known || rest.length > 0 || (id !== undefined && !isUuid(id))) {
    res.status(404).json({ code: "NOT_FOUND", message: "This operation does not exist" });
    return;
  }
  const given = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const closed = !id && firstQueryValue(req.query.state) === "closed";
  await superAdminRequest(req, res, {
    action: `${action}.${fields ? step : id ? "view" : "list"}`,
    target: id ?? target,
    path: `${path}${id ? `/${id}` : ""}${fields ? `/${step}` : ""}${closed ? "?state=closed" : ""}`,
    body: fields ? Object.fromEntries(fields.map((name) => [name, given[name]])) : undefined,
    unavailable: "The requests are unavailable. Nothing was changed.",
  });
};
