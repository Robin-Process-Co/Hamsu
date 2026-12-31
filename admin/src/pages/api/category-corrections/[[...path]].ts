import type { NextApiRequest, NextApiResponse } from "next";
import { categoryCorrection } from "../../../lib/category-corrections";

/** Requests to correct the category of an account (D-348). Super Admin only. */
export default function handler(req: NextApiRequest, res: NextApiResponse) {
  return categoryCorrection(req, res);
}
