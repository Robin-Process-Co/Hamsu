import type { NextApiRequest, NextApiResponse } from "next";
import { handleReasonTexts } from "../../../../lib/invoice-settings-api";

/** The entered texts of the rejection reasons (Decision D-363). Singleton Super Admin only. */
export default function handler(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  return handleReasonTexts(req, res);
}
