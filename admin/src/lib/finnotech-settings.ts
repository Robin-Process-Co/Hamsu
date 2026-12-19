import { chmod, mkdir, open, readFile, rename, stat, unlink, writeFile } from "fs/promises";
import { dirname } from "path";
import { writeAdminAudit } from "./admin-audit";

type AuditWriter = typeof writeAdminAudit;
let auditWriter: AuditWriter = writeAdminAudit;

/** Test-only audit replacement so isolated file tests do not need the Admin database. */
export function setFinnotechAuditWriter(next: AuditWriter | null): void {
  auditWriter = next ?? writeAdminAudit;
}

let settingsWriteFault = false;

/** Test-only fault used to verify secret recovery after a failed settings write. */
export function setFinnotechSettingsWriteFault(next: boolean): void {
  settingsWriteFault = next;
}

/** Approved Finnotech hosts only (D-139). Arbitrary hosts are rejected. */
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
};

export const FINNOTECH_VERIFIED_SCOPES = FINNOTECH_SERVICE_KEYS.map(
  (key) => FINNOTECH_SERVICE_SCOPES[key],
);

export type ReadinessFlag = "yes" | "no" | "unknown";

export type FinnotechServiceStatus = {
  configured: ReadinessFlag;
  credentialCheck: ReadinessFlag;
  contractEntitlement: ReadinessFlag;
  serviceEnabled: boolean;
  operationalVerification: ReadinessFlag;
};

export type FinnotechPublicSettings = {
  clientId: string;
  nidConfigured: boolean;
  nidMasked: string | null;
  environment: FinnotechEnvironment | null;
  host: string | null;
  credentialVersion: number;
  secretConfigured: boolean;
  secureStorageReady: boolean;
  secureStorageMessage?: string;
  services: Record<FinnotechServiceKey, boolean>;
  serviceStatus: Record<FinnotechServiceKey, FinnotechServiceStatus>;
  smsFrom: string;
  templateId: string;
  smsConfigured: boolean;
  configured: boolean;
  credentialCheck: ReadinessFlag;
  entitled: ReadinessFlag;
  operational: ReadinessFlag;
};

type StoredSettings = {
  clientId: string;
  nid: string;
  environment: FinnotechEnvironment | "";
  credentialVersion: number;
  smsFrom: string;
  templateId: string;
  services: Record<FinnotechServiceKey, boolean>;
};

const EMPTY_SERVICES: Record<FinnotechServiceKey, boolean> = {
  shahkar: false,
  smsOtp: false,
  visualKyc: false,
  companyInfo: false,
  boardMembers: false,
  authorizedSignatories: false,
  membershipMatch: false,
};

const SECRET_MODE = 0o600;
const SETTINGS_MODE = 0o640;
const LOCK_WAIT_MS = 2_000;

function settingsPath(): string | undefined {
  return process.env.FINNOTECH_SETTINGS_PATH?.trim() || undefined;
}

function secretPath(): string | undefined {
  return process.env.FINNOTECH_CLIENT_SECRET_PATH?.trim() || undefined;
}

function storageReady(): boolean {
  return Boolean(settingsPath() && secretPath());
}

function emptyStored(): StoredSettings {
  return {
    clientId: "",
    nid: "",
    environment: "",
    credentialVersion: 0,
    smsFrom: "",
    templateId: "",
    services: { ...EMPTY_SERVICES },
  };
}

function modeBits(mode: number): number {
  return mode & 0o777;
}

