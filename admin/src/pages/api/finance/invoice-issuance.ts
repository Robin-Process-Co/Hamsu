import type { NextApiRequest, NextApiResponse } from "next";
import { handleInvoiceIssuance } from "../../../lib/invoice-settings-api";

/** State and switch of invoice issuance (Decision D-205). Singleton Super Admin only. */
export default function handler(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  return handleInvoiceIssuance(req, res);
}
