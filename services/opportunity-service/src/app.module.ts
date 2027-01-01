import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { HealthModule } from "@hamsu/shared";
import { CsrfGuard } from "./infra/csrf";
import { pingDb } from "./infra/db";
import { InternalOpportunitiesController } from "./http/internal.controller";
import { OpportunitiesController } from "./http/public.controller";
import { InternalCatalogController, InternalDocumentsController } from "./http/internal-catalog.controller";
import { MarketCatalogController, OpportunityDocumentsController } from "./http/documents.controller";
import { ConfigSyncController } from "./http/config-sync.controller";
import { InternalDocumentScanController } from "./http/document-scan-internal.controller";
import { InternalReportsController } from "./http/reports-internal.controller";
import { InternalDeadLettersController } from "./http/dead-letters-internal.controller";

@Module({
  imports: [HealthModule.forRoot("opportunity-service", [pingDb])],
  // Order matters: `catalog` and `documents/...` must be matched before `:id`.
  controllers: [ConfigSyncController,
    MarketCatalogController, OpportunityDocumentsController, OpportunitiesController,
    InternalCatalogController, InternalDocumentsController, InternalDocumentScanController, InternalReportsController, InternalDeadLettersController, InternalOpportunitiesController,
  ],
  providers: [{ provide: APP_GUARD, useClass: CsrfGuard }],
})
export class AppModule {}
