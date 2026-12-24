import { Controller, Get } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { operationalStatus } from "../ops/status";

/** Internal network only: Kong has no route, and the answer is states and counts. */
@ApiTags("operations")
@Controller("internal/v1/ops")
export class OpsController {
  @Get("status")
  @ApiOperation({ summary: "Worker, consumer and backlog state for the independent monitor" })
  status() {
    return operationalStatus();
  }
}
