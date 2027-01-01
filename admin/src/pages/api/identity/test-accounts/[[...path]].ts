import type { NextApiRequest, NextApiResponse } from "next";
import { testAccountRequest } from "../../../../lib/test-accounts";

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  return testAccountRequest(req, res);
}
