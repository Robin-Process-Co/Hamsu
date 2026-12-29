import type { NextApiRequest, NextApiResponse } from "next";
import { handleReleasedAllocations } from "../../../../lib/release-cause-api";

/** Lists released allocations. Singleton Super Admin only (Decision D-281). */
export default function handler(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  return handleReleasedAllocations(req, res);
}
