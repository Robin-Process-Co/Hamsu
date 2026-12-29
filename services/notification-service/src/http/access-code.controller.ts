import { Body, Controller, Headers, HttpCode, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiBody, ApiOperation, ApiTags } from "@nestjs/swagger";
import { sendAccessCode } from "../delivery/access-code";
import { requireAccessCodeCaller } from "./service-caller";

/** Internal network only: Kong has no route. identity-service is the only caller. */
@ApiTags("internal-sms")
@ApiBearerAuth()
@Controller("internal/v1/sms")
export class AccessCodeController {
  @Post("access-code")
  @HttpCode(200)
  @ApiOperation({ summary: "Send one mobile access code; repeating a message_key sends nothing" })
  @ApiBody({
    schema: {
      type: "object",
      required: ["message_key", "recipient", "code"],
      properties: {
        message_key: { type: "string", format: "uuid" },
        recipient: { type: "string", pattern: "^09\\d{9}$" },
        code: { type: "string", pattern: "^\\d{4,8}$", writeOnly: true },
      },
    },
  })
  async send(@Headers("authorization") authorization: string | undefined, @Body() body: Record<string, unknown>) {
    await requireAccessCodeCaller(authorization);
    return sendAccessCode(body);
  }

  @Post("result-confirmation-code")
  @HttpCode(200)
  @ApiOperation({ summary: "Send one code that confirms an announced result (D-291); off unless switched on" })
  @ApiBody({
    schema: {
      type: "object",
      required: ["message_key", "recipient", "code"],
      properties: {
        message_key: { type: "string", format: "uuid" },
        recipient: { type: "string", pattern: "^09\\d{9}$" },
        code: { type: "string", pattern: "^\\d{6}$", writeOnly: true },
      },
    },
  })
  async sendResultConfirmation(@Headers("authorization") authorization: string | undefined, @Body() body: Record<string, unknown>) {
    await requireAccessCodeCaller(authorization);
    return sendAccessCode(body, undefined, "result_confirmation");
  }
}
