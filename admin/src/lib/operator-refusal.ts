import { logoutSession, type AdminSession } from "./admin-auth-service";
import { forgetOperatorTokens } from "./operator-token";

/** Answer of a command whose operator token was refused. Nothing was sent to the service. */
export const OPERATOR_REFUSED_BODY = {
  code: "OPERATOR_TOKEN_INVALID",
  message: "The operator session is no longer valid. Nothing was changed.",
} as const;

/**
 * The identity provider no longer lets this operator act (suspended, disabled, signed out
 * elsewhere). The Admin session ends with it (Decision D-161); the caller answers 401.
 */
export async function endRefusedOperatorSession(session: AdminSession): Promise<void> {
  forgetOperatorTokens(session.sessionId);
  await logoutSession(session);
}
