import { Module, OnModuleInit } from "@nestjs/common";
import { HealthModule, logInfo } from "@hamsu/shared";
import { readFileSync, existsSync, readdirSync } from "fs";
import { join } from "path";
import { AuthController } from "./auth.controller";
import { RegisterController } from "./register.controller";
import { RegistrationController } from "./registration.controller";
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
import { AdminBearerGuard } from "./admin-auth";
import { getPool, pingDb, query } from "./db";

/**
 * Applies Flyway SQL files in order when tables are missing (dev bootstrap).
 * Stage/prod should use the Flyway container; this is fail-safe for local Compose.
 */
async function applyFlywaySql() {
  const sqlDir = join(__dirname, "..", "flyway", "sql");
  if (!existsSync(sqlDir)) return;

  await query(`CREATE TABLE IF NOT EXISTS schema_bootstrap (
    filename TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL
  )`);

  // Prior bootstrap applied V1 without recording — detect and mark to avoid CREATE TABLE conflicts.
  const hasUserAccount = await query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = 'user_account'
     ) AS exists`,
  );
  if (hasUserAccount.rows[0]?.exists) {
    await query(
      `INSERT INTO schema_bootstrap (filename, applied_at)
       VALUES ('V1__identity_core.sql', NOW())
       ON CONFLICT (filename) DO NOTHING`,
    );
  }

  const files = readdirSync(sqlDir)
    .filter((f) => /^V\d+__.*\.sql$/i.test(f))
    .sort();

  for (const file of files) {
    const applied = await query<{ filename: string }>(
      `SELECT filename FROM schema_bootstrap WHERE filename = $1`,
      [file],
    );
    if (applied.rowCount > 0) continue;
    const sql = readFileSync(join(sqlDir, file), "utf8");
    await getPool().query(sql);
    await query(`INSERT INTO schema_bootstrap (filename, applied_at) VALUES ($1, NOW())`, [file]);
    logInfo("identity-service", "applied_flyway_sql", { file });
  }
}

@Module({
  imports: [HealthModule.forRoot("identity-service", [() => pingDb()])],
  controllers: [
    RegisterController,
    RegistrationController,
    AuthController,
    SupportController,
  ],
  providers: [
    AuthService,
    RegistrationService,
    RecoveryService,
    SupportService,
    VerificationStatusService,
    KeycloakService,
    SessionService,
    UniquenessService,
    OtpChallengeService,
    AdminBearerGuard,
  ],
})
export class AppModule implements OnModuleInit {
  async onModuleInit() {
    if (process.env.DATABASE_URL) {
      try {
        await applyFlywaySql();
      } catch (err) {
        logInfo("identity-service", "migration_bootstrap_failed", {
          error: err instanceof Error ? err.message : "unknown",
        });
      }
    }
  }
}
