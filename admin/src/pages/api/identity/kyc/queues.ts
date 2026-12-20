import type { NextApiRequest, NextApiResponse } from "next";
import { clientIp } from "../../../../lib/http";
import { listKycQueue, requireKycCapability, writeKycAudit } from "../../../../lib/kyc-review";
import { sendPartiesError } from "../../../../lib/parties-http";

/** D-144 §3.2.2 verification queues. Read-only; reviewer capability re-checked per request. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const access = await requireKycCapability(req, res, "queueAccess", {
    action: "admin.kyc.queue.list",
    method: "GET",
  });
  if (!access) return;
  try {
    const page = await listKycQueue(req.query as Record<string, unknown>);
    await writeKycAudit({
      actorId: access.session.keycloakUserId,
      action: "admin.kyc.queue.list",
      status: "success",
      caseId: "verification_case",
      ipAddress: clientIp(req),
      detail: { resultCount: page.items.length },
    });
    res.status(200).json({ ...page, capabilities: access.capabilities });
  } catch (err) {
    sendPartiesError(res, err);
  }
}
