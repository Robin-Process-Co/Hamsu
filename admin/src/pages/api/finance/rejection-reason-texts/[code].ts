import type { NextApiRequest, NextApiResponse } from "next";
import { handleReasonText } from "../../../../lib/invoice-settings-api";

/** Enters the text of one rejection reason (Decision D-363). Singleton Super Admin only. */
export default function handler(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  return handleReasonText(req, res);
}
