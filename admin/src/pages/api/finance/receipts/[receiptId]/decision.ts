import type { NextApiRequest, NextApiResponse } from "next";
import { handleReceiptReview } from "../../../../../lib/receipt-api";

/** One step of the review of a receipt (`payment:confirm`). */
export default function handler(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  return handleReceiptReview(req, res);
}
