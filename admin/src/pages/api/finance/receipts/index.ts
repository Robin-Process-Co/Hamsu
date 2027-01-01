import type { NextApiRequest, NextApiResponse } from "next";
import { handleReceiptQueue } from "../../../../lib/receipt-api";

/** Receipts of payers in one review status (`invoice:view`). */
export default function handler(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  return handleReceiptQueue(req, res);
}
