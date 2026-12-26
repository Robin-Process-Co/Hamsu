import type { NextApiRequest, NextApiResponse } from "next";
import { handleWithdrawPaymentConfirmation } from "../../../../lib/finance-corrections";

/** Withdraws an erroneous payment confirmation. Singleton Super Admin only (Decision D-168). */
export default function handler(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  return handleWithdrawPaymentConfirmation(req, res);
}
