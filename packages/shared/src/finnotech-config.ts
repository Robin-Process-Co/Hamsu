import { createHash } from "crypto";
import { chmod, readFile, rename, stat, unlink } from "fs/promises";

/** Approved Finnotech hosts only (D-139). */
export const FINNOTECH_HOSTS = {
  production: "https://api.finnotech.ir",
  sandbox: "https://sandboxapi.finnotech.ir",
} as const;

export type FinnotechEnvironment = keyof typeof FINNOTECH_HOSTS;

export const FINNOTECH_SERVICE_KEYS = [
  "shahkar",
  "smsOtp",
  "visualKyc",
  "companyInfo",
  "boardMembers",
  "authorizedSignatories",
  "membershipMatch",
  "identificationInquiry",
  "ocr",
  "deathStatusInquiry",
  "foreignerIdInquiry",
  "smsShahkar",
  "chaparMessaging",
] as const;

export type FinnotechServiceKey = (typeof FINNOTECH_SERVICE_KEYS)[number];

export const FINNOTECH_SERVICE_SCOPES: Record<FinnotechServiceKey, string> = {
  shahkar: "facility:shahkar:get",
  smsOtp: "facility:finnotext-otp:post",
  visualKyc: "kyc:compare-live-video-with-national-card-image:post",
  companyInfo: "kyb:company-info:get",
  boardMembers: "kyb:board-members:get",
  authorizedSignatories: "kyb:authorized-signatories:get",
  membershipMatch: "kyb:match-legal-id-with-members:get",
  // Prepared, never required by an applicant journey (D-140 §4).
  identificationInquiry: "kyc:identification-inquiry:get",
  ocr: "kyc:ocr-verification:post",
  // Contracted 2026-12-21 (TASK 11); evidence adapters, D-140 amendment.
  deathStatusInquiry: "kyc:death-status-inquiry:get",
  foreignerIdInquiry: "kyc:foreigner-id-inquiry:get",
  smsShahkar: "kyc:sms-shahkar-send:get",
  chaparMessaging: "messaging:chapar:post",
};

/**
 * Provider operations whose request semantics are not yet confirmed by Finnotech. They are never
 * called, cannot be enabled, and are excluded from journeys until the owner records the provider's
 * confirmation (D-140 amendment). `legalId` = company national ID is an assumption, not a contract.
 */
export const FINNOTECH_CONTRACT_PENDING: Partial<Record<FinnotechServiceKey, string>> = {
  membershipMatch: "LEGAL_ID_SEMANTICS_UNCONFIRMED",
  // The contract grants kyc:sms-shahkar-send:get; the public OpenAPI documents
  // facility:sms-shahkar-send:get and no verification step for the sent code.
  smsShahkar: "SCOPE_AND_VERIFY_STEP_UNCONFIRMED",
  // messaging:chapar:post is contracted but absent from the public OpenAPI.
  chaparMessaging: "OPERATION_UNDOCUMENTED",
};

export function finnotechContractPending(key: FinnotechServiceKey): boolean {
  return Boolean(FINNOTECH_CONTRACT_PENDING[key]);
}

export const FINNOTECH_SECRET_MODE = 0o600;
export const FINNOTECH_SETTINGS_MODE = 0o640;

export type FinnotechStoredSettings = {
  clientId: string;
  nid: string;
  environment: FinnotechEnvironment | "";
  configVersion: number;
  credentialVersion: number;
  smsFrom: string;
  templateId: string;
  services: Record<FinnotechServiceKey, boolean>;
  secretFingerprint: string;
};

export type FinnotechRuntimeConfig = {
  clientId: string;
  nid: string;
  environment: FinnotechEnvironment;
  host: string;
  configVersion: number;
  credentialVersion: number;
  smsFrom: string;
  templateId: string;
  services: Record<FinnotechServiceKey, boolean>;
  secret: string;
};

const EMPTY_SERVICES: Record<FinnotechServiceKey, boolean> = {
  shahkar: false,
  smsOtp: false,
  visualKyc: false,
  companyInfo: false,
  boardMembers: false,
  authorizedSignatories: false,
  membershipMatch: false,
  identificationInquiry: false,
  ocr: false,
  deathStatusInquiry: false,
  foreignerIdInquiry: false,
  smsShahkar: false,
  chaparMessaging: false,
};

export function finnotechSettingsPath(): string | undefined {
  return process.env.FINNOTECH_SETTINGS_PATH?.trim() || undefined;
}

export function finnotechSecretPath(): string | undefined {
  return process.env.FINNOTECH_CLIENT_SECRET_PATH?.trim() || undefined;
}

