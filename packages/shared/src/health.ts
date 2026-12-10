import {
  Controller,
  DynamicModule,
  Get,
  Inject,
  Module,
  ServiceUnavailableException,
} from "@nestjs/common";

export type ReadinessCheck = () => Promise<boolean> | boolean;

export const SERVICE_NAME = "HAMSU_SERVICE_NAME";
export const READINESS_CHECKS = "HAMSU_READINESS_CHECKS";

@Controller()
export class HealthController {
  constructor(
    @Inject(SERVICE_NAME) private readonly serviceName: string,
    @Inject(READINESS_CHECKS) private readonly readinessChecks: ReadinessCheck[],
  ) {}

  @Get("/health")
  health() {
    return {
      status: "ok",
      service: this.serviceName,
      timestamp: new Date().toISOString(),
    };
  }

  @Get("/ready")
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
