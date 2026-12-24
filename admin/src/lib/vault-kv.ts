import { readFile } from "fs/promises";

/**
 * Admin copy of `packages/shared/src/vault-kv.ts` (the Admin image is built without the shared
 * package). Keep both in step, except that this copy tells an unconfirmed write from an outage.
 *
 * Minimal HashiCorp Vault KV v2 client authenticated by AppRole (TASK 11B, D-139 amendment).
 * Role and secret IDs are read from files on each login; tokens are cached only in memory until
 * shortly before their lease ends. No method logs or returns credential material in errors.
 */
export class VaultKvError extends Error {
  constructor(
    code:
      | "VAULT_UNCONFIGURED"
      | "VAULT_UNAVAILABLE"
      | "VAULT_LOGIN_FAILED"
      | "VAULT_FORBIDDEN"
      | "VAULT_CAS_CONFLICT"
      | "VAULT_RESPONSE_INVALID"
      | "VAULT_WRITE_UNCONFIRMED"
      | "VAULT_VERSION_UNAVAILABLE",
  ) {
    super(code);
    this.name = "VaultKvError";
  }
}

export type VaultKvOptions = {
  addr: string;
  roleIdFile: string;
  secretIdFile: string;
  mount: string;
  timeoutMs?: number;
};

export type VaultKvRecord = { data: Record<string, unknown>; version: number; createdTime: string };

export type VaultKvVersionInfo = { version: number; createdTime: string; deleted: boolean; destroyed: boolean };

export type VaultKvMetadata = { currentVersion: number; versions: VaultKvVersionInfo[] };

export type VaultKvClient = {
  read(path: string, version?: number): Promise<VaultKvRecord | null>;
  /** Check-and-set write: `cas` 0 creates; any other value must equal the current version. */
  write(path: string, data: Record<string, unknown>, cas: number): Promise<number>;
  metadata(path: string): Promise<VaultKvMetadata | null>;
};

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function cleanPath(path: string): string {
  if (!/^[A-Za-z0-9_\-/]+$/.test(path) || path.includes("..")) throw new VaultKvError("VAULT_UNCONFIGURED");
  return path.replace(/^\/+|\/+$/g, "");
}

export function createVaultKvClient(options: VaultKvOptions): VaultKvClient {
  const base = options.addr.replace(/\/+$/, "");
  const mount = cleanPath(options.mount);
  const timeoutMs = options.timeoutMs ?? 5_000;
  let token: { value: string; renewAt: number } | null = null;
  let loggingIn: Promise<string> | null = null;

  async function send(method: string, url: string, headers: Record<string, string>, body?: unknown): Promise<Response> {
    try {
      return await fetch(url, {
        method,
        headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new VaultKvError("VAULT_UNAVAILABLE");
    }
  }

  async function login(): Promise<string> {
    let roleId = "";
    let secretId = "";
    try {
      roleId = (await readFile(options.roleIdFile, "utf8")).trim();
      secretId = (await readFile(options.secretIdFile, "utf8")).trim();
    } catch {
      throw new VaultKvError("VAULT_UNCONFIGURED");
    }
    if (!roleId || !secretId) throw new VaultKvError("VAULT_UNCONFIGURED");
    const res = await send("POST", `${base}/v1/auth/approle/login`, {}, { role_id: roleId, secret_id: secretId });
    if (res.status >= 500) throw new VaultKvError("VAULT_UNAVAILABLE");
    const auth = record(record(await res.json().catch(() => null))?.auth);
    const value = typeof auth?.client_token === "string" ? auth.client_token : "";
    if (!res.ok || !value) throw new VaultKvError("VAULT_LOGIN_FAILED");
    const lease = Number(auth?.lease_duration) || 60;
    token = { value, renewAt: Date.now() + Math.max(5, lease * 0.8) * 1000 };
    return value;
  }

  async function currentToken(): Promise<string> {
    if (token && token.renewAt > Date.now()) return token.value;
    loggingIn ??= login().finally(() => {
      loggingIn = null;
    });
    return loggingIn;
  }

  /** One retry after a fresh login covers a token that expired or was revoked early. */
  async function call(method: string, path: string, body?: unknown): Promise<Response> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const res = await send(method, `${base}/v1/${path}`, { "X-Vault-Token": await currentToken() }, body);
      if (res.status === 403 && attempt === 0) {
        token = null;
        continue;
      }
      if (res.status >= 500 && res.status !== 501) throw new VaultKvError("VAULT_UNAVAILABLE");
      return res;
    }
    throw new VaultKvError("VAULT_FORBIDDEN");
  }

  return {
    async read(path, version) {
      const query = version ? `?version=${Math.trunc(version)}` : "";
      const res = await call("GET", `${mount}/data/${cleanPath(path)}${query}`);
      if (res.status === 404) {
        if (version) throw new VaultKvError("VAULT_VERSION_UNAVAILABLE");
        return null;
      }
      if (res.status === 403) throw new VaultKvError("VAULT_FORBIDDEN");
      const body = record(record(await res.json().catch(() => null))?.data);
      const data = record(body?.data);
      const meta = record(body?.metadata);
      const v = Number(meta?.version);
      if (!res.ok || !Number.isInteger(v) || v <= 0) throw new VaultKvError("VAULT_RESPONSE_INVALID");
      // A deleted or destroyed version reads as data: null.
      if (!data) {
        if (version) throw new VaultKvError("VAULT_VERSION_UNAVAILABLE");
        return null;
      }
      return { data, version: v, createdTime: typeof meta?.created_time === "string" ? meta.created_time : "" };
    },

    async write(path, data, cas) {
      // A write without a usable answer may have been stored.
      const res = await call("POST", `${mount}/data/${cleanPath(path)}`, { options: { cas }, data }).catch((err) => {
        throw err instanceof VaultKvError && err.message === "VAULT_UNAVAILABLE" ? new VaultKvError("VAULT_WRITE_UNCONFIRMED") : err;
      });
      if (res.status === 403) throw new VaultKvError("VAULT_FORBIDDEN");
      const payload = record(await res.json().catch(() => null));
      if (res.status === 400) {
        const errors = Array.isArray(payload?.errors) ? payload!.errors.join(" ") : "";
        if (/check-and-set/i.test(errors)) throw new VaultKvError("VAULT_CAS_CONFLICT");
        throw new VaultKvError("VAULT_RESPONSE_INVALID");
      }
      const v = Number(record(payload?.data)?.version);
      if (!res.ok || !Number.isInteger(v) || v <= 0) throw new VaultKvError("VAULT_WRITE_UNCONFIRMED");
      return v;
    },

    async metadata(path) {
      const res = await call("GET", `${mount}/metadata/${cleanPath(path)}`);
      if (res.status === 404) return null;
      if (res.status === 403) throw new VaultKvError("VAULT_FORBIDDEN");
      const body = record(record(await res.json().catch(() => null))?.data);
      if (!res.ok || !body) throw new VaultKvError("VAULT_RESPONSE_INVALID");
      const versions = record(body.versions) ?? {};
      return {
        currentVersion: Number(body.current_version) || 0,
        versions: Object.entries(versions)
          .map(([key, value]) => {
            const item = record(value) ?? {};
            return {
              version: Number(key),
              createdTime: typeof item.created_time === "string" ? item.created_time : "",
              deleted: typeof item.deletion_time === "string" && item.deletion_time !== "",
              destroyed: item.destroyed === true,
            };
          })
          .filter((item) => Number.isInteger(item.version) && item.version > 0)
          .sort((a, b) => b.version - a.version),
      };
    },
  };
}