export function fingerprintFinnotechSecret(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

function modeBits(mode: number): number {
  return mode & 0o777;
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (err) {
    if ((err as { code?: string }).code === "ENOENT") return false;
    throw err;
  }
}

async function assertPrivateFile(path: string, expected: number): Promise<void> {
  const info = await stat(path);
  if (modeBits(info.mode) !== expected) {
    throw new Error("FINNOTECH_FILE_PERMISSIONS_INVALID");
  }
}

async function readSecretFile(path: string): Promise<string | null> {
  if (!(await fileExists(path))) return null;
  await assertPrivateFile(path, FINNOTECH_SECRET_MODE);
  const raw = await readFile(path, "utf8");
  const value = raw.replace(/\r?\n$/, "");
  return value.length > 0 ? value : null;
}

function parseStored(raw: string): FinnotechStoredSettings {
  const parsed = JSON.parse(raw) as Partial<FinnotechStoredSettings> & {
    credentialVersion?: number;
    configVersion?: number;
  };
  const environment =
    parsed.environment === "production" || parsed.environment === "sandbox"
      ? parsed.environment
      : "";
  const services = { ...EMPTY_SERVICES };
  for (const key of FINNOTECH_SERVICE_KEYS) {
    services[key] = parsed.services?.[key] === true;
  }
  const credentialVersion = Number(parsed.credentialVersion) || 0;
  const configVersion =
    parsed.configVersion == null ? credentialVersion : Number(parsed.configVersion) || 0;
  return {
    clientId: typeof parsed.clientId === "string" ? parsed.clientId : "",
    nid: typeof parsed.nid === "string" ? parsed.nid : "",
    environment,
    configVersion,
    credentialVersion,
    smsFrom: typeof parsed.smsFrom === "string" ? parsed.smsFrom : "",
    templateId: typeof parsed.templateId === "string" ? parsed.templateId : "",
    services,
    secretFingerprint:
      typeof parsed.secretFingerprint === "string" ? parsed.secretFingerprint : "",
  };
}

async function readStoredFile(path: string): Promise<FinnotechStoredSettings | null> {
  if (!(await fileExists(path))) return null;
  await assertPrivateFile(path, FINNOTECH_SETTINGS_MODE);
  return parseStored(await readFile(path, "utf8"));
}

function pairConsistent(stored: FinnotechStoredSettings | null, secret: string | null): boolean {
  if (!stored) return secret == null;
  if (!stored.secretFingerprint) return true;
  if (!secret) return false;
  return fingerprintFinnotechSecret(secret) === stored.secretFingerprint;
}

async function replaceFile(from: string, to: string, mode: number): Promise<void> {
  await rename(from, to);
  await chmod(to, mode);
  await assertPrivateFile(to, mode);
}

/**
 * Completes or discards a staged publication so readers never observe a mismatched pair.
 * Writer-only: identity-service must not call this on a read-only mount.
 * Does not log secret material.
 */
export async function recoverFinnotechPublication(): Promise<void> {
  const settingsPath = finnotechSettingsPath();
  const secretPath = finnotechSecretPath();
  if (!settingsPath || !secretPath) return;

  const settingsNext = `${settingsPath}.next`;
  const secretNext = `${secretPath}.next`;
  const stored = await readStoredFile(settingsPath);
  const secret = await readSecretFile(secretPath);

  if (!pairConsistent(stored, secret)) {
    const stagedSecret = await readSecretFile(secretNext);
    if (stored?.secretFingerprint && stagedSecret && fingerprintFinnotechSecret(stagedSecret) === stored.secretFingerprint) {
      await replaceFile(secretNext, secretPath, FINNOTECH_SECRET_MODE);
    } else {
      throw new Error("FINNOTECH_CONFIG_INCONSISTENT");
    }
  }

  if ((await fileExists(settingsNext)) || (await fileExists(secretNext))) {
    try {
      await unlink(settingsNext);
    } catch {
      // Leftover staged settings are discarded after the published pair is consistent.
    }
    try {
      await unlink(secretNext);
    } catch {
      // Leftover staged secret is discarded after the published pair is consistent.
    }
  }
}

/**
 * Read-only consumption of the Admin-published Finnotech files.
 * Missing, unreadable, or inconsistent files fail closed.
 * Does not rename, unlink, or chmod; recovery stays with the Admin writer.
 */
export async function loadFinnotechRuntimeConfig(): Promise<FinnotechRuntimeConfig | null> {
  const settingsPath = finnotechSettingsPath();
  const secretPath = finnotechSecretPath();
  if (!settingsPath || !secretPath) return null;
  const stored = await readStoredFile(settingsPath);
  const secret = await readSecretFile(secretPath);
  if (!stored || !secret) return null;
  if (!pairConsistent(stored, secret)) {
    throw new Error("FINNOTECH_CONFIG_INCONSISTENT");
  }
  if (!stored.clientId || !stored.nid || !stored.environment) return null;
  if (!(stored.environment in FINNOTECH_HOSTS)) {
    throw new Error("FINNOTECH_CONFIG_INCONSISTENT");
  }
  const again = await readStoredFile(settingsPath);
  if (!again || again.configVersion !== stored.configVersion) {
    return loadFinnotechRuntimeConfig();
  }
  return {
    clientId: stored.clientId,
    nid: stored.nid,
    environment: stored.environment,
    host: FINNOTECH_HOSTS[stored.environment],
    configVersion: stored.configVersion,
    credentialVersion: stored.credentialVersion,
    smsFrom: stored.smsFrom,
    templateId: stored.templateId,
    services: stored.services,
    secret,
  };
}

export async function finnotechCredentialsConfigured(): Promise<boolean> {
  try {
    return (await loadFinnotechRuntimeConfig()) != null;
  } catch {
    return false;
  }
}
