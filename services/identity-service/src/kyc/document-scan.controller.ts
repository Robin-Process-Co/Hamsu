import { Controller, Get, Req } from "@nestjs/common";
import { ApiBearerAuth, ApiForbiddenResponse, ApiHeader, ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from "@nestjs/swagger";
import type { Request } from "express";
import { authorizeKeyedCommand } from "../admin-command";
import { documentScanStatus } from "./identity-documents";

/** What the Admin Panel shows of the malware scan of identity files (D-206). Internal only: not a public or Kong route. */
@ApiTags("identity-document-scan")
@ApiBearerAuth("kycCommand")
@ApiHeader({ name: "x-admin-operator-token", required: true, description: "Operator token from the Admin backend (D-161)" })
@ApiHeader({ name: "x-admin-permission", required: true })
@Controller("internal/identity/document-scan")
export class DocumentScanController {
  @Get("status")
  @ApiOperation({
    summary: "Condition of the malware scanner and the number of files in each state",
    description: "Needs system_monitoring:view, which the Admin backend checks before the call. Counts and times only: no file, name, case or account.",
  })
  @ApiOkResponse({
    schema: {
      type: "object",
      properties: {
        checkedAt: { type: "string", format: "date-time" },
        accepting: { type: "boolean", description: "Whether files are accepted: the store and the scanner are configured." },
        scanner: {
          type: "object",
          properties: {
            condition: { type: "string", enum: ["not_configured", "unreachable", "outdated", "ready"] },
            engine: { type: "string", nullable: true },
            signatureVersion: { type: "integer", nullable: true },
            signaturesAt: { type: "string", format: "date-time", nullable: true },
            maxSignatureAgeHours: { type: "number", nullable: true },
          },
        },
        files: {
          type: "object",
          properties: { pending: { type: "integer" }, failed: { type: "integer" }, clean: { type: "integer" }, infected: { type: "integer" } },
        },
        oldestWaitingAt: { type: "string", format: "date-time", nullable: true },
      },
    },
  })
  @ApiUnauthorizedResponse({ description: "COMMAND_AUTH_REQUIRED" })
  @ApiForbiddenResponse({ description: "PERMISSION_KEY_NOT_APPROVED" })
  async status(@Req() req: Request) {
    await authorizeKeyedCommand(req.headers, "documents.scan_status", "read");
    return documentScanStatus();
  }
}
