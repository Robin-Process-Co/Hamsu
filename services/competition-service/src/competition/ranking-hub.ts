import { EventEmitter } from "events";
import { Client } from "pg";

/**
 * Fan-out of committed ranking changes to SSE connections (Decision D-074).
 *
 * One dedicated connection LISTENs on `competition_ranking`; PostgreSQL delivers a
 * notification only after the writing transaction commits, so a stream never shows a
 * ranking that was rolled back. After a reconnect every stream is told to resync, because
 * notifications sent while the listener was away are lost.
 *
 * A stream never ends by itself, and an open stream keeps the HTTP server from closing. So
 * `stop` tells every stream to end ("stopping"), and a stream opened afterwards ends at once
 * (`isStopped`): otherwise a viewer would keep receiving pings with a ranking that no longer
 * follows the changes, and the service stop would never finish.
 */
class RankingHub extends EventEmitter {
  private client: Client | null = null;
  private stopped = false;
  private timer: NodeJS.Timeout | null = null;

  async start(): Promise<void> {
    this.stopped = false;
    await this.connect();
  }

  private async connect(): Promise<void> {
    if (this.stopped) return;
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    const retry = () => {
      if (this.client !== client) return;
      this.client = null;
      client.end().catch(() => undefined);
      if (!this.stopped) this.timer = setTimeout(() => void this.connect().catch(() => undefined), 1000);
    };
    client.on("error", retry);
    client.on("end", retry);
    client.on("notification", (message) => {
      if (message.payload) this.emit("changed", message.payload);
    });
    try {
      this.client = client;
      await client.connect();
      await client.query("LISTEN competition_ranking");
      this.emit("resync");
    } catch {
      retry();
    }
  }

  /** True from `stop` until the next `start`: no stream may stay open. */
  get isStopped(): boolean {
    return this.stopped;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.emit("stopping");
    if (this.timer) clearTimeout(this.timer);
    const client = this.client;
    this.client = null;
    if (client) await client.end().catch(() => undefined);
  }
}

export const rankingHub = new RankingHub();
rankingHub.setMaxListeners(0);
