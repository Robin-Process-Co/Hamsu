import { createHash, randomBytes } from "crypto";
import { existsSync } from "fs";
import { chmod, link, mkdir, open, readFile, rename, stat, unlink } from "fs/promises";
import { dirname } from "path";
import { writeAdminAudit } from "./admin-audit";

type AuditWriter = typeof writeAdminAudit;
let auditWriter: AuditWriter = writeAdminAudit;

/** Test-only audit replacement so isolated file tests do not need the Admin database. */
export function setFinnotechAuditWriter(next: AuditWriter | null): void {
  auditWriter = next ?? writeAdminAudit;
}

let settingsWriteFault = false;
let crashAfterSecretStage = false;
let crashAfterSettingsPublish = false;
let writerHoldAfterStageMs = 0;
let writerHoldAfterSettingsPublishMs = 0;
let releaseHoldMs = 0;

/** Test-only fault used to verify secret recovery after a failed settings write. */
export function setFinnotechSettingsWriteFault(next: boolean): void {
  settingsWriteFault = next;
}

/** Test-only crash after staged files exist and before settings publication. */
export function setFinnotechCrashAfterSecretStage(next: boolean): void {
  crashAfterSecretStage = next;
}

/** Test-only crash after settings publication and before secret publication. */
export function setFinnotechCrashAfterSettingsPublish(next: boolean): void {
  crashAfterSettingsPublish = next;
}

/** Test-only hold after staged files exist and before settings publication. */
export function setFinnotechWriterHoldAfterStageMs(next: number): void {
  writerHoldAfterStageMs = next;
}

/** Test-only hold after settings publication and before secret publication. */
export function setFinnotechWriterHoldAfterSettingsPublishMs(next: number): void {
  writerHoldAfterSettingsPublishMs = next;
}

/** Test-only hold after publication work and before lock release. */
export function setFinnotechReleaseHoldMs(next: number): void {
  releaseHoldMs = next;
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

export const FINNOTECH_VERIFIED_SCOPES = FINNOTECH_SERVICE_KEYS.map(
  (key) => FINNOTECH_SERVICE_SCOPES[key],
);

export type ReadinessFlag = "yes" | "no" | "unknown";

export type FinnotechServiceStatus = {
  /** False while the provider has not confirmed the operation's request semantics. */
  contractConfirmed: boolean;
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
  configVersion: number;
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
  configVersion: number;
  credentialVersion: number;
  smsFrom: string;
  templateId: string;
  services: Record<FinnotechServiceKey, boolean>;
  secretFingerprint: string;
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

const SECRET_MODE = 0o600;
const SETTINGS_MODE = 0o640;
const LOCK_WAIT_MS = 2_000;
const LOCK_POLL_MS = 40;

type LockRecord = {
  pid: number;
  token: string;
  starttime: string;
};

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
    configVersion: 0,
    credentialVersion: 0,
    smsFrom: "",
    templateId: "",
    services: { ...EMPTY_SERVICES },
    secretFingerprint: "",
  };
}

