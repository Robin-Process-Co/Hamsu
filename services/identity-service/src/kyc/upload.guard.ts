import {
  BadRequestException, CanActivate, ExecutionContext, Injectable, ServiceUnavailableException, UnauthorizedException,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { assertBrowserMutation } from "../oidc/browser-session";
import { isTrustedSecureChannel } from "../oidc/edge-trust";
import { SECURE_PASSWORD_CHANNEL_HEADER } from "../secure-password-channel";
import { SessionService } from "../session.service";
import { requireIdentityDocumentPipeline } from "./identity-documents";

type Upload = Request & { uploadingAccountId?: string };

/** Who may send a file at all. A guard runs before the file is read into memory; the route checks again. */
@Injectable()
export class SignedInUploadGuard implements CanActivate {
  constructor(private readonly sessions: SessionService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Upload>();
    const { headers } = request;
    if (!isTrustedSecureChannel(headers[SECURE_PASSWORD_CHANNEL_HEADER], headers["x-hamsu-edge-auth"])) {
      throw new BadRequestException({ code: "SECURE_CHANNEL_REQUIRED", message: "An upload requires a secure connection" });
    }
    const csrf = headers["x-hamsu-csrf"];
    const session = await this.sessions.loadActiveSession(assertBrowserMutation({
      cookieHeader: headers.cookie, csrfHeader: Array.isArray(csrf) ? undefined : csrf, origin: headers.origin, referer: headers.referer,
    }));
    if (!session) throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Session invalid" });
    request.uploadingAccountId = session.userAccountId;
    return true;
  }
}

/** Technical determination (D-182): how many identity files one process holds in memory at once. */
export const IDENTITY_UPLOADS_AT_ONCE = 4;
const uploading = new Set<string>();

/** After `SignedInUploadGuard`: one file per account and a few in all, and none while files are not accepted. */
@Injectable()
export class IdentityFileSlotGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const http = context.switchToHttp();
    const request = http.getRequest<Upload>();
    const response = http.getResponse<Response>();
    const account = request.uploadingAccountId;
    if (!account) throw new Error("the account of the upload was not checked");
    requireIdentityDocumentPipeline();
    // The sender may have gone while the session was looked up. 'close' has passed then, and nothing would give the place back.
    const gone = response.destroyed || request.socket.destroyed;
    if (gone || uploading.has(account) || uploading.size >= IDENTITY_UPLOADS_AT_ONCE) {
      throw new ServiceUnavailableException({ code: "UPLOAD_BUSY", message: "Another file is being received. Try again in a moment. Nothing was changed." });
    }
    uploading.add(account);
    // Also when the sender goes away in the middle of the file.
    response.once("close", () => uploading.delete(account));
    return true;
  }
}