async function assertPrivateFile(path: string, expected: number): Promise<void> {
  const info = await stat(path);
  if (modeBits(info.mode) !== expected) {
    throw new Error("FINNOTECH_FILE_PERMISSIONS_INVALID");
  }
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

async function readSecret(): Promise<string | null> {
  const path = secretPath();
  if (!path) return null;
  if (!(await fileExists(path))) return null;
  await assertPrivateFile(path, SECRET_MODE);
  const raw = await readFile(/*turbopackIgnore: true*/ path, "utf8");
  const value = raw.replace(/\r?\n$/, "");
  return value.length > 0 ? value : null;
}

async function writeSecret(secret: string): Promise<void> {
  const path = secretPath();
  if (!path) throw new Error("FINNOTECH_SECRET_PATH_UNCONFIGURED");
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(tmp, secret, { encoding: "utf8", mode: SECRET_MODE });
  await chmod(tmp, SECRET_MODE);
  await rename(tmp, path);
  await chmod(path, SECRET_MODE);
  await assertPrivateFile(path, SECRET_MODE);
}

async function restoreSecret(previous: string | null): Promise<void> {
  const path = secretPath();
  if (!path) return;
  if (previous == null) {
    try {
      await unlink(path);
    } catch {
      // Missing file is the restored empty state.
    }
    return;
  }
  await writeSecret(previous);
}

async function readStored(): Promise<StoredSettings> {
  const path = settingsPath();
  if (!path) return emptyStored();
  if (!(await fileExists(path))) return emptyStored();
  await assertPrivateFile(path, SETTINGS_MODE);
  try {
    const parsed = JSON.parse(await readFile(/*turbopackIgnore: true*/ path, "utf8")) as Partial<StoredSettings>;
    const environment =
      parsed.environment === "production" || parsed.environment === "sandbox"
        ? parsed.environment
        : "";
    const services = { ...EMPTY_SERVICES };
    for (const key of FINNOTECH_SERVICE_KEYS) {
      services[key] = parsed.services?.[key] === true;
    }
    return {
      clientId: typeof parsed.clientId === "string" ? parsed.clientId : "",
      nid: typeof parsed.nid === "string" ? parsed.nid : "",
      environment,
      credentialVersion: Number(parsed.credentialVersion) || 0,
      smsFrom: typeof parsed.smsFrom === "string" ? parsed.smsFrom : "",
      templateId: typeof parsed.templateId === "string" ? parsed.templateId : "",
      services,
    };
  } catch (err) {
    if (err instanceof Error && err.message === "FINNOTECH_FILE_PERMISSIONS_INVALID") {
      throw err;
    }
    throw new Error("FINNOTECH_SETTINGS_UNREADABLE");
  }
}

async function writeStored(stored: StoredSettings): Promise<void> {
  if (settingsWriteFault) throw new Error("FINNOTECH_UPDATE_FAILED");
  const path = settingsPath();
  if (!path) throw new Error("FINNOTECH_SETTINGS_PATH_UNCONFIGURED");
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(tmp, JSON.stringify(stored), { encoding: "utf8", mode: SETTINGS_MODE });
  await chmod(tmp, SETTINGS_MODE);
  await rename(tmp, path);
  await chmod(path, SETTINGS_MODE);
  await assertPrivateFile(path, SETTINGS_MODE);
}

async function withSettingsLock<T>(work: () => Promise<T>): Promise<T> {
  const path = settingsPath();
  if (!path) throw new Error("FINNOTECH_STORAGE_UNCONFIGURED");
  const lockPath = `${path}.lock`;
  await mkdir(dirname(path), { recursive: true });
  const started = Date.now();
  let handle: Awaited<ReturnType<typeof open>> | null = null;
  while (!handle) {
    try {
      handle = await open(lockPath, "wx", SECRET_MODE);
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code !== "EEXIST") {
        throw new Error("FINNOTECH_UPDATE_CONFLICT");
      }
      try {
        const lockInfo = await stat(lockPath);
        if (Date.now() - lockInfo.mtimeMs > LOCK_WAIT_MS) {
          await unlink(lockPath);
          continue;
        }
      } catch {
        // The lock disappeared between the exclusive create and this read.
      }
      if (Date.now() - started > LOCK_WAIT_MS) {
        throw new Error("FINNOTECH_UPDATE_CONFLICT");
      }
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
  }
  try {
    return await work();
  } finally {
    await handle.close();
    try {
      await unlink(lockPath);
    } catch {
      // A leftover lock is recovered on the next exclusive create timeout.
    }
  }
}

function maskNid(nid: string): string | null {
  if (!/^\d{10}$/.test(nid)) return null;
  return `********${nid.slice(-2)}`;
}

function unknownStatus(enabled: boolean, configured: boolean): FinnotechServiceStatus {
  return {
    configured: configured ? "yes" : "no",
    credentialCheck: "unknown",
    contractEntitlement: "unknown",
    serviceEnabled: enabled,
    operationalVerification: "unknown",
  };
}

function toPublic(stored: StoredSettings, secretConfigured: boolean): FinnotechPublicSettings {
  const ready = storageReady();
  const credentialsConfigured = Boolean(
    stored.clientId && stored.nid && stored.environment && secretConfigured,
  );
  const smsConfigured = Boolean(stored.smsFrom);
  const serviceStatus = {} as Record<FinnotechServiceKey, FinnotechServiceStatus>;
  for (const key of FINNOTECH_SERVICE_KEYS) {
    const configured =
      key === "smsOtp" ? credentialsConfigured && smsConfigured : credentialsConfigured;
    serviceStatus[key] = unknownStatus(stored.services[key], configured);
  }
  return {
    clientId: stored.clientId,
    nidConfigured: /^\d{10}$/.test(stored.nid),
    nidMasked: maskNid(stored.nid),
    environment: stored.environment || null,
    host: stored.environment ? FINNOTECH_HOSTS[stored.environment] : null,
    credentialVersion: stored.credentialVersion,
    secretConfigured,
    secureStorageReady: ready,
    secureStorageMessage: ready ? undefined : "ذخیره‌سازی امن فین‌تک آماده نیست.",
    services: stored.services,
    serviceStatus,
    smsFrom: stored.smsFrom,
    templateId: stored.templateId,
    smsConfigured,
    configured: credentialsConfigured,
    credentialCheck: "unknown",
    entitled: "unknown",
    operational: "unknown",
  };
}

export function hostForEnvironment(environment: string): string | null {
  if (environment === "production" || environment === "sandbox") {
    return FINNOTECH_HOSTS[environment];
  }
  return null;
}

export function isApprovedFinnotechHost(host: string): boolean {
  return host === FINNOTECH_HOSTS.production || host === FINNOTECH_HOSTS.sandbox;
}

/** Reloads non-secret settings and secret presence from disk on every call. */
export async function getFinnotechPublicSettings(): Promise<FinnotechPublicSettings> {
  const stored = await readStored();
  return toPublic(stored, Boolean(await readSecret()));
}

export async function loadFinnotechSecrets(): Promise<{
  clientId: string;
  secret: string;
  nid: string;
  environment: FinnotechEnvironment;
  credentialVersion: number;
} | null> {
  const stored = await readStored();
  const secret = await readSecret();
  if (!stored.clientId || !stored.nid || !stored.environment || !secret) return null;
  return {
    clientId: stored.clientId,
    secret,
    nid: stored.nid,
    environment: stored.environment,
    credentialVersion: stored.credentialVersion,
  };
}

export async function updateFinnotechSettings(input: {
  actorId: string;
  ipAddress?: string;
  clientId: string;
  nid?: string;
  environment: FinnotechEnvironment | "";
  host?: string;
  secret?: string;
  smsFrom?: string;
  templateId?: string;
  services: Record<FinnotechServiceKey, boolean>;
  expectedVersion?: number;
}): Promise<FinnotechPublicSettings> {
  if (!storageReady()) throw new Error("FINNOTECH_STORAGE_UNCONFIGURED");
  return withSettingsLock(async () => {
    const current = await readStored();
    if (
      typeof input.expectedVersion === "number" &&
      input.expectedVersion !== current.credentialVersion
    ) {
      throw new Error("FINNOTECH_UPDATE_CONFLICT");
    }
    const clientId = input.clientId.trim();
    if (clientId.length > 128 || /\s/.test(clientId)) {
      throw new Error("FINNOTECH_CLIENT_ID_INVALID");
    }
    let nid = current.nid;
    if (typeof input.nid === "string" && input.nid.trim().length > 0) {
      if (!/^\d{10}$/.test(input.nid.trim())) throw new Error("FINNOTECH_NID_INVALID");
      nid = input.nid.trim();
    }
    const environment = input.environment;
    if (environment && !(environment in FINNOTECH_HOSTS)) {
      throw new Error("FINNOTECH_ENVIRONMENT_INVALID");
    }
    if (typeof input.host === "string" && input.host.trim()) {
      const derived = environment ? FINNOTECH_HOSTS[environment] : "";
      if (!isApprovedFinnotechHost(input.host.trim()) || input.host.trim() !== derived) {
        throw new Error("FINNOTECH_HOST_INVALID");
      }
    }
    const secretProvided = typeof input.secret === "string" && input.secret.length > 0;
    if (secretProvided && input.secret!.length > 512) {
      throw new Error("FINNOTECH_SECRET_INVALID");
    }
    const credentialsChanged =
      clientId !== current.clientId ||
      nid !== current.nid ||
      environment !== current.environment ||
      secretProvided;
    const services = { ...EMPTY_SERVICES };
    for (const key of FINNOTECH_SERVICE_KEYS) {
      services[key] = input.services[key] === true;
    }
    const next: StoredSettings = {
      clientId,
      nid,
      environment,
      credentialVersion: current.credentialVersion + (credentialsChanged ? 1 : 0),
      services,
      smsFrom: sanitizeSender(input.smsFrom, current.smsFrom),
      templateId: sanitizeTemplate(input.templateId, current.templateId),
    };
    const previousSecret = await readSecret();
    try {
      if (secretProvided) await writeSecret(input.secret!);
      await writeStored(next);
    } catch (err) {
      if (secretProvided) {
        try {
          await restoreSecret(previousSecret);
        } catch {
          throw new Error("FINNOTECH_UPDATE_RECOVERY_FAILED");
        }
      }
      throw err instanceof Error ? err : new Error("FINNOTECH_UPDATE_FAILED");
    }
    await auditWriter({
      adminActorId: input.actorId,
      action: "admin.finnotech.update",
      status: "success",
      targetResourceId: "finnotech:default",
      ipAddress: input.ipAddress,
      detail: {
        settingsVersion: next.credentialVersion,
        authMaterialUpdated: secretProvided,
        environment: next.environment || "unset",
        services: next.services,
        senderConfigured: Boolean(next.smsFrom),
        templateConfigured: Boolean(next.templateId),
      },
    });
    return toPublic(next, Boolean(await readSecret()));
  });
}

export function publicFinnotechError(err: unknown): { status: number; code: string; message: string } {
  const code = err instanceof Error ? err.message : "FINNOTECH_UPDATE_FAILED";
  if (code === "FINNOTECH_STORAGE_UNCONFIGURED" || code === "FINNOTECH_SECRET_PATH_UNCONFIGURED" || code === "FINNOTECH_SETTINGS_PATH_UNCONFIGURED") {
    return { status: 503, code, message: "ذخیره‌سازی امن فین‌تک آماده نیست." };
  }
  if (code === "FINNOTECH_UPDATE_CONFLICT") {
    return { status: 409, code, message: "تنظیمات هم‌زمان تغییر کرده است. صفحه را دوباره بارگذاری کنید." };
  }
  if (code === "FINNOTECH_FILE_PERMISSIONS_INVALID") {
    return { status: 503, code, message: "مجوز فایل پیکربندی فین‌تک معتبر نیست." };
  }
  if (code === "FINNOTECH_SETTINGS_UNREADABLE") {
    return { status: 503, code, message: "خواندن تنظیمات فین‌تک ممکن نشد." };
  }
  if (code === "FINNOTECH_UPDATE_RECOVERY_FAILED") {
    return { status: 500, code, message: "ذخیره ناموفق بود و بازیابی کامل انجام نشد." };
  }
  if (
    code === "FINNOTECH_NID_INVALID" ||
    code === "FINNOTECH_CLIENT_ID_INVALID" ||
    code === "FINNOTECH_ENVIRONMENT_INVALID" ||
    code === "FINNOTECH_HOST_INVALID" ||
    code === "FINNOTECH_SECRET_INVALID" ||
    code === "FINNOTECH_SENDER_INVALID" ||
    code === "FINNOTECH_TEMPLATE_INVALID"
  ) {
    return { status: 400, code, message: "تنظیمات فین‌تک پذیرفته نشد." };
  }
  return { status: 500, code: "FINNOTECH_UPDATE_FAILED", message: "تنظیمات فین‌تک ذخیره نشد." };
}

function sanitizeSender(value: string | undefined, current: string): string {
  if (typeof value !== "string") return current;
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed.length > 32 || /[\s\r\n]/.test(trimmed)) throw new Error("FINNOTECH_SENDER_INVALID");
  return trimmed;
}

function sanitizeTemplate(value: string | undefined, current: string): string {
  if (typeof value !== "string") return current;
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed.length > 64 || /\s/.test(trimmed)) throw new Error("FINNOTECH_TEMPLATE_INVALID");
  return trimmed;
}
