import type { NextApiRequest, NextApiResponse } from "next";
import { approvalModeRequest } from "../../../../lib/approval-mode";

/** One or two people for an approval (D-352). Super Admin only. */
export default function handler(req: NextApiRequest, res: NextApiResponse) {
  return approvalModeRequest(req, res);
}
