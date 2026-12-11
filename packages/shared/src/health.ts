import {
  Controller,
  DynamicModule,
  Get,
  Inject,
  Module,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiServiceUnavailableResponse, ApiTags } from "@nestjs/swagger";

export type ReadinessCheck = () => Promise<boolean> | boolean;

export const SERVICE_NAME = "HAMSU_SERVICE_NAME";
export const READINESS_CHECKS = "HAMSU_READINESS_CHECKS";

@ApiTags("ops")
@Controller()
export class HealthController {
  constructor(
    @Inject(SERVICE_NAME) private readonly serviceName: string,
    @Inject(READINESS_CHECKS) private readonly readinessChecks: ReadinessCheck[],
  ) {}

  @Get("/health")
  @ApiOperation({
    summary: "Liveness probe",
    description: "TLS-served health check (architecture.md §9.3 / Decision D-067).",
  })
  @ApiOkResponse({
    description: "Process is alive",
    schema: {
      type: "object",
      required: ["status", "service", "timestamp"],
      properties: {
        status: { type: "string", example: "ok" },
        service: { type: "string" },
        timestamp: { type: "string", format: "date-time" },
      },
    },
  })
  health() {
    return {
      status: "ok",
      service: this.serviceName,
      timestamp: new Date().toISOString(),
    };
  }

  @Get("/ready")
  @ApiOperation({
    summary: "Readiness probe",
    description:
      "Returns ready when configured dependency checks pass; otherwise 503 (architecture.md §9.3).",
  })
  @ApiOkResponse({
    description: "Dependencies ready",
    schema: {
      type: "object",
      required: ["status", "service", "timestamp"],
      properties: {
        status: { type: "string", example: "ready" },
        service: { type: "string" },
        timestamp: { type: "string", format: "date-time" },
      },
    },
  })
  @ApiServiceUnavailableResponse({
    description: "One or more readiness checks failed",
    schema: {
      type: "object",
      properties: {
        status: { type: "string", example: "not_ready" },
        service: { type: "string" },
      },
    },
  })
  async ready() {
    const results = await Promise.all(
      this.readinessChecks.map(async (check) => {
        try {
          return Boolean(await check());
        } catch {
          return false;
        }
      }),
    );
    if (results.some((ok) => !ok)) {
      throw new ServiceUnavailableException({
        status: "not_ready",
        service: this.serviceName,
      });
    }
    return {
      status: "ready",
      service: this.serviceName,
      timestamp: new Date().toISOString(),
    };
  }
}

@Module({})
export class HealthModule {
  static forRoot(
    serviceName: string,
    readinessChecks: ReadinessCheck[] = [],
  ): DynamicModule {
    return {
      module: HealthModule,
      controllers: [HealthController],
      providers: [
        { provide: SERVICE_NAME, useValue: serviceName },
        { provide: READINESS_CHECKS, useValue: readinessChecks },
      ],
    };
  }
}
