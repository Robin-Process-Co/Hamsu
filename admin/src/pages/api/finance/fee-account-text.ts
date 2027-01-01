import type { NextApiRequest, NextApiResponse } from "next";
import { handleFeeAccountText } from "../../../lib/invoice-settings-api";

/** The text that says where the platform fee is paid (Decision D-363). Singleton Super Admin only. */
export default function handler(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  return handleFeeAccountText(req, res);
}
