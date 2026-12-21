import { createServer, type Server } from "http";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { resetFinnotechVaultClient } from "@hamsu/shared";

/**
 * Test-only stand-in for Vault's AppRole login and KV v2 data/metadata API, including
 * check-and-set and version history. It holds synthetic values only.
 */
export type FakeVault = {
  addr: string;
  /** Writes like an operator would (cas ignored); returns the new version. */
  put(path: string, data: Record<string, unknown>): number;
  get(path: string): Record<string, unknown> | null;
  version(path: string): number;
  /** Simulates an outage: every request fails at the transport level. */
  setDown(down: boolean): void;
  close(): Promise<void>;
};

export async function startFakeVault(): Promise<FakeVault> {
  const entries = new Map<string, Array<{ data: Record<string, unknown>; created: string }>>();
  let down = false;
  const issued = new Set<string>();
  const server: Server = createServer((req, res) => {
    if (down) {
      req.socket.destroy();
      return;
    }
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(body));
      };
      const url = new URL(req.url ?? "/", "http://fake");
      if (req.method === "POST" && url.pathname === "/v1/auth/approle/login") {
        const body = JSON.parse(raw || "{}");
        if (body.role_id !== "synthetic-role" || body.secret_id !== "synthetic-secret") return send(400, { errors: ["invalid role"] });
        const token = `t-${issued.size + 1}`;
        issued.add(token);
        return send(200, { auth: { client_token: token, lease_duration: 3600 } });
      }
      if (!issued.has(String(req.headers["x-vault-token"]))) return send(403, { errors: ["permission denied"] });
      const data = url.pathname.match(/^\/v1\/secret\/data\/(.+)$/);
      const meta = url.pathname.match(/^\/v1\/secret\/metadata\/(.+)$/);
      if (data && req.method === "GET") {
        const list = entries.get(data[1]);
        if (!list) return send(404, { errors: [] });
        const v = Number(url.searchParams.get("version")) || list.length;
        const item = list[v - 1];
        if (!item) return send(404, { errors: [] });
        return send(200, { data: { data: item.data, metadata: { version: v, created_time: item.created } } });
      }
      if (data && req.method === "POST") {
        const body = JSON.parse(raw || "{}");
        const list = entries.get(data[1]) ?? [];
        if (body.options?.cas !== list.length) {
          return send(400, { errors: [`check-and-set parameter did not match the current version`] });
        }
        list.push({ data: body.data, created: new Date().toISOString() });
        entries.set(data[1], list);
        return send(200, { data: { version: list.length } });
      }
      if (meta && req.method === "GET") {
        const list = entries.get(meta[1]);
        if (!list) return send(404, { errors: [] });
        const versions = Object.fromEntries(
          list.map((item, i) => [String(i + 1), { created_time: item.created, deletion_time: "", destroyed: false }]),
        );
        return send(200, { data: { current_version: list.length, versions } });
      }
      return send(404, { errors: [] });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const dir = mkdtempSync(join(tmpdir(), "hamsu-fake-vault-"));
  writeFileSync(join(dir, "role_id"), "synthetic-role");
  writeFileSync(join(dir, "secret_id"), "synthetic-secret");
  process.env.VAULT_ADDR = `http://127.0.0.1:${port}`;
  process.env.FINNOTECH_VAULT_ROLE_ID_FILE = join(dir, "role_id");
  process.env.FINNOTECH_VAULT_SECRET_ID_FILE = join(dir, "secret_id");
  process.env.FINNOTECH_VAULT_PATH = "test/main/finnotech";
  process.env.FINNOTECH_CONFIG_CACHE_MS = "0";
  resetFinnotechVaultClient();
  return {
    addr: process.env.VAULT_ADDR,
    put(path, value) {
      const list = entries.get(path) ?? [];
      list.push({ data: value, created: new Date().toISOString() });
      entries.set(path, list);
      return list.length;
    },
    get(path) {
      const list = entries.get(path);
      return list ? list[list.length - 1].data : null;
    },
    version(path) {
      return entries.get(path)?.length ?? 0;
    },
    setDown(next) {
      down = next;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

/** Writes a complete synthetic client-credentials bundle at the test prefix. */
export function putFinnotechBundle(
  vault: FakeVault,
  input: {
    services?: Record<string, boolean>;
    credentialVersion?: number;
    secret?: string;
    authMode?: "client_credentials" | "direct_token";
    clientCredentialsFallback?: boolean;
    accessToken?: string;
    refreshToken?: string;
    accessTokenExpiresAt?: number | null;
    accessTokenScopes?: string[] | null;
    nid?: string;
  } = {},
): number {
  return vault.put("test/main/finnotech/config", {
    authMode: input.authMode ?? "client_credentials",
    clientCredentialsFallback: input.clientCredentialsFallback ?? false,
    clientId: "synthetic-client",
    clientSecret: input.secret ?? "synth-finnotech-secret-7731",
    nid: input.nid ?? "0012345678",
    environment: "sandbox",
    accessToken: input.accessToken ?? "",
    refreshToken: input.refreshToken ?? "",
    accessTokenExpiresAt: input.accessTokenExpiresAt ?? null,
    accessTokenScopes: input.accessTokenScopes ?? null,
    smsFrom: "30001234",
    templateId: "tpl-1",
    services: input.services ?? {},
    credentialVersion: input.credentialVersion ?? 1,
    updatedAt: new Date().toISOString(),
    updatedBy: "synthetic-admin",
    operation: "update",
    restoredFrom: null,
  });
}
