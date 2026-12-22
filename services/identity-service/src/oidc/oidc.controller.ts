import { Controller, Get, Headers, HttpCode, Param, Post, Query, Res } from "@nestjs/common";
import {
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import type { Response } from "express";
import { csrfCookie } from "./cookies";
import { OidcBffService } from "./oidc-bff.service";

@ApiTags("auth")
@Controller("api/v1/auth")
export class OidcController {
  constructor(private readonly oidc: OidcBffService) {}

  @Get("oidc/start")
  @ApiOperation({ summary: "DRAFT: start Authorization Code + PKCE sign-in (D-136)" })
  async start(@Res() res: Response, @Query("ui_locales") uiLocales?: string): Promise<void> {
    const started = await this.oidc.start(uiLocales);
    res.setHeader("Set-Cookie", started.cookies);
    res.redirect(302, started.location);
  }

  @Get("oidc/callback")
  @ApiOperation({ summary: "DRAFT: single-use authorization code callback (D-136)" })
  async callback(
    @Res() res: Response,
    @Query("code") code?: string,
    @Query("state") state?: string,
    @Headers("cookie") cookie?: string,
  ): Promise<void> {
    const done = await this.oidc.callback({ code, state, cookieHeader: cookie });
    res.setHeader("Set-Cookie", done.cookies);
    res.redirect(302, done.location);
  }

  @Get("session")
  @ApiOperation({ summary: "DRAFT: current application session without tokens (D-136)" })
  @ApiOkResponse({ description: "Account identity and CSRF token. No access or refresh token." })
  async session(
    @Res({ passthrough: true }) res: Response,
    @Headers("cookie") cookie?: string,
    @Headers("x-hamsu-activity") activity?: string,
  ) {
    const current = await this.oidc.currentSession(cookie, activity === "1");
    // Re-issue the double-submit cookie so it always matches the returned token.
    // This migrates sessions that still hold a legacy v1 token (raw session id).
    const maxAge = Math.floor((Date.parse(current.absoluteExpiresAt) - Date.now()) / 1000);
    res.setHeader("Set-Cookie", [csrfCookie(current.csrfToken, maxAge)]);
    return current;
  }

  @Post("session/refresh")
  @ApiOperation({ summary: "DRAFT: server-side refresh. Does not extend idle (D-136)" })
  refresh(
    @Headers("cookie") cookie?: string,
    @Headers("x-hamsu-csrf") csrf?: string,
    @Headers("origin") origin?: string,
    @Headers("referer") referer?: string,
  ) {
    return this.oidc.refresh({ cookieHeader: cookie, csrfHeader: csrf, origin, referer });
  }

  @Get("sessions")
  @ApiOperation({ summary: "List the account's live sessions (§14.1). No tokens or session ids" })
  @ApiOkResponse({
    description:
      "sessions[]: handle (one-way, not a cookie), current, createdAt, lastActivityAt, idleExpiresAt, absoluteExpiresAt.",
  })
  @ApiUnauthorizedResponse({ description: "No live session" })
  @ApiServiceUnavailableResponse({ description: "Session store unavailable; nothing changed" })
  sessions(@Headers("cookie") cookie?: string) {
    return this.oidc.listSessions(cookie);
  }

  @Post("sessions/revoke-others")
  @HttpCode(200)
  @ApiOperation({ summary: "Revoke every other session of the account; this one stays (§14.1)" })
  @ApiOkResponse({ description: "{ revoked: number }" })
  @ApiUnauthorizedResponse({ description: "Origin, CSRF or session check failed" })
  revokeOthers(
    @Headers("cookie") cookie?: string,
    @Headers("x-hamsu-csrf") csrf?: string,
    @Headers("origin") origin?: string,
    @Headers("referer") referer?: string,
  ) {
    return this.oidc.revokeOtherSessions({ cookieHeader: cookie, csrfHeader: csrf, origin, referer });
  }

  @Post("sessions/:handle/revoke")
  @HttpCode(200)
  @ApiOperation({ summary: "Revoke one other session of the account by its handle (§14.1)" })
  @ApiOkResponse({ description: "{ revoked: true }" })
  @ApiConflictResponse({ description: "CURRENT_SESSION: the current session ends only through logout" })
  @ApiNotFoundResponse({ description: "No live session of this account has that handle" })
  @ApiUnauthorizedResponse({ description: "Origin, CSRF or session check failed" })
  revokeOne(
    @Param("handle") handle: string,
    @Headers("cookie") cookie?: string,
    @Headers("x-hamsu-csrf") csrf?: string,
    @Headers("origin") origin?: string,
    @Headers("referer") referer?: string,
  ) {
    return this.oidc.revokeSession({ cookieHeader: cookie, csrfHeader: csrf, origin, referer, handle });
  }

  @Post("logout")
  @ApiOperation({ summary: "DRAFT: revoke the application session and clear the cookie (D-136)" })
  async logout(
    @Res() res: Response,
    @Headers("cookie") cookie?: string,
    @Headers("x-hamsu-csrf") csrf?: string,
    @Headers("origin") origin?: string,
    @Headers("referer") referer?: string,
  ): Promise<void> {
    const cookies = await this.oidc.logout({
      cookieHeader: cookie,
      csrfHeader: csrf,
      origin,
      referer,
    });
    res.setHeader("Set-Cookie", cookies);
    res.status(200).json({ loggedOut: true });
  }
}
