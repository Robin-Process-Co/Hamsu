import type { NextApiRequest, NextApiResponse } from "next";
import { handleDeadLetterConfirm } from "../../../../../../lib/dead-letters-api";

/** Confirms one replay request. Singleton Super Admin only. */
export default function handler(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  return handleDeadLetterConfirm(req, res);
}
