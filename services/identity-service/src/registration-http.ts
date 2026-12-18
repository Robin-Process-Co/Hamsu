import type { Request, Response } from "express";
import type { SetRegistrationPasswordDto, VerifyRegistrationEmailOtpDto } from "./dto/registration.dto";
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
export function setRegistrationPasswordFromHttp(
  registration: RegistrationService,
  body: SetRegistrationPasswordDto,
  req: Request,
) {
  return registration.setPassword({
    registrationRequestId: body.registrationRequestId,
    password: body.password,
    continuationToken: readContinuationCookie(req.headers.cookie),
  });
}

export function readRegistrationContinuationFromHttp(req: Request, requestId?: string) {
  return resolveRegistrationContinuation({
    token: readContinuationCookie(req.headers.cookie),
    requestId: requestId ?? null,
  });
}
