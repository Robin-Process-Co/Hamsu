import {
  finnotechContractPending,
  finnotechCredentialsConfigured,
  loadFinnotechRuntimeConfig,
  type FinnotechRuntimeConfig,
  type FinnotechServiceKey,
} from "@hamsu/shared";

type CacheEntry = {
  value: string;
  expiresAt: number;
  credentialVersion: number;
  environment: string;
  scope: string;
};

const cache = new Map<string, CacheEntry>();
let observedCredentialVersion = 0;

function cacheKey(version: number, environment: string, scope: string): string {
  return `${version}|${environment}|${scope}`;
}

export function clearIdentityFinnotechTokenCache(): void {
  cache.clear();
}

/**
 * Current Vault-backed configuration. A Vault outage reads as "not configured" so only Finnotech
 * calls fail closed; sign-in, registration and other identity work never depend on it.
 */
async function currentConfig(): Promise<FinnotechRuntimeConfig | null> {
  const loaded = await loadFinnotechRuntimeConfig().catch(() => null);
  if (!loaded) {
    clearIdentityFinnotechTokenCache();
    observedCredentialVersion = 0;
    return null;
  }
  if (observedCredentialVersion && observedCredentialVersion !== loaded.credentialVersion) {
    clearIdentityFinnotechTokenCache();
  }
  observedCredentialVersion = loaded.credentialVersion;
  return loaded;
}

/** Public readiness only. Never returns secrets, tokens, or the raw national ID. */
export async function identityFinnotechConfigured(): Promise<boolean> {
  return finnotechCredentialsConfigured();
}

export async function identityFinnotechSmsSettings(): Promise<{
  smsFrom: string;
  templateId: string;
  configVersion: number;
} | null> {
  const loaded = await currentConfig();
  if (!loaded) return null;
  return {
    smsFrom: loaded.smsFrom,
    templateId: loaded.templateId,
    configVersion: loaded.configVersion,
  };
}

/**
 * Disabled or unconfigured services cannot use a cached token.
 * Live provider calls remain closed; this only gates future consumers.
 */
let pendingContractsAllowedForTests = false;

/** Test seam: lets contract tests exercise an adapter whose provider semantics are pending. */
export function allowPendingFinnotechContractsForTests(on: boolean): void {
  pendingContractsAllowedForTests = on;
}

export async function identityFinnotechServiceReady(
  service: FinnotechServiceKey,
): Promise<boolean> {
  if (finnotechContractPending(service) && !pendingContractsAllowedForTests) return false;
  const loaded = await currentConfig();
  if (!loaded) return false;
  if (loaded.services[service] !== true) {
    return false;
  }
  if (service === "smsOtp" && !loaded.smsFrom) return false;
  return true;
}

export function rememberIdentityFinnotechToken(input: {
  credentialVersion: number;
  environment: string;
  scope: string;
  value: string;
  expiresAt: number;
}): void {
  if (observedCredentialVersion && input.credentialVersion !== observedCredentialVersion) {
    return;
  }
  cache.set(cacheKey(input.credentialVersion, input.environment, input.scope), {
    value: input.value,
    expiresAt: input.expiresAt,
    credentialVersion: input.credentialVersion,
    environment: input.environment,
    scope: input.scope,
  });
}

export function readIdentityFinnotechToken(input: {
  credentialVersion: number;
  environment: string;
  scope: string;
}): string | null {
  const entry = cache.get(cacheKey(input.credentialVersion, input.environment, input.scope));
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    cache.delete(cacheKey(input.credentialVersion, input.environment, input.scope));
    return null;
  }
  return entry.value;
}

/** Drops a token the provider refused (401) so the next call acquires a new one. */
export function forgetIdentityFinnotechToken(input: {
  credentialVersion: number;
  environment: string;
  scope: string;
}): void {
  cache.delete(cacheKey(input.credentialVersion, input.environment, input.scope));
}
