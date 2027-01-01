import type { NextApiRequest, NextApiResponse } from "next";
import { evidencePolicyRequest } from "../../../../lib/evidence-policies";

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  return evidencePolicyRequest(req, res);
}
