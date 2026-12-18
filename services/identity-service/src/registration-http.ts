import type { Request, Response } from "express";
import type { SetRegistrationPasswordDto, VerifyRegistrationEmailOtpDto } from "./dto/registration.dto";
import { writeSessionCookies } from "./oidc/cookies";
import {
  isSecureRegistrationTransport,
  readContinuationCookie,
  resolveRegistrationContinuation,
  serializeContinuationCookie,
} from "./registration-continuation";
import type { RegistrationService } from "./registration.service";

function secureHeader(req: Request): string | string[] | undefined {
  return req.headers["x-hamsu-registration-secure"];
}

/** Verifies the OTP and sets the continuation cookie only on the secure registration channel. */
export async function verifyRegistrationFromHttp(
  registration: RegistrationService,
  body: VerifyRegistrationEmailOtpDto,
  req: Request,
  res: Response,
) {
  const result = await registration.verifyEmailOtp({
    registrationRequestId: body.registrationRequestId,
    code: body.code,
    secureTransport: isSecureRegistrationTransport(secureHeader(req)),
  });
  if (result.continuationToken) {
    res.setHeader("Set-Cookie", serializeContinuationCookie(result.continuationToken));
  }
  return {
    emailVerified: true as const,
    continuationIssued: Boolean(result.continuationToken),
  };
}

/** Password creation uses the cookie. The request id in the body is not authorization by itself. */
export async function setRegistrationPasswordFromHttp(
  registration: RegistrationService,
  body: SetRegistrationPasswordDto,
  req: Request,
  res: Response,
) {
  const result = await registration.setPassword({
    registrationRequestId: body.registrationRequestId,
    password: body.password,
    continuationToken: readContinuationCookie(req.headers.cookie),
  });
  if (result.sessionEstablished && "sessionId" in result) {
    writeSessionCookies(res, result.sessionId, result.absoluteExpiresAt ?? null);
  }
  return {
    sessionEstablished: result.sessionEstablished,
    accountReady: "accountReady" in result ? result.accountReady : undefined,
    loginPath: "loginPath" in result ? result.loginPath : undefined,
    userAccountId: "userAccountId" in result ? result.userAccountId : undefined,
    sessionId: "sessionId" in result ? result.sessionId : undefined,
    tokens: null,
  };
}

export function readRegistrationContinuationFromHttp(req: Request, requestId?: string) {
  return resolveRegistrationContinuation({
    token: readContinuationCookie(req.headers.cookie),
    requestId: requestId ?? null,
  });
}
