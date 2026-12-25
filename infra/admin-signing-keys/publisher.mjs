/**
 * Admin signing-key publisher (Decision D-163). Runs in the Admin plane.
 *
 * Reads the public signing keys of the Admin realm on the Admin network and writes them to one
 * Vault KV v2 document. Main-plane services receive that document as a file from Vault Agent;
 * they have no path to the Admin identity provider. Only public members are written, and a
 * key set that shows any private or symmetric member is refused whole.
 *
 * `--once` publishes once and exits non-zero on failure; otherwise it repeats on an interval.
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const PRIVATE_MEMBERS = ["d", "p", "q", "dp", "dq", "qi", "k"];

/** The public RS256 signing keys of a JWKS document. Throws on anything unexpected. */
export function publicSigningKeys(jwks) {
  if (!jwks || !Array.isArray(jwks.keys)) throw new Error("jwks_malformed");
  for (const key of jwks.keys) {
    if (!key || typeof key !== "object" || key.kty === "oct" || PRIVATE_MEMBERS.some((m) => m in key)) throw new Error("jwks_private_member");
  }
  const keys = jwks.keys
    .filter((k) => k.use === "sig" && k.alg === "RS256" && k.kty === "RSA")
    .map(({ kid, n, e }) => {
      if (![kid, n, e].every((v) => typeof v === "string" && v)) throw new Error("jwks_malformed");
      return { kty: "RSA", kid, use: "sig", alg: "RS256", n, e };
    });
  if (keys.length === 0 || keys.length > 20 || new Set(keys.map((k) => k.kid)).size !== keys.length) throw new Error("jwks_malformed");
  return keys;
}

/** Always above the previous serial. Based on the clock, so it also rises after a loss of the Vault document. */
export const nextSerial = (previous, nowMs) => Math.max((Number.isSafeInteger(previous) ? previous : 0) + 1, Math.floor(nowMs / 1000));

async function call(step, url, init = {}) {
  let response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
  } catch {
    throw new Error(`${step}_unreachable`);
  }
  return response;
}

export async function publishOnce(config, nowMs = Date.now()) {
  const jwks = await call("admin_idp", config.jwksUrl);
  if (!jwks.ok) throw new Error(`admin_idp_${jwks.status}`);
  const keys = publicSigningKeys(await jwks.json());

  const vault = config.vaultAddr.replace(/\/$/, "");
  const login = await call("vault", `${vault}/v1/auth/approle/login`, {
    method: "POST",
    body: JSON.stringify({ role_id: readFileSync(config.roleIdFile, "utf8").trim(), secret_id: readFileSync(config.secretIdFile, "utf8").trim() }),
  });
  if (!login.ok) throw new Error(`vault_login_${login.status}`);
  const headers = { "X-Vault-Token": (await login.json()).auth.client_token };
  try {
    const url = `${vault}/v1/secret/data/${config.vaultPath}`;
    const read = await call("vault", url, { headers });
    if (!read.ok && read.status !== 404) throw new Error(`vault_read_${read.status}`);
    // A deleted latest version answers 404 and still carries its version for check-and-set.
    const existing = (await read.json().catch(() => ({})))?.data ?? null;
    const document = { serial: nextSerial(existing?.data?.serial, nowMs), published_at: new Date(nowMs).toISOString(), keys };
    const write = await call("vault", url, {
      method: "POST", headers,
      body: JSON.stringify({ options: { cas: existing?.metadata?.version ?? 0 }, data: document }),
    });
    if (!write.ok) throw new Error(`vault_write_${write.status}`);
    return { serial: document.serial, keyIds: keys.map((k) => k.kid) };
  } finally {
    await call("vault", `${vault}/v1/auth/token/revoke-self`, { method: "POST", headers }).catch(() => undefined);
  }
}

const log = (event, detail) => console.log(JSON.stringify({ service: "admin-signing-keys-publisher", event, ...detail }));

async function main() {
  const required = (name) => {
    const value = process.env[name]?.trim();
    if (!value) throw new Error(`${name} is required`);
    return value;
  };
  const config = {
    jwksUrl: required("ADMIN_JWKS_URL"), vaultAddr: required("VAULT_ADDR"), vaultPath: required("SIGNING_KEYS_VAULT_PATH"),
    roleIdFile: required("VAULT_ROLE_ID_FILE"), secretIdFile: required("VAULT_SECRET_ID_FILE"),
  };
  const once = process.argv.includes("--once");
  const interval = Number(process.env.PUBLISH_INTERVAL_SECONDS || 300) * 1000;
  if (!Number.isFinite(interval) || interval < 10_000) throw new Error("PUBLISH_INTERVAL_SECONDS must be at least 10");
  for (;;) {
    try {
      log("admin_signing_keys_published", await publishOnce(config));
      if (once) return;
    } catch (err) {
      // The marker operators alert on. The existing document stays in place.
      log("admin_signing_keys_publish_failed", { reason: err instanceof Error ? err.message : "unknown" });
      if (once) process.exit(1);
    }
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.once("SIGTERM", () => process.exit(0));
  await main();
}
