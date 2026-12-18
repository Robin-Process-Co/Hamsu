import { Module, OnModuleInit } from "@nestjs/common";
import { HealthModule, logInfo } from "@hamsu/shared";
import { AuthController } from "./auth.controller";
import { RegisterController } from "./register.controller";
import { RegistrationController } from "./registration.controller";
import { SupportController } from "./support.controller";
import { KycCommandController } from "./kyc-command.controller";
import { VerificationController } from "./kyc/verification.controller";
import { AuthService } from "./auth.service";
import { RegistrationService } from "./registration.service";
import { RecoveryService } from "./recovery.service";
import { SupportService } from "./support.service";
import { VerificationStatusService } from "./verification-status.service";
import { KycService } from "./kyc/kyc.service";
import { EligibilityService } from "./kyc/eligibility.service";
import { FinnotechClient } from "./finnotech/finnotech.client";
import { KeycloakService } from "./keycloak.service";
import { SessionService } from "./session.service";
import { UniquenessService } from "./uniqueness.service";
import { OtpChallengeService } from "./otp/otp-challenge.service";
import { AdminBearerGuard } from "./admin-auth";
import { RegistrationEmailDeliveryCleanupService } from "./registration-email-delivery.cleanup";
import { applyIdentitySchemaBootstrap } from "./schema-bootstrap";
import { pingDb } from "./db";

@Module({
  imports: [HealthModule.forRoot("identity-service", [() => pingDb()])],
  controllers: [
    RegisterController,
    RegistrationController,
    AuthController,
    VerificationController,
    SupportController,
    KycCommandController,
  ],
  providers: [
    AuthService,
    RegistrationService,
    RecoveryService,
    SupportService,
    VerificationStatusService,
    KycService,
    EligibilityService,
    FinnotechClient,
    KeycloakService,
    SessionService,
    UniquenessService,
    OtpChallengeService,
    AdminBearerGuard,
    RegistrationEmailDeliveryCleanupService,
  ],
})
export class AppModule implements OnModuleInit {
  async onModuleInit() {
    if (process.env.DATABASE_URL) {
      try {
        const result = await applyIdentitySchemaBootstrap();
        for (const file of result.applied) {
          logInfo("identity-service", "applied_flyway_sql", { file });
        }
      } catch (err) {
        logInfo("identity-service", "migration_bootstrap_failed", {
          error: err instanceof Error ? err.message : "unknown",
        });
      }
    }
  }
}
