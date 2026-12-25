import type { NextApiRequest, NextApiResponse } from "next";
import { logoutSession } from "../../../../lib/admin-auth-service";
import { requireExplicitPermission } from "../../../../lib/admin-permission-gate";
import { CommandOutcomeUnknown, OUTCOME_UNKNOWN_BODY } from "../../../../lib/command-delivery";
import { communicationsRoute, dispatchCommunicationsCommand } from "../../../../lib/communications-command";
import { adminMutationOriginAllowed, requireSession } from "../../../../lib/http";
import { forgetOperatorTokens, OperatorTokenRefused } from "../../../../lib/operator-token";

/** Active session, same origin for writes, and the route's key granted to this operator now. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const path = ([] as string[]).concat(req.query.path ?? []).join("/");
  const route = communicationsRoute(req.method, path);
  if (!route) return res.status(404).json({ code: "NOT_FOUND" });
  const session = await requireSession(req);
  if (!session) return res.status(401).json({ code: "UNAUTHORIZED", message: "Admin session required" });
  if (session.state !== "active") return res.status(403).json({ code: "SETUP_INCOMPLETE", message: "Complete Admin setup first" });
  if (route.changes && !adminMutationOriginAllowed(req)) {
    return res.status(403).json({ code: "FORBIDDEN", message: "Cross-origin request rejected" });
  }
  const gate = await requireExplicitPermission(session, route.permission);
  if (!gate.ok) return res.status(gate.status).json({ code: gate.code, message: gate.message });
  try {
    const answer = await dispatchCommunicationsCommand({ route, path, query: req.query, body: req.body, session });
    return res.status(answer.status).json(answer.body ?? {});
  } catch (err) {
    if (err instanceof OperatorTokenRefused) {
      // The identity provider no longer lets this operator act.
      forgetOperatorTokens(session.sessionId);
      await logoutSession(session);
      return res.status(401).json({ code: "OPERATOR_TOKEN_INVALID", message: "The operator session is no longer valid. Nothing was changed." });
    }
    if (err instanceof CommandOutcomeUnknown) return res.status(504).json(OUTCOME_UNKNOWN_BODY);
    // Nothing reached the service: no token, or no connection.
    return res.status(503).json({ code: "COMMUNICATIONS_COMMAND_UNAVAILABLE", message: "The service is unavailable. Nothing was changed." });
  }
}
