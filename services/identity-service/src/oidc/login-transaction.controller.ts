import { Body, Controller, Headers, Param, Post } from "@nestjs/common";
import { LoginTransactionService } from "./login-transaction.service";

/**
 * Called by the Keycloak authenticator. Not published through Kong.
 * The in-progress user session is not accepted as authentication.
 */
@Controller("internal/v1/login-transactions")
export class LoginTransactionController {
  constructor(private readonly transactions: LoginTransactionService) {}

  @Post(":id/otp")
  send(
    @Param("id") id: string,
    @Headers("x-hamsu-login-transaction") credential: string | undefined,
    @Body() body: { email?: string },
  ) {
    this.transactions.assertService(credential);
    return this.transactions.send(id, body.email || "");
  }

  @Post(":id/otp/verify")
  verify(
    @Param("id") id: string,
    @Headers("x-hamsu-login-transaction") credential: string | undefined,
    @Body() body: { code?: string },
  ) {
    this.transactions.assertService(credential);
    return this.transactions.verify(id, body.code || "");
  }
}
