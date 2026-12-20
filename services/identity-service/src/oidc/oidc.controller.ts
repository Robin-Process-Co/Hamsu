import { Controller, Get, Headers, Post, Query, Res } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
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
  session(
    @Headers("cookie") cookie?: string,
    @Headers("x-hamsu-activity") activity?: string,
  ) {
    return this.oidc.currentSession(cookie, activity === "1");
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
