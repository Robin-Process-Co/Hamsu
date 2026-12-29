import type { NextApiRequest, NextApiResponse } from "next";
import { handleReleaseCause } from "../../../../../lib/release-cause-api";

/** Records the cause of a release. Singleton Super Admin only (Decision D-281). */
export default function handler(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  return handleReleaseCause(req, res);
}