function fingerprintSecret(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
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

async function syncWrite(path: string, body: string, mode: number): Promise<void> {
  const handle = await open(path, "w", mode);
  try {
    await handle.writeFile(body, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  await chmod(path, mode);
  await assertPrivateFile(path, mode);
}

async function readSecretFrom(path: string): Promise<string | null> {
  if (!(await fileExists(path))) return null;
  await assertPrivateFile(path, SECRET_MODE);
  const raw = await readFile(/*turbopackIgnore: true*/ path, "utf8");
  const value = raw.replace(/\r?\n$/, "");
  return value.length > 0 ? value : null;
}

function parseStored(raw: string): StoredSettings {
  const parsed = JSON.parse(raw) as Partial<StoredSettings>;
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

async function readStoredFrom(path: string): Promise<StoredSettings | null> {
  if (!(await fileExists(path))) return null;
  await assertPrivateFile(path, SETTINGS_MODE);
  try {
    return parseStored(await readFile(/*turbopackIgnore: true*/ path, "utf8"));
  } catch (err) {
    if (err instanceof Error && err.message === "FINNOTECH_FILE_PERMISSIONS_INVALID") {
      throw err;
    }
    throw new Error("FINNOTECH_SETTINGS_UNREADABLE");
  }
}

function pairConsistent(stored: StoredSettings | null, secret: string | null): boolean {
  if (!stored) return secret == null;
  if (!stored.secretFingerprint) return true;
  if (!secret) return false;
  return fingerprintSecret(secret) === stored.secretFingerprint;
}

async function replacePublished(from: string, to: string, mode: number): Promise<void> {
  await rename(from, to);
  await chmod(to, mode);
  await assertPrivateFile(to, mode);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Test-only gate. When FINNOTECH_TEST_HOLD_DIR is set and contains a file named
 * after the gate, the writer waits at that point until the test removes the file.
 * This makes concurrency tests independent of process start-up time. Production
 * never sets FINNOTECH_TEST_HOLD_DIR, so the gate returns immediately.
 */
async function holdAtTestGate(gate: "after-stage" | "after-settings-publish" | "before-release"): Promise<void> {
  const dir = process.env.FINNOTECH_TEST_HOLD_DIR;
  if (!dir) return;
  const gateFile = `${dir}/${gate}`;
  while (existsSync(gateFile)) {
    await sleep(20);
  }
}

/**
 * Recovers a consistent published generation after interruption.
 * Writer-lock only: readers must never rename or unlink staged files.
 */
async function recoverFinnotechPublicationUnlocked(): Promise<void> {
  const settings = settingsPath();
  const secretFile = secretPath();
  if (!settings || !secretFile) return;
  const settingsNext = `${settings}.next`;
  const secretNext = `${secretFile}.next`;
  const stored = await readStoredFrom(settings);
  const secret = await readSecretFrom(secretFile);

  if (!pairConsistent(stored, secret)) {
    const stagedSecret = await readSecretFrom(secretNext);
    if (
      stored?.secretFingerprint &&
      stagedSecret &&
      fingerprintSecret(stagedSecret) === stored.secretFingerprint
    ) {
      await replacePublished(secretNext, secretFile, SECRET_MODE);
    } else {
      throw new Error("FINNOTECH_CONFIG_INCONSISTENT");
    }
  }

  for (const leftover of [settingsNext, secretNext]) {
    try {
      await unlink(leftover);
    } catch {
      // No staged file remains.
    }
  }
}

/** Writer recovery after process interruption. Ordinary readers must not call this. */
export async function recoverFinnotechPublication(): Promise<void> {
  await withSettingsLock(async () => {
    await recoverFinnotechPublicationUnlocked();
  });
}

async function readSecret(): Promise<string | null> {
  const path = secretPath();
  if (!path) return null;
  return readSecretFrom(path);
}

async function readStored(): Promise<StoredSettings> {
  const path = settingsPath();
  if (!path) return emptyStored();
  return (await readStoredFrom(path)) ?? emptyStored();
}

async function readConsistentPair(
  attempt = 0,
): Promise<{ stored: StoredSettings; secret: string | null }> {
  const stored = await readStored();
  const secret = await readSecret();
  if (!pairConsistent(stored, secret)) {
    throw new Error("FINNOTECH_CONFIG_INCONSISTENT");
  }
  const again = await readStored();
  if (again.configVersion !== stored.configVersion) {
    if (attempt >= 8) throw new Error("FINNOTECH_CONFIG_INCONSISTENT");
    return readConsistentPair(attempt + 1);
  }
  return { stored, secret };
}

async function publishGeneration(stored: StoredSettings, secret: string | null): Promise<void> {
  if (settingsWriteFault) throw new Error("FINNOTECH_UPDATE_FAILED");
  const settings = settingsPath();
  const secretFile = secretPath();
  if (!settings || !secretFile) throw new Error("FINNOTECH_STORAGE_UNCONFIGURED");
  await mkdir(dirname(settings), { recursive: true });
  await mkdir(dirname(secretFile), { recursive: true });

  const settingsNext = `${settings}.next`;
  const secretNext = `${secretFile}.next`;
  if (secret) {
    await syncWrite(secretNext, secret, SECRET_MODE);
  }
  const published: StoredSettings = {
    ...stored,
    secretFingerprint: secret ? fingerprintSecret(secret) : "",
  };
  await syncWrite(settingsNext, JSON.stringify(published), SETTINGS_MODE);
  if (crashAfterSecretStage) {
    process.exit(91);
  }
  if (writerHoldAfterStageMs > 0) {
    await sleep(writerHoldAfterStageMs);
  }
  await holdAtTestGate("after-stage");
  await replacePublished(settingsNext, settings, SETTINGS_MODE);
  if (crashAfterSettingsPublish) {
    process.exit(92);
  }
  if (writerHoldAfterSettingsPublishMs > 0) {
    await sleep(writerHoldAfterSettingsPublishMs);
  }
  await holdAtTestGate("after-settings-publish");
  if (secret) {
    await replacePublished(secretNext, secretFile, SECRET_MODE);
  }
}

async function readProcessStarttime(pid: number): Promise<string | null> {
  try {
    const raw = await readFile(`/proc/${pid}/stat`, "utf8");
    const close = raw.lastIndexOf(")");
    if (close < 0) return null;
    const fields = raw.slice(close + 2).trim().split(/\s+/);
    return fields[19] || null;
  } catch {
    return null;
  }
}

async function ownerAlive(record: LockRecord): Promise<boolean> {
  if (!Number.isInteger(record.pid) || record.pid <= 0) return false;
  try {
    process.kill(record.pid, 0);
  } catch (err) {
    if ((err as { code?: string }).code === "ESRCH") return false;
  }
  const starttime = await readProcessStarttime(record.pid);
  if (!starttime) return true;
  if (!record.starttime) return true;
  return starttime === record.starttime;
}

async function readLockRecord(lockPath: string): Promise<LockRecord | null> {
  try {
    const parsed = JSON.parse(await readFile(lockPath, "utf8")) as Partial<LockRecord>;
    if (
      typeof parsed.pid !== "number" ||
      typeof parsed.token !== "string" ||
      typeof parsed.starttime !== "string"
    ) {
      return null;
    }
    return { pid: parsed.pid, token: parsed.token, starttime: parsed.starttime };
  } catch (err) {
    if ((err as { code?: string }).code === "ENOENT") return null;
    return null;
  }
}

async function createOwnedLock(lockPath: string, record: LockRecord): Promise<boolean> {
  const pending = `${lockPath}.${record.token}`;
  const handle = await open(pending, "wx", SECRET_MODE);
  try {
    await handle.writeFile(JSON.stringify(record), "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await link(pending, lockPath);
    return true;
  } catch (err) {
    if ((err as { code?: string }).code === "EEXIST") return false;
    throw err;
  } finally {
    try {
      await unlink(pending);
    } catch {
      // The pending owner record is no longer needed.
    }
  }
}

async function newLockRecord(): Promise<LockRecord> {
  return {
    pid: process.pid,
    token: randomBytes(16).toString("hex"),
    starttime: (await readProcessStarttime(process.pid)) || "",
  };
}

async function discardAbandonedRecord(path: string, observed: LockRecord | null): Promise<void> {
  const tomb = `${path}.${randomBytes(8).toString("hex")}.dead`;
  try {
    await rename(path, tomb);
  } catch (err) {
    if ((err as { code?: string }).code === "ENOENT") return;
    throw err;
  }
  const moved = await readLockRecord(tomb);
  const keep =
    Boolean(observed && moved && moved.token !== observed.token) ||
    Boolean(moved && (await ownerAlive(moved)));
  if (keep) {
    try {
      await link(tomb, path);
    } catch {
      // A newer record already occupies the path.
    }
  }
  try {
    await unlink(tomb);
  } catch {
    // The isolated abandoned record is no longer needed.
  }
}

async function reclaimAbandonedLock(lockPath: string, observed: LockRecord | null): Promise<void> {
  const reclaimPath = `${lockPath}.reclaim`;
  const reclaimRecord = await newLockRecord();
  const claimed = await createOwnedLock(reclaimPath, reclaimRecord);
  if (!claimed) {
    const existing = await readLockRecord(reclaimPath);
    if (!existing || !(await ownerAlive(existing))) {
      await discardAbandonedRecord(reclaimPath, existing);
    }
    return;
  }
  try {
    const current = await readLockRecord(lockPath);
    if (observed && current && current.token !== observed.token) return;
    if (current && (await ownerAlive(current))) return;
    if (!current && !(await fileExists(lockPath))) return;
    try {
      await unlink(lockPath);
    } catch {
      // Another process already removed the abandoned lock.
    }
  } finally {
    await releaseOwnedLock(reclaimPath, reclaimRecord.token);
  }
}

async function releaseOwnedLock(lockPath: string, token: string): Promise<void> {
  const current = await readLockRecord(lockPath);
  if (!current || current.token !== token) return;
  try {
    await unlink(lockPath);
  } catch {
    // The owned lock was already removed.
  }
}

async function withSettingsLock<T>(work: () => Promise<T>): Promise<T> {
  const path = settingsPath();
  if (!path) throw new Error("FINNOTECH_STORAGE_UNCONFIGURED");
  const lockPath = `${path}.lock`;
  await mkdir(dirname(path), { recursive: true });
  const record = await newLockRecord();
  const started = Date.now();
  let owned = false;
  while (!owned) {
    owned = await createOwnedLock(lockPath, record);
    if (owned) break;
    const current = await readLockRecord(lockPath);
    if (!current || !(await ownerAlive(current))) {
      await reclaimAbandonedLock(lockPath, current);
    }
    if (Date.now() - started > LOCK_WAIT_MS) {
      throw new Error("FINNOTECH_UPDATE_CONFLICT");
    }
    await sleep(LOCK_POLL_MS);
  }
  try {
    return await work();
  } finally {
    if (releaseHoldMs > 0) {
      await sleep(releaseHoldMs);
    }
    await holdAtTestGate("before-release");
    await releaseOwnedLock(lockPath, record.token);
  }
}

function maskNid(nid: string): string | null {
  if (!/^\d{10}$/.test(nid)) return null;
  return `********${nid.slice(-2)}`;
}

function unknownStatus(enabled: boolean, configured: boolean, contractConfirmed = true): FinnotechServiceStatus {
  return {
    contractConfirmed,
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
    serviceStatus[key] = unknownStatus(stored.services[key], configured, !finnotechContractPending(key));
  }
  return {
    clientId: stored.clientId,
    nidConfigured: /^\d{10}$/.test(stored.nid),
    nidMasked: maskNid(stored.nid),
    environment: stored.environment || null,
    host: stored.environment ? FINNOTECH_HOSTS[stored.environment] : null,
    configVersion: stored.configVersion,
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
  const { stored, secret } = await readConsistentPair();
  return toPublic(stored, Boolean(secret));
}

export async function loadFinnotechSecrets(): Promise<{
  clientId: string;
  secret: string;
  nid: string;
  environment: FinnotechEnvironment;
  configVersion: number;
  credentialVersion: number;
  services: Record<FinnotechServiceKey, boolean>;
} | null> {
  const { stored, secret } = await readConsistentPair();
  if (!stored.clientId || !stored.nid || !stored.environment || !secret) return null;
  return {
    clientId: stored.clientId,
    secret,
    nid: stored.nid,
    environment: stored.environment,
    configVersion: stored.configVersion,
    credentialVersion: stored.credentialVersion,
    services: stored.services,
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
    await recoverFinnotechPublicationUnlocked();
    const current = await readStored();
    const currentSecret = await readSecretFrom(secretPath()!);
    if (current.configVersion > 0 && typeof input.expectedVersion !== "number") {
      throw new Error("FINNOTECH_UPDATE_CONFLICT");
    }
    if (
      typeof input.expectedVersion === "number" &&
      input.expectedVersion !== current.configVersion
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
      if (input.services[key] === true && finnotechContractPending(key)) {
        throw new Error("FINNOTECH_SERVICE_CONTRACT_PENDING");
      }
      services[key] = input.services[key] === true;
    }
    const nextSecret = secretProvided ? input.secret! : currentSecret;
    const next: StoredSettings = {
      clientId,
      nid,
      environment,
      configVersion: current.configVersion + 1,
      credentialVersion: current.credentialVersion + (credentialsChanged ? 1 : 0),
      services,
      smsFrom: sanitizeSender(input.smsFrom, current.smsFrom),
      templateId: sanitizeTemplate(input.templateId, current.templateId),
      secretFingerprint: nextSecret ? fingerprintSecret(nextSecret) : "",
    };
    try {
      await publishGeneration(next, nextSecret);
    } catch (err) {
      throw err instanceof Error ? err : new Error("FINNOTECH_UPDATE_FAILED");
    }
    await auditWriter({
      adminActorId: input.actorId,
      action: "admin.finnotech.update",
      status: "success",
      targetResourceId: "finnotech:default",
      ipAddress: input.ipAddress,
      detail: {
        settingsVersion: next.configVersion,
        credentialVersion: next.credentialVersion,
        authMaterialUpdated: secretProvided,
        environment: next.environment || "unset",
        services: next.services,
        senderConfigured: Boolean(next.smsFrom),
        templateConfigured: Boolean(next.templateId),
      },
    });
    return toPublic(next, Boolean(nextSecret));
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
  if (code === "FINNOTECH_SETTINGS_UNREADABLE" || code === "FINNOTECH_CONFIG_INCONSISTENT") {
    return { status: 503, code, message: "خواندن تنظیمات فین‌تک ممکن نشد." };
  }
  if (code === "FINNOTECH_SERVICE_CONTRACT_PENDING") {
    return {
      status: 400,
      code,
      message: "تطبیق عضویت تا تأیید معنای legalId توسط فین‌تک قابل فعال‌سازی نیست.",
    };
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
