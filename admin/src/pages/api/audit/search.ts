import type { NextApiRequest, NextApiResponse } from "next";
import { auditFilterNames, parseAuditSearch, searchAudit } from "../../../lib/audit-search";
import { actorNames } from "../../../lib/config-admin";
import { clientIp } from "../../../lib/http";
import { requirePartiesAccess, writePartiesAccessAudit } from "../../../lib/parties-http";
import { PartiesValidationError } from "../../../lib/parties-query";

const ACTION = "admin.audit.search";
const SUBJECT = "audit_record";

/** A few filters and a text of at most 200 characters. */
export const config = { api: { bodyParser: { sizeLimit: "4kb" } } };

/**
 * Search in the Admin Panel's own audit records (D-071). The read is recorded before anything is shown
 * (D-117). The search comes in the body, so that what is searched for stands in no address or access log.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const access = await requirePartiesAccess(req, res, "audit:view", { action: ACTION, partyType: SUBJECT, method: "POST" });
  if (!access) return;
  try {
    const body: unknown = req.body || {};
    if (typeof body !== "object" || Array.isArray(body)) throw new PartiesValidationError("A JSON object is expected");
    const search = parseAuditSearch(body as Record<string, unknown>);
    const page = await searchAudit(search);
    const actors = await actorNames(page.items.map((item) => item.actorId));
    await writePartiesAccessAudit({
      actorId: access.actorId,
      action: ACTION,
      permission: "audit:view",
      partyType: SUBJECT,
      ipAddress: clientIp(req),
      filterNames: auditFilterNames(search),
      resultCount: page.items.length,
    });
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({ ...page, actors });
  } catch (err) {
    if (err instanceof PartiesValidationError) {
      res.status(400).json({ code: err.code, message: err.message });
      return;
    }
    res.status(503).json({ code: "AUDIT_READ_UNAVAILABLE", message: "Audit records cannot be read or the read cannot be recorded" });
  }
}
