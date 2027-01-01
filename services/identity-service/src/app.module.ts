import { Module, OnModuleInit } from "@nestjs/common";
import { HealthModule, logInfo } from "@hamsu/shared";
import { AuthController } from "./auth.controller";
import { RegisterController } from "./register.controller";
import { RegistrationController } from "./registration.controller";
import { ApprovalModeController } from "./approval-mode.controller";
import { IdentityTestWindowController } from "./participation/identity-test-window.controller";
import { SyntheticAccountController } from "./participation/synthetic-account.controller";
import { SupportController } from "./support.controller";
import { AuthService } from "./auth.service";
import { RegistrationService } from "./registration.service";
import { RecoveryService } from "./recovery.service";
import { SupportService } from "./support.service";
import { VerificationStatusService } from "./verification-status.service";
import { KeycloakService } from "./keycloak.service";
import { SessionService } from "./session.service";
import { UniquenessService } from "./uniqueness.service";
import { OtpChallengeService } from "./otp/otp-challenge.service";
import { RegistrationEmailDeliveryCleanupService } from "./registration-email-delivery.cleanup";
import { applyIdentitySchemaBootstrap } from "./schema-bootstrap";
import { pingDb } from "./db";
import { OidcController } from "./oidc/oidc.controller";
import { LoginTransactionController } from "./oidc/login-transaction.controller";
import { OidcBffService } from "./oidc/oidc-bff.service";
import { LoginTransactionService } from "./oidc/login-transaction.service";
import { publicAppUrl, redirectUri } from "./oidc/origins";
import { KycController } from "./kyc/kyc.controller";
import { KycCommandController } from "./kyc/kyc-command.controller";
import { ForeignCompanyService } from "./kyc/foreign-company.service";
import { KycService } from "./kyc/kyc.service";
import { DocumentScanController } from "./kyc/document-scan.controller";
import { DocumentScanWorker } from "./kyc/document-scan.worker";
import { ScannerAlertWorker } from "./kyc/scanner-alert";
import { ParticipationContextController } from "./participation/participation-context.controller";
import { ParticipationContextService } from "./participation/participation-context.service";
import { IdentityConsentService } from "./legal/identity-consent";
import { EvidencePolicyController } from "./policy/evidence-policy.controller";
import { LegalDocumentController } from "./legal/legal-document.controller";
import { IdentityConsentController, LegalAcceptanceController, LegalTextController } from "./legal/legal.controller";
import { CategoryCorrectionService } from "./category/category-correction";
import { CategoryCorrectionCommandController, CategoryCorrectionController } from "./category/category-correction.controller";
import { PrivacyRequestCommandController, PrivacyRequestController } from "./privacy/privacy-request.controller";
import { UndertakingController } from "./undertaking/undertaking.controller";
import { UndertakingService } from "./undertaking/undertaking.service";
import { IdentityNoticeWorker } from "./outbox/identity-notice";
import { UndertakingDueWorker } from "./undertaking/undertaking-due";
import { ResultConfirmationController } from "./result-confirmation/result-confirmation.controller";
import { ResultConfirmationService } from "./result-confirmation/result-confirmation.service";
import { AccountContactController } from "./contact/account-contact.controller";
import { PartyRecipientsService } from "./participation/party-recipients";
import { PartyDisclosureService } from "./participation/party-disclosure";
import { PartyStandingService } from "./participation/party-standing";
import { FeeDebtWorker } from "./participation/fee-debt.worker";
import { PartyRestrictionWorker } from "./participation/party-restriction.worker";

@Module({
  imports: [HealthModule.forRoot("identity-service", [() => pingDb()])],
  controllers: [
    RegisterController,
    RegistrationController,
    AuthController,
    OidcController,
    LoginTransactionController,
    SupportController,
    ApprovalModeController,
    SyntheticAccountController,
    IdentityTestWindowController,
    KycController,
    KycCommandController,
    DocumentScanController,
    ParticipationContextController,
    AccountContactController,
    UndertakingController,
    LegalTextController,
    LegalDocumentController,
    EvidencePolicyController,
    LegalAcceptanceController,
    IdentityConsentController,
    PrivacyRequestController,
    PrivacyRequestCommandController,
    CategoryCorrectionController,
    CategoryCorrectionCommandController,
    ResultConfirmationController,
  ],
  providers: [
    CategoryCorrectionService,
    AuthService,
    RegistrationService,
    RecoveryService,
    SupportService,
    VerificationStatusService,
    KeycloakService,
    SessionService,
    UniquenessService,
    OtpChallengeService,
    OidcBffService,
    LoginTransactionService,
    RegistrationEmailDeliveryCleanupService,
    KycService,
    ForeignCompanyService,
    ParticipationContextService,
    UndertakingService,
    IdentityConsentService,
    UndertakingDueWorker,
    IdentityNoticeWorker,
    ResultConfirmationService,
    PartyRecipientsService,
    PartyStandingService,
    PartyDisclosureService,
    FeeDebtWorker,
    PartyRestrictionWorker,
    DocumentScanWorker,
    ScannerAlertWorker,
  ],
})
export class AppModule implements OnModuleInit {
  constructor(private readonly keycloak: KeycloakService) {}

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
    if (this.keycloak.isConfigured() && process.env.KEYCLOAK_CONFIGURE_LOGIN_FLOW === "true") {
      try {
        await this.keycloak.configureOrdinaryLogin(redirectUri(), publicAppUrl());
      } catch (err) {
        logInfo("identity-service", "keycloak_login_flow_configure_failed", {
          error: err instanceof Error ? err.name : "unknown",
        });
      }
    }
  }
}
