import { Module, OnModuleInit } from "@nestjs/common";
import { HealthModule, logInfo } from "@hamsu/shared";
import { readFileSync, existsSync } from "fs";
import { join } from "path";
import { AuthController } from "./auth.controller";
import { RegistrationController } from "./registration.controller";
import { getPool, pingDb, query } from "./db";

async function applyFlywaySql() {
  const sqlPath = join(__dirname, "..", "flyway", "sql", "V1__identity_core.sql");
  if (!existsSync(sqlPath)) return;
  const sql = readFileSync(sqlPath, "utf8");
  // Dev bootstrap: apply V1 if user_account missing. Stage/prod use Flyway container.
  const check = await query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = 'user_account'
     ) AS exists`,
  );
  if (!check.rows[0]?.exists) {
    await getPool().query(sql);
    logInfo("identity-service", "applied_V1_identity_core");
  }
}

@Module({
  imports: [
    HealthModule.forRoot("identity-service", [() => pingDb()]),
  ],
  controllers: [RegistrationController, AuthController],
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
