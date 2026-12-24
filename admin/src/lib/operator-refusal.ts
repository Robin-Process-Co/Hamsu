import type { NextApiResponse } from "next";
import { logoutSession, operatorStanding, type AdminSession } from "./admin-auth-service";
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

/**
 * For a write the panel makes itself (grants, provider settings). True when the answer was sent
 * because the identity provider refused the operator or could not confirm the account.
 */
export async function refuseUnconfirmedOperator(session: AdminSession, res: NextApiResponse): Promise<boolean> {
  const standing = await operatorStanding(session);
  if (standing === "confirmed") return false;
  if (standing === "refused") {
    await endRefusedOperatorSession(session);
    res.status(401).json(OPERATOR_REFUSED_BODY);
  } else {
    res.status(503).json({
      code: "IDENTITY_UNAVAILABLE",
      message: "سامانهٔ هویت پاسخ نداد و حساب شما تأیید نشد. درخواست اجرا نشد.",
    });
  }
  return true;
}
