import type { NextApiRequest, NextApiResponse } from "next";
import { handlePaymentConfirmation } from "../../../../../lib/receipt-api";

/** Confirms that an invoice was paid in full (`payment:confirm`, D-005). */
export default function handler(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  return handlePaymentConfirmation(req, res);
}
