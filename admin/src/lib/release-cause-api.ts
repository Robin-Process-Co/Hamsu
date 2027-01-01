import type { NextApiRequest, NextApiResponse } from "next";
import { dispatchFinanceCommand } from "./finance-command-client";
import { forwardForSuperAdmin, requireSuperAdmin } from "./finance-super-admin";
import { isMarketUuid, marketObject } from "./market-admin-policy";
import { RELEASE_CAUSES } from "./release-cause";

/** Released allocations and the cause of a release (Decision D-281). The Super Admin only (`finance-super-admin.ts`). */
const LIST = "admin.finance.released_allocations.list";
const RECORD = "admin.finance.release_cause.record";

export async function handleReleasedAllocations(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  const session = await requireSuperAdmin(req, res, LIST, "GET", "released-allocations");
  if (!session) return;
  const { after, includeSettled, earlierRuleOnly } = req.query;
  if (after !== undefined && !isMarketUuid(after)) {
    res.status(400).json({ code: "VALIDATION", message: "after must be a UUID" });
    return;
  }
  const params = new URLSearchParams();
  if (includeSettled === "true") params.set("includeSettled", "true");
  if (earlierRuleOnly === "true") params.set("earlierRuleOnly", "true");
  if (after) params.set("after", after);
  const query = params.toString();
  await forwardForSuperAdmin(req, res, session, {
    command: null, target: "released-allocations",
    call: (requestId) => dispatchFinanceCommand({ method: "GET", path: `/released-allocations${query ? `?${query}` : ""}`, session, requestId }),
  });
}

export async function handleReleaseCause(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  const id = isMarketUuid(req.query.allocationId) ? req.query.allocationId.toLowerCase() : null;
  const session = await requireSuperAdmin(req, res, RECORD, "POST", id ?? "released-allocations");
  if (!session) return;
  const body = marketObject(req.body);
  if (!id || !body) {
    res.status(400).json({ code: "VALIDATION", message: "An allocation id and a JSON body are required" });
    return;
  }
  // Only the documented fields; the service checks their content and answers with its own codes.
  const { cause, reason, evidenceReference, expectedCauseId } = body;
  await forwardForSuperAdmin(req, res, session, {
    command: RECORD, target: id,
    // The reason and the evidence stand in the service's own record, not twice.
    detail: { cause: (RELEASE_CAUSES as readonly unknown[]).includes(cause) ? cause : "invalid" },
    call: (requestId) => dispatchFinanceCommand({ method: "POST", path: `/released-allocations/${id}/cause`, session, body: { cause, reason, evidenceReference, expectedCauseId }, requestId }),
  });
}
