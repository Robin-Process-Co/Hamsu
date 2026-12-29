import { Injectable, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { logError, logInfo } from "@hamsu/shared";
import { scanNextDocument } from "./identity-documents";

const PAUSE_MS = 30_000;

/** Scans the files in quarantine. Without a store or a scanner it finds nothing to do. */
@Injectable()
export class DocumentScanWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> = Promise.resolve();
  private stopped = false;

  /** After every module is initialised, so the migrations have run. */
  onApplicationBootstrap(): void {
    if (process.env.DATABASE_URL) this.plan();
  }

  private plan(): void {
    if (!this.stopped) this.timer = setTimeout(() => void (this.running = this.round()), PAUSE_MS);
  }

  private async round(): Promise<void> {
    try {
      while (!this.stopped) {
        const result = await scanNextDocument();
        if (result === "none") break;
        logInfo("identity-service", "identity_document_scan", { result });
      }
    } catch (err) {
      logError("identity-service", "identity_document_scan_failed", { error: err instanceof Error ? err.name : "unknown" });
    }
    this.plan();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.running;
  }
}
