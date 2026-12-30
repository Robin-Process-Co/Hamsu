import Head from "next/head";
import { FormEvent, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/router";
import { AdminShell } from "../../../components/AdminShell";
import { Button } from "../../../components/ui/Button";
import { FieldGrid, SecretInput, SelectInput, TextInput } from "../../../components/ui/Field";
import { Fact, Facts, RecordSection, Settings as NarrowForm } from "../../../components/ui/Record";
import records from "../../../components/ui/Records.module.css";
import { Status, type StatusTone } from "../../../components/ui/Status";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { PANEL_OUTCOME_UNKNOWN, panelWriteError } from "../../../lib/panel-write";
import { TabPanel, Tabs, type TabItem } from "../../../components/ui/Tabs";
import { usePageTab, useUnsavedChangesGuard } from "../../../lib/use-page-tab";
import styles from "./finnotech.module.css";
import { formatAdminDateTime } from "../../../lib/admin-date";

const SERVICE_LABELS = {
  identificationInquiry: "استعلام هویت",
  shahkar: "تطبیق مالکیت موبایل (شاهکار)",
  smsShahkar: "تأیید پیامکی موبایل و کد ملی",
  smsOtp: "پیامک رمز یک‌بارمصرف (فینوتکست)",
  chaparMessaging: "پیام‌رسانی چاپار",
  deathStatusInquiry: "استعلام وضعیت حیات",
  visualKyc: "احراز تصویری",
  foreignerIdInquiry: "استعلام هویت اتباع خارجی",
  companyInfo: "اطلاعات شرکت",
  boardMembers: "اعضای هیئت‌مدیره",
  membershipMatch: "تطبیق عضویت",
  authorizedSignatories: "صاحبان امضای مجاز",
  ocr: "خواندن کارت ملی (OCR)",
} as const;

const SERVICE_SCOPES = {
  identificationInquiry: "kyc:identification-inquiry:get",
  shahkar: "facility:shahkar:get",
  smsShahkar: "kyc:sms-shahkar-send:get",
  smsOtp: "facility:finnotext-otp:post",
  chaparMessaging: "messaging:chapar:post",
  deathStatusInquiry: "kyc:death-status-inquiry:get",
  visualKyc: "kyc:compare-live-video-with-national-card-image:post",
  foreignerIdInquiry: "kyc:foreigner-id-inquiry:get",
  companyInfo: "kyb:company-info:get",
  boardMembers: "kyb:board-members:get",
  membershipMatch: "kyb:match-legal-id-with-members:get",
  authorizedSignatories: "kyb:authorized-signatories:get",
  ocr: "kyc:ocr-verification:post",
} as const;

type ServiceKey = keyof typeof SERVICE_LABELS;
type ReadinessFlag = "yes" | "no" | "unknown";
type AuthMode = "client_credentials" | "direct_token";
type Environment = "" | "sandbox" | "production";
type ServiceState =
  | "contract_clarification"
  | "not_contracted"
  | "not_configured"
  | "disabled"
  | "unavailable"
  | "operational"
  | "authenticated"
  | "enabled";

type ServiceStatus = {
  contractConfirmed: boolean;
  contracted: boolean;
  configured: ReadinessFlag;
  credentialCheck: ReadinessFlag;
  contractEntitlement: ReadinessFlag;
  serviceEnabled: boolean;
  operationalVerification: ReadinessFlag;
  state: ServiceState;
};

type ServiceReadiness = { lastCheckedAt: string | null; message: string | null; operationalAt: string | null };

type Settings = {
  authMode: AuthMode;
  clientId: string;
  nidConfigured: boolean;
  nidMasked: string | null;
  environment: "production" | "sandbox" | null;
  host: string | null;
  configVersion: number;
  credentialVersion: number;
  secretConfigured: boolean;
  accessTokenConfigured: boolean;
  token: {
    source: "bundle" | "rotated" | null;
    expiresAt: string | null;
    expired: boolean | null;
    scopes: string[] | null;
    refreshTokenConfigured: boolean;
  };
  refreshAvailable: boolean;
  clientCredentialsFallback: boolean;
  missingFields: string[];
  secureStorageReady: boolean;
  secureStorageMessage?: string;
  services: Record<ServiceKey, boolean>;
  serviceStatus: Record<ServiceKey, ServiceStatus>;
  readiness?: Record<ServiceKey, ServiceReadiness>;
  smsFrom: string;
  templateId: string;
  smsConfigured: boolean;
  configured: boolean;
  credentialCheck: ReadinessFlag;
  updatedAt: string | null;
};

type CheckResult = {
  credentialCheck: "succeeded" | "failed";
  scopeEntitled: boolean | "unknown";
  proves: string | null;
  message: string | null;
};

type TokenValidity = {
  present: boolean;
  source: "bundle" | "rotated" | null;
  expiresAt: string | null;
  expired: boolean | null;
  scopes: string[] | null;
  message: string;
};

type HistoryVersion = {
  version: number;
  createdAt: string;
  operation: string;
  actorId: string;
  restoredFrom: number | null;
  authMode: AuthMode | null;
  environment: string | null;
  changedFields: string[];
  servicesEnabled: number;
  available: boolean;
  current: boolean;
};

type AuditEntry = { at: string; actorId: string; action: string; status: string; reason: string | null };

const SERVICE_KEYS = Object.keys(SERVICE_LABELS) as ServiceKey[];

const EMPTY_SERVICES = Object.fromEntries(SERVICE_KEYS.map((key) => [key, false])) as Record<ServiceKey, boolean>;

const TAB_IDS = ["connection", "tokens", "services", "sms", "history"] as const;
type TabId = (typeof TAB_IDS)[number];

const TAB_LABELS: Record<TabId, string> = {
  connection: "اتصال",
  tokens: "توکن‌ها",
  services: "سرویس‌ها",
  sms: "پیامک",
  history: "تاریخچه",
};

/** Tabs whose fields are saved by the shared form action. */
const EDITABLE_TABS: readonly TabId[] = ["connection", "services", "sms"];

/** Element id of each validated field, in the order errors are focused. */
const FIELD_IDS = {
  clientId: "finnotech-client-id",
  secret: "finnotech-secret",
  nid: "finnotech-nid",
  accessToken: "finnotech-access-token",
  refreshToken: "finnotech-refresh-token",
  replace: "finnotech-replace",
} as const;
type FieldKey = keyof typeof FIELD_IDS;
const FIELD_ORDER = Object.keys(FIELD_IDS) as FieldKey[];

const FIELD_LABELS: Record<string, string> = {
  environment: "محیط",
  clientId: "شناسه برنامه",
  clientSecret: "گذرواژه برنامه",
  nid: "کد ملی فراخواننده",
  accessToken: "توکن دسترسی",
  refreshToken: "توکن تمدید",
  authMode: "روش احراز",
  smsFrom: "سرشماره پیامک",
  templateId: "شناسه قالب پیامک",
  services: "سرویس‌ها",
};

/** A state without a tone is a plain fact: nothing failed and nothing is waited for. */
const STATE_LABELS: Record<ServiceState, { label: string; tone: StatusTone | null }> = {
  operational: { label: "عملیاتی", tone: "good" },
  authenticated: { label: "احراز شده", tone: "wait" },
  enabled: { label: "فعال، بدون تأیید", tone: "wait" },
  disabled: { label: "غیرفعال", tone: null },
  not_configured: { label: "پیکربندی نشده", tone: null },
  unavailable: { label: "در دسترس نیست", tone: "bad" },
  not_contracted: { label: "خارج از قرارداد", tone: null },
  contract_clarification: { label: "نیازمند توضیح قرارداد", tone: "unsure" },
};

const OPERATION_LABELS: Record<string, string> = {
  create: "ایجاد",
  update: "ویرایش",
  replace: "جایگزینی اطلاعات اتصال",
  rollback: "بازگردانی",
  migrate: "انتقال",
};

/** Persian labels for the Finnotech audit actions; an unrecognised action never shows its code. */
const AUDIT_ACTION_LABELS: Record<string, string> = {
  "admin.finnotech.update": "ویرایش تنظیمات",
  "admin.finnotech.replace": "جایگزینی اطلاعات اتصال",
  "admin.finnotech.rollback": "بازگردانی نسخه",
  "admin.finnotech.credential": "بررسی اتصال",
  "admin.finnotech.token": "مدیریت توکن",
  "admin.finnotech.denied": "رد دسترسی",
};

/** Persian labels for the reason codes the Finnotech routes write into audit details. */
const AUDIT_REASON_LABELS: Record<string, string> = {
  FINNOTECH_TOKEN_REJECTED: "اطلاعات اتصال پذیرفته نشد",
  FINNOTECH_TOKEN_HTTP_FAILED: "خطای سرور فینوتک",
  FINNOTECH_TOKEN_REQUEST_REFUSED: "فینوتک درخواست را نپذیرفت",
  FINNOTECH_TOKEN_MALFORMED: "پاسخ نامعتبر فینوتک",
  FINNOTECH_TOKEN_NETWORK: "اتصال به فینوتک برقرار نشد",
  FINNOTECH_NETWORK_BLOCKED: "نشانی IP سرور مجاز نیست",
  FINNOTECH_TOKEN_STALE: "تنظیمات هم‌زمان تغییر کرد",
  FINNOTECH_REFRESH_UNAPPROVED: "تمدید توکن تأیید نشده است",
  FINNOTECH_REFRESH_UNAVAILABLE: "اطلاعات لازم برای تمدید ثبت نشده است",
  FINNOTECH_UPDATE_CONFLICT: "تغییر هم‌زمان تنظیمات",
  FINNOTECH_REPLACE_CONFIRMATION_REQUIRED: "جایگزینی تأیید نشد",
  FINNOTECH_ROLLBACK_INVALID: "نسخه برای بازگردانی در دسترس نیست",
  FINNOTECH_SERVICE_CONTRACT_PENDING: "قرارداد سرویس تأیید نشده است",
  FINNOTECH_STORAGE_UNCONFIGURED: "ذخیره‌سازی امن آماده نیست",
  FINNOTECH_UPDATE_FAILED: "نتیجهٔ ذخیره نامشخص است",
  VAULT_WRITE_UNCONFIRMED: "نتیجهٔ ذخیره نامشخص است",
  VAULT_UNAVAILABLE: "ذخیره‌سازی امن در دسترس نیست",
  VAULT_LOGIN_FAILED: "دسترسی به ذخیره‌سازی امن رد شد",
  VAULT_FORBIDDEN: "دسترسی به ذخیره‌سازی امن رد شد",
  VAULT_RESPONSE_INVALID: "پاسخ نامعتبر ذخیره‌سازی امن",
  NOT_CONFIGURED: "اطلاعات اتصال ثبت نشده است",
  NOT_CONTRACTED: "خارج از قرارداد",
  SCOPE_NOT_GRANTED: "سرویس در توکن نیست",
  CONTRACT_PENDING: "قرارداد سرویس تأیید نشده است",
  FORBIDDEN: "نبود مجوز",
  PERMISSION_LOOKUP_FAILED: "بررسی مجوز ممکن نشد",
  SETUP_INCOMPLETE: "راه‌اندازی حساب کامل نیست",
  CSRF_REJECTED: "درخواست از مبدأ نامعتبر",
  SECURE_CHANNEL_REQUIRED: "اتصال امن لازم است",
};

function flagLabel(value: ReadinessFlag | boolean): string {
  if (value === true || value === "yes") return "بله";
  if (value === false || value === "no") return "خیر";
  return "نامشخص";
}

function hostFor(environment: Environment): string {
  if (environment === "sandbox") return "https://sandboxapi.finnotech.ir";
  if (environment === "production") return "https://api.finnotech.ir";
  return "—";
}

function environmentLabel(environment: string | null | undefined): string {
  if (environment === "production") return "عملیاتی";
  if (environment === "sandbox") return "آزمایشی";
  return "انتخاب نشده";
}

function shortActor(id: string): string {
  return id ? `…${id.slice(-6)}` : "—";
}

function contractLabel(status: ServiceStatus): string {
  if (!status.contracted) return "خارج از قرارداد";
  if (!status.contractConfirmed) return "در انتظار توضیح فینوتک";
  return status.contractEntitlement === "yes" ? "تأیید شده" : "در قرارداد";
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  return (await res.json().catch(() => ({}))) as Record<string, unknown>;
}

/**
 * Finnotech connection management (D-139, D-140, TASK 11B, TASK 12B layout). Confidential values
 * are write-only: they go to Vault through the Admin backend and are never shown again. A token
 * issued for the credentials is not operational verification of any service, so the summary keeps
 * "recorded", "accepted" and "operational" apart. Only the tab id is kept in the URL.
 */
export default function FinnotechSettingsPage() {
  const router = useRouter();
  const [tab, selectTab] = usePageTab(TAB_IDS, "connection");
  const [allowed, setAllowed] = useState(false);
  const [view, setView] = useState<Settings | null>(null);
  const [authMode, setAuthMode] = useState<AuthMode>("client_credentials");
  const [fallback, setFallback] = useState(false);
  const [clientId, setClientId] = useState("");
  const [environment, setEnvironment] = useState<Environment>("");
  const [secret, setSecret] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [refreshToken, setRefreshToken] = useState("");
  const [nid, setNid] = useState("");
  const [replace, setReplace] = useState(false);
  const [smsFrom, setSmsFrom] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [services, setServices] = useState(EMPTY_SERVICES);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [checkScope, setCheckScope] = useState<string>(SERVICE_SCOPES.identificationInquiry);
  const [validity, setValidity] = useState<TokenValidity | null>(null);
  const [history, setHistory] = useState<{ versions: HistoryVersion[]; audit: AuditEntry[] | null; auditMessage: string | null } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [focusField, setFocusField] = useState<string | null>(null);

  const derivedHost = useMemo(() => hostFor(environment), [environment]);
  const storedMaterial = Boolean(view && (view.secretConfigured || view.accessTokenConfigured || view.token.refreshTokenConfigured));
  const replacing =
    Boolean(view) &&
    ((secret !== "" && view!.secretConfigured) ||
      (accessToken !== "" && view!.accessTokenConfigured) ||
      (refreshToken !== "" && view!.token.refreshTokenConfigured) ||
      (view!.clientId !== "" && clientId.trim() !== view!.clientId && storedMaterial));

  const connectionDirty = Boolean(
    view &&
      (authMode !== (view.authMode || "client_credentials") ||
        fallback !== (view.clientCredentialsFallback === true) ||
        clientId !== (view.clientId || "") ||
        environment !== (view.environment || "") ||
        secret !== "" ||
        accessToken !== "" ||
        refreshToken !== "" ||
        nid !== "" ||
        replace),
  );
  const servicesDirty = Boolean(view && SERVICE_KEYS.some((key) => services[key] !== Boolean(view.services?.[key])));
  const smsDirty = Boolean(view && (smsFrom !== (view.smsFrom || "") || templateId !== (view.templateId || "")));
  const dirty = connectionDirty || servicesDirty || smsDirty;
  useUnsavedChangesGuard(dirty);

  // Runs once: the tab lives in the query string, and a tab change must not refetch the page.
  useEffect(() => {
    void (async () => {
      const meRes = await fetch("/api/auth/me");
      if (meRes.status === 401) {
        void router.replace("/login");
        return;
      }
      if (!meRes.ok) {
        setError("دریافت مجوزهای حساب ممکن نشد.");
        setLoading(false);
        return;
      }
      const me = await meRes.json();
      if (me.state !== "active") {
        void router.replace(me.state === "setup_password" ? "/setup/password" : "/setup/totp");
        return;
      }
      const perms = Array.isArray(me.permissions) ? (me.permissions as string[]) : [];
      if (!perms.includes("finnotech:manage")) {
        setError("حساب شما مجوز مدیریت تنظیمات فینوتک را ندارد.");
        setLoading(false);
        return;
      }
      setAllowed(true);
      const res = await fetch("/api/system/finnotech");
      const body = await readJson(res);
      if (!res.ok) {
        if (res.status === 403) setAllowed(false);
        setError(typeof body.message === "string" ? body.message : "بارگذاری تنظیمات فینوتک ممکن نشد.");
        setLoading(false);
        return;
      }
      applyView(body as unknown as Settings);
      setLoading(false);
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // History loads the first time its tab opens, including when the tab comes from the URL.
  useEffect(() => {
    if (tab === "history" && allowed && !history && busy === null) void loadHistory();
  }, [tab, allowed]); // eslint-disable-line react-hooks/exhaustive-deps

  // Focus moves only after the target panel is visible. The tab follows the URL, which updates after
  // the shallow route change, so the request stays pending until the field's panel is shown.
  useEffect(() => {
    if (!focusField) return;
    const field = document.getElementById(focusField);
    if (!field || field.closest("[hidden]")) return;
    field.focus();
    setFocusField(null);
  }, [focusField, tab]);

  function applyView(body: Settings) {
    setView(body);
    setAuthMode(body.authMode || "client_credentials");
    setFallback(body.clientCredentialsFallback === true);
    setClientId(body.clientId || "");
    setEnvironment(body.environment || "");
    setSmsFrom(body.smsFrom || "");
    setTemplateId(body.templateId || "");
    setServices({ ...EMPTY_SERVICES, ...body.services });
    // Confidential inputs are cleared after every save or reload; stored values never return.
    setSecret("");
    setAccessToken("");
    setRefreshToken("");
    setNid("");
    setReplace(false);
    setFieldErrors({});
  }

  function validate(): boolean {
    const next: Partial<Record<FieldKey, string>> = {};
    const id = clientId.trim();
    if (id && (id.length > 128 || /\s/.test(id))) next.clientId = "شناسه برنامه نباید فاصله داشته باشد.";
    if (secret && /\s/.test(secret.trim())) next.secret = "گذرواژه برنامه نباید فاصله داشته باشد.";
    if (nid.trim() && !/^\d{10}$/.test(nid.trim())) next.nid = "کد ملی فراخواننده باید ۱۰ رقم باشد.";
    if (accessToken && (/\s/.test(accessToken.trim()) || accessToken.trim().length < 8)) {
      next.accessToken = "توکن دسترسی کامل نیست یا فاصله دارد.";
    }
    if (refreshToken && (/\s/.test(refreshToken.trim()) || refreshToken.trim().length < 8)) {
      next.refreshToken = "توکن تمدید کامل نیست یا فاصله دارد.";
    }
    if (replacing && !replace) next.replace = "برای جایگزینی مقادیر ذخیره‌شده این گزینه را تأیید کنید.";
    setFieldErrors(next);
    const first = FIELD_ORDER.find((key) => next[key]);
    if (first) {
      // Every validated field lives on the connection tab: an error is never left hidden in another tab.
      selectTab("connection");
      setFocusField(FIELD_IDS[first]);
      return false;
    }
    return true;
  }

  async function onSave(event?: FormEvent) {
    event?.preventDefault();
    if (busy !== null) return;
    setError(null);
    setSuccess(null);
    setCheck(null);
    if (!validate()) {
      setError("چند مقدار در زبانهٔ «اتصال» نیاز به اصلاح دارد.");
      return;
    }
    setBusy("save");
    try {
      const res = await fetch("/api/system/finnotech", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          authMode,
          clientCredentialsFallback: fallback,
          clientId,
          nid,
          environment,
          host: environment ? derivedHost : undefined,
          secret,
          accessToken,
          refreshToken,
          smsFrom,
          templateId,
          services,
          configVersion: view?.configVersion,
          replaceCredentials: replace,
        }),
      });
      const body = await readJson(res);
      if (!res.ok) {
        setError(panelWriteError(res.status, body.message, `ذخیره پذیرفته نشد (${res.status}).`));
        return;
      }
      applyView(body as unknown as Settings);
      setHistory(null);
      setSuccess("تنظیمات ذخیره شد. مقادیر محرمانه از فرم پاک شد و دیگر نمایش داده نمی‌شود.");
    } catch {
      setError(PANEL_OUTCOME_UNKNOWN);
    } finally {
      setBusy(null);
    }
  }

  async function reload() {
    const res = await fetch("/api/system/finnotech");
    if (res.ok) setView((await res.json()) as Settings);
  }

  async function onCheck(scope: string = checkScope) {
    setError(null);
    setSuccess(null);
    setCheck(null);
    setCheckScope(scope);
    setBusy(`check:${scope}`);
    try {
      const res = await fetch("/api/system/finnotech/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope }),
      });
      const body = await readJson(res);
      if (!res.ok) {
        setError(typeof body.message === "string" ? body.message : "بررسی اتصال انجام نشد.");
        return;
      }
      setCheck(body as unknown as CheckResult);
      await reload();
    } catch {
      setError("پاسخ بررسی اتصال دریافت نشد و نتیجهٔ آن معلوم نیست.");
    } finally {
      setBusy(null);
    }
  }

  async function onToken(action: "validate" | "refresh") {
    setError(null);
    setSuccess(null);
    setBusy(`token:${action}`);
    try {
      const res = await fetch("/api/system/finnotech/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const body = await readJson(res);
      if (!res.ok) {
        setError(panelWriteError(res.status, body.message, `عملیات توکن پذیرفته نشد (${res.status}).`));
        return;
      }
      if (action === "validate") setValidity(body as unknown as TokenValidity);
      else {
        setSuccess(typeof body.message === "string" ? body.message : "توکن تمدید شد.");
        setValidity(null);
        await reload();
      }
    } catch {
      setError(PANEL_OUTCOME_UNKNOWN);
    } finally {
      setBusy(null);
    }
  }

  async function loadHistory() {
    setBusy("history");
    try {
      const res = await fetch("/api/system/finnotech/history");
      const body = await readJson(res);
      if (!res.ok) {
        setError(typeof body.message === "string" ? body.message : "بارگذاری تاریخچه ممکن نشد.");
        return;
      }
      setHistory(body as unknown as typeof history);
    } catch {
      setError("بارگذاری تاریخچه ممکن نشد.");
    } finally {
      setBusy(null);
    }
  }

  async function onRollback(version: number) {
    if (!view) return;
    const label = version.toLocaleString("fa-IR");
    const prompt = dirty
      ? `تغییرات ذخیره‌نشده از بین می‌رود. تنظیمات نسخهٔ ${label} به‌عنوان نسخهٔ تازه بازگردانده شود؟`
      : `تنظیمات نسخهٔ ${label} به‌عنوان نسخهٔ تازه بازگردانده شود؟`;
    if (!window.confirm(prompt)) return;
    setError(null);
    setSuccess(null);
    setBusy(`rollback:${version}`);
    try {
      const res = await fetch("/api/system/finnotech/rollback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version, configVersion: view.configVersion }),
      });
      const body = await readJson(res);
      if (!res.ok) {
        setError(panelWriteError(res.status, body.message, `بازگردانی پذیرفته نشد (${res.status}).`));
        return;
      }
      applyView(body as unknown as Settings);
      setSuccess("نسخهٔ انتخاب‌شده بازگردانده شد.");
      await loadHistory();
    } catch {
      setError(PANEL_OUTCOME_UNKNOWN);
    } finally {
      setBusy(null);
    }
  }

  function replaceToken() {
    selectTab("connection");
    setFocusField(FIELD_IDS.accessToken);
  }

  const tabItems: TabItem<TabId>[] = TAB_IDS.map((id) => ({
    id,
    label: TAB_LABELS[id],
    invalid: id === "connection" && Object.keys(fieldErrors).length > 0,
    edited: (id === "connection" && connectionDirty) || (id === "services" && servicesDirty) || (id === "sms" && smsDirty),
  }));

  const operationalCount = view
    ? SERVICE_KEYS.filter((key) => view.serviceStatus[key]?.operationalVerification === "yes").length
    : 0;
  // Latest check that issued a token for its scope under the current credentials.
  const lastSuccessfulCheck = view
    ? SERVICE_KEYS.filter((key) => view.serviceStatus[key]?.credentialCheck === "yes")
        .map((key) => view.readiness?.[key]?.lastCheckedAt ?? null)
        .filter((value): value is string => Boolean(value))
        .sort()
        .pop() ?? null
    : null;
  const credentialLabel =
    view?.credentialCheck === "yes" ? "پذیرفته شد" : view?.credentialCheck === "no" ? "پذیرفته نشد" : "بررسی نشده";
  const checkDisabled = !view || busy !== null || !view.secretConfigured || !view.nidConfigured || !view.environment;

  const checkBanner = check ? (
    <StatusBanner tone={check.credentialCheck === "succeeded" ? "info" : "error"}>
      {check.credentialCheck === "succeeded" ? (
        <>
          فینوتک برای سرویس مورد بررسی توکن صادر کرد. این سرویس در توکن:{" "}
          {flagLabel(check.scopeEntitled === true ? "yes" : check.scopeEntitled === false ? "no" : "unknown")}. {check.proves}
        </>
      ) : (
        "بررسی اتصال ناموفق بود."
      )}
      {check.message ? (
        <>
          <br />
          {check.message}
        </>
      ) : null}
    </StatusBanner>
  ) : null;

  return (
    <>
      <Head>
        <title>تنظیمات فینوتک · همسو ادمین</title>
      </Head>
      <AdminShell title="تنظیمات فینوتک" support="مدیریت اطلاعات اتصال و سرویس‌های فینوتک">
        {loading ? <p role="status">در حال بارگذاری…</p> : null}
        {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        {success ? <StatusBanner tone="success">{success}</StatusBanner> : null}
        {view && allowed ? (
          <form className={`${styles.stack} ${styles.touchTargets}`} onSubmit={(event) => void onSave(event)} noValidate>
            {!view.secureStorageReady ? (
              <StatusBanner tone="error">{view.secureStorageMessage || "ذخیره‌سازی امن فینوتک آماده نیست."}</StatusBanner>
            ) : null}
            <section aria-labelledby="finnotech-summary-title">
              <h2 id="finnotech-summary-title" className="visually-hidden">
                خلاصهٔ وضعیت
              </h2>
              <Facts summary>
                <Fact label="اطلاعات اتصال">
                  <Status tone={view.configured ? "good" : "bad"}>{view.configured ? "ثبت شده" : "ناقص"}</Status>
                </Fact>
                <Fact label="اعتبار اطلاعات اتصال">
                  <Status tone={view.credentialCheck === "yes" ? "good" : view.credentialCheck === "no" ? "bad" : "unsure"}>{credentialLabel}</Status>
                </Fact>
                <Fact label="سرویس‌های عملیاتی">
                  {operationalCount.toLocaleString("fa-IR")} از {SERVICE_KEYS.length.toLocaleString("fa-IR")}
                </Fact>
                <Fact label="محیط">{environmentLabel(view.environment)}</Fact>
                <Fact label="آخرین بررسی موفق">{formatAdminDateTime(lastSuccessfulCheck)}</Fact>
                <Fact label="آخرین تغییر">{formatAdminDateTime(view.updatedAt)}</Fact>
              </Facts>
            </section>
            {view.missingFields.length > 0 ? (
              <StatusBanner tone="warning">
                برای اتصال این مقادیر لازم است: {view.missingFields.map((f) => FIELD_LABELS[f] ?? f).join("، ")}.
              </StatusBanner>
            ) : null}

            <div className={styles.tabbed}>
              <Tabs items={tabItems} value={tab} onChange={selectTab} label="بخش‌های تنظیمات فینوتک" idBase="finnotech" />

              <TabPanel idBase="finnotech" id="connection" active={tab === "connection"} className={styles.panelStack}>
                <NarrowForm>
                <RecordSection title="اطلاعات اتصال">
                  <div className={styles.panelBody}>
                    <fieldset className={styles.fieldset}>
                      <legend className={styles.legend}>روش احراز</legend>
                      <label className={styles.choice}>
                        <input
                          type="radio"
                          name="finnotech-auth-mode"
                          value="client_credentials"
                          checked={authMode === "client_credentials"}
                          onChange={() => setAuthMode("client_credentials")}
                        />
                        <span>
                          دریافت خودکار توکن
                          <span className={styles.choiceHint}>با شناسه برنامه، گذرواژه برنامه و کد ملی فراخواننده</span>
                        </span>
                      </label>
                      <label className={styles.choice}>
                        <input
                          type="radio"
                          name="finnotech-auth-mode"
                          value="direct_token"
                          checked={authMode === "direct_token"}
                          onChange={() => setAuthMode("direct_token")}
                        />
                        <span>
                          توکن صادرشده در کنسول فینوتک
                          <span className={styles.choiceHint}>پس از انقضا، توکن تازه را در همین صفحه وارد کنید</span>
                        </span>
                      </label>
                      {authMode === "direct_token" ? (
                        <label className={styles.choice}>
                          <input
                            type="checkbox"
                            checked={fallback}
                            onChange={(event) => setFallback(event.target.checked)}
                            aria-describedby="finnotech-fallback-help"
                          />
                          <span>
                            دریافت خودکار توکن پس از انقضا یا رد توکن صادرشده
                            <span id="finnotech-fallback-help" className={styles.choiceHint}>
                              پیش‌فرض خاموش است. اگر روشن باشد و گذرواژه برنامه و کد ملی ذخیره شده باشد، توکن تازه خودکار دریافت می‌شود.
                            </span>
                          </span>
                        </label>
                      ) : null}
                    </fieldset>
                    <FieldGrid>
                      <div className={styles.fieldGroup}>
                        <SelectInput
                          id="finnotech-environment"
                          label="محیط"
                          requirement="required"
                          value={environment}
                          onChange={(event) => setEnvironment(event.target.value as Environment)}
                        >
                          <option value="">انتخاب نشده</option>
                          <option value="sandbox">آزمایشی</option>
                          <option value="production">عملیاتی</option>
                        </SelectInput>
                        <p className={styles.host}>
                          میزبان:{" "}
                          <bdi className="ltr-isolate" dir="ltr">
                            {derivedHost}
                          </bdi>
                        </p>
                      </div>
                      <TextInput
                        id={FIELD_IDS.clientId}
                        label="شناسه برنامه"
                        requirement="required"
                        value={clientId}
                        onChange={(event) => setClientId(event.target.value)}
                        error={fieldErrors.clientId}
                        ltr
                        autoComplete="off"
                        spellCheck={false}
                      />
                      <SecretInput
                        id={FIELD_IDS.secret}
                        label="گذرواژه برنامه"
                        requirement={authMode === "client_credentials" ? "required" : "optional"}
                        value={secret}
                        onChange={(event) => setSecret(event.target.value)}
                        error={fieldErrors.secret}
                        hint={view.secretConfigured ? "ذخیره شده. برای حفظ مقدار فعلی خالی بگذارید." : "ذخیره نشده."}
                        autoComplete="new-password"
                        disabled={!view.secureStorageReady}
                      />
                      <TextInput
                        id={FIELD_IDS.nid}
                        label="کد ملی فراخواننده"
                        requirement={authMode === "client_credentials" ? "required" : "conditional"}
                        value={nid}
                        onChange={(event) => setNid(event.target.value)}
                        error={fieldErrors.nid}
                        hint={
                          view.nidMasked ? `ذخیره شده: ${view.nidMasked}. برای حفظ مقدار فعلی خالی بگذارید.` : "ذخیره نشده."
                        }
                        ltr
                        inputMode="numeric"
                        autoComplete="off"
                      />
                      <SecretInput
                        id={FIELD_IDS.accessToken}
                        label="توکن دسترسی"
                        requirement={authMode === "direct_token" ? "required" : "optional"}
                        value={accessToken}
                        onChange={(event) => setAccessToken(event.target.value)}
                        error={fieldErrors.accessToken}
                        hint={view.accessTokenConfigured ? "ذخیره شده. برای حفظ مقدار فعلی خالی بگذارید." : "ذخیره نشده."}
                        autoComplete="off"
                        disabled={!view.secureStorageReady}
                      />
                      <SecretInput
                        id={FIELD_IDS.refreshToken}
                        label="توکن تمدید"
                        requirement="optional"
                        value={refreshToken}
                        onChange={(event) => setRefreshToken(event.target.value)}
                        error={fieldErrors.refreshToken}
                        hint={view.token.refreshTokenConfigured ? "ذخیره شده. برای حفظ مقدار فعلی خالی بگذارید." : "ذخیره نشده."}
                        autoComplete="off"
                        disabled={!view.secureStorageReady}
                      />
                    </FieldGrid>
                    {storedMaterial ? (
                      <div className={styles.fieldGroup}>
                        <label className={styles.choice}>
                          <input
                            id={FIELD_IDS.replace}
                            type="checkbox"
                            checked={replace}
                            onChange={(event) => setReplace(event.target.checked)}
                            aria-describedby={`finnotech-replace-help${fieldErrors.replace ? " finnotech-replace-error" : ""}`}
                            aria-invalid={fieldErrors.replace ? true : undefined}
                          />
                          <span>
                            جایگزینی اطلاعات اتصال
                            <span id="finnotech-replace-help" className={styles.choiceHint}>
                              مقادیر محرمانهٔ ذخیره‌شده فقط با تأیید این گزینه جایگزین می‌شوند. نسخهٔ قبلی در تاریخچه می‌ماند.
                            </span>
                          </span>
                        </label>
                        {fieldErrors.replace ? (
                          <p id="finnotech-replace-error" className={styles.fieldError} role="alert">
                            {fieldErrors.replace}
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </RecordSection>
                <RecordSection title="بررسی اتصال">
                  <div className={styles.panelBody}>
                    <p className={styles.muted}>
                      با اطلاعات ذخیره‌شده از فینوتک توکن گرفته می‌شود. پیامکی ارسال نمی‌شود و هزینهٔ استعلام ندارد.
                    </p>
                    <div className={styles.inlineForm}>
                      <SelectInput
                        id="finnotech-check-scope"
                        label="سرویس مورد بررسی"
                        value={checkScope}
                        onChange={(event) => setCheckScope(event.target.value)}
                      >
                        {SERVICE_KEYS.map((key) => (
                          <option key={key} value={SERVICE_SCOPES[key]}>
                            {SERVICE_LABELS[key]}
                          </option>
                        ))}
                      </SelectInput>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => void onCheck()}
                        disabled={checkDisabled}
                        aria-busy={busy === `check:${checkScope}`}
                      >
                        {busy === `check:${checkScope}` ? "در حال بررسی…" : "بررسی اتصال"}
                      </Button>
                    </div>
                    {tab === "connection" ? checkBanner : null}
                  </div>
                </RecordSection>
                </NarrowForm>
              </TabPanel>

              <TabPanel idBase="finnotech" id="tokens" active={tab === "tokens"} className={styles.panelStack}>
                <RecordSection title="وضعیت توکن">
                  <div className={styles.panelBody}>
                    <Facts>
                      <Fact label="روش احراز">{view.authMode === "direct_token" ? "توکن صادرشده در کنسول" : "دریافت خودکار توکن"}</Fact>
                      <Fact label="توکن دسترسی">{view.accessTokenConfigured ? "ذخیره شده" : "ذخیره نشده"}</Fact>
                      <Fact label="انقضا">
                        {view.token.expiresAt ? (
                          view.token.expired ? <Status tone="bad">{`${formatAdminDateTime(view.token.expiresAt)} (منقضی)`}</Status> : formatAdminDateTime(view.token.expiresAt)
                        ) : "نامشخص"}
                      </Fact>
                      <Fact label="منبع توکن">
                        {view.token.source === "rotated" ? "تمدید خودکار" : view.token.source === "bundle" ? "ثبت دستی" : "—"}
                      </Fact>
                      <Fact label="توکن تمدید">{view.token.refreshTokenConfigured ? "ذخیره شده" : "ذخیره نشده"}</Fact>
                      <Fact label="تمدید توکن">{view.refreshAvailable ? "در دسترس" : "غیرفعال"}</Fact>
                      {view.token.scopes ? <Fact label="سرویس‌های توکن" code="long">{view.token.scopes.join(", ") || "—"}</Fact> : null}
                    </Facts>
                    {!view.refreshAvailable ? (
                      <StatusBanner tone="warning">
                        تمدید توکن تا تأیید قرارداد فنی فینوتک غیرفعال است و درخواست تمدیدی ارسال نمی‌شود.{" "}
                        {view.authMode === "direct_token"
                          ? view.clientCredentialsFallback
                            ? "پس از انقضا، توکن تازه خودکار دریافت می‌شود."
                            : "پس از انقضا، توکن تازه را از کنسول فینوتک در زبانهٔ «اتصال» وارد کنید."
                          : "در روش دریافت خودکار، توکن تازه پیش از انقضا دریافت می‌شود."}
                      </StatusBanner>
                    ) : null}
                    <div className={styles.actions}>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => void onToken("validate")}
                        disabled={busy !== null}
                        aria-busy={busy === "token:validate"}
                      >
                        {busy === "token:validate" ? "در حال بررسی…" : "بررسی اعتبار توکن"}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => void onToken("refresh")}
                        disabled={busy !== null || !view.refreshAvailable}
                        aria-busy={busy === "token:refresh"}
                      >
                        {busy === "token:refresh" ? "در حال تمدید…" : "تمدید توکن"}
                      </Button>
                      <Button type="button" variant="ghost" onClick={replaceToken} disabled={busy !== null}>
                        ثبت توکن تازه
                      </Button>
                    </div>
                    {validity ? (
                      <StatusBanner tone={!validity.present || validity.expired ? "warning" : "info"}>{validity.message}</StatusBanner>
                    ) : null}
                  </div>
                </RecordSection>
              </TabPanel>

              <TabPanel idBase="finnotech" id="services" active={tab === "services"} className={styles.panelStack}>
                <RecordSection title="سرویس‌ها">
                  <div className={styles.panelBody}>
                    <p className={styles.muted}>
                      «احراز شده» یعنی فینوتک برای این سرویس توکن صادر کرده است؛ «عملیاتی» فقط پس از یک فراخوانی واقعی موفق نمایش داده می‌شود.
                    </p>
                    <div className={records.wrap} role="region" aria-label="جدول سرویس‌های فینوتک" tabIndex={0}>
                      <table className={records.table} role="table">
                        <thead role="rowgroup">
                          <tr role="row">
                            <th role="columnheader" scope="col">سرویس</th>
                            <th role="columnheader" scope="col">وضعیت</th>
                            <th role="columnheader" scope="col">آخرین بررسی</th>
                            <th role="columnheader" scope="col">فعال</th>
                            <th role="columnheader" scope="col"><span className="visually-hidden">اقدام</span></th>
                          </tr>
                        </thead>
                        <tbody role="rowgroup">
                          {SERVICE_KEYS.map((key) => {
                            const status = view.serviceStatus[key];
                            const state = STATE_LABELS[status.state] ?? STATE_LABELS.not_configured;
                            const message = view.readiness?.[key]?.message;
                            const checking = busy === `check:${SERVICE_SCOPES[key]}`;
                            return (
                              <tr role="row" className={records.row} key={key}>
                                <td role="cell">
                                  <span className={records.title}>{SERVICE_LABELS[key]}</span>
                                  <span className={records.sub}><bdi dir="ltr" className={styles.scope}>{SERVICE_SCOPES[key]}</bdi></span>
                                  {message ? <span className={styles.rowNote}>{message}</span> : null}
                                </td>
                                <td role="cell">
                                  {state.tone ? <Status tone={state.tone}>{state.label}</Status> : state.label}
                                  {contractLabel(status) === state.label ? null : <span className={records.sub}>قرارداد: {contractLabel(status)}</span>}
                                  <span className={records.sub}>پیکربندی: {flagLabel(status.configured)}</span>
                                </td>
                                <td role="cell"><span className={records.phoneLabel}>آخرین بررسی: </span>{formatAdminDateTime(view.readiness?.[key]?.lastCheckedAt)}</td>
                                <td role="cell">
                                  <label className={styles.toggle}>
                                    <input
                                      type="checkbox"
                                      checked={services[key] && status.contractConfirmed}
                                      disabled={!status.contractConfirmed}
                                      onChange={(event) => setServices({ ...services, [key]: event.target.checked })}
                                    />
                                    <span className={records.phoneLabel} aria-hidden="true">فعال</span>
                                    <span className="visually-hidden">فعال‌سازی {SERVICE_LABELS[key]}</span>
                                  </label>
                                </td>
                                <td role="cell">
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    onClick={() => void onCheck(SERVICE_SCOPES[key])}
                                    disabled={checkDisabled || !status.contractConfirmed}
                                    aria-busy={checking}
                                  >
                                    {checking ? "در حال بررسی…" : "بررسی"}
                                    <span className="visually-hidden"> {SERVICE_LABELS[key]}</span>
                                  </Button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    {tab === "services" ? checkBanner : null}
                  </div>
                </RecordSection>
              </TabPanel>

              <TabPanel idBase="finnotech" id="sms" active={tab === "sms"} className={styles.panelStack}>
                <NarrowForm>
                <RecordSection title="پیامک">
                  <div className={styles.panelBody}>
                    <p className={styles.muted}>
                      {view.smsConfigured ? "سرشماره ثبت شده است." : "سرشماره ثبت نشده است."} این بخش پیامک آزمایشی نمی‌فرستد.
                    </p>
                    <FieldGrid>
                      <TextInput
                        id="finnotech-sms-from"
                        label="سرشماره پیامک"
                        requirement="conditional"
                        value={smsFrom}
                        onChange={(event) => setSmsFrom(event.target.value)}
                        hint="برای پیامک رمز یک‌بارمصرف فینوتکست لازم است."
                        ltr
                        inputMode="numeric"
                        autoComplete="off"
                      />
                      <TextInput
                        id="finnotech-template-id"
                        label="شناسه قالب پیامک"
                        requirement="conditional"
                        value={templateId}
                        onChange={(event) => setTemplateId(event.target.value)}
                        ltr
                        autoComplete="off"
                      />
                    </FieldGrid>
                  </div>
                </RecordSection>
                </NarrowForm>
              </TabPanel>

              <TabPanel idBase="finnotech" id="history" active={tab === "history"} className={styles.panelStack}>
                <RecordSection title="نسخه‌های تنظیمات">
                  <div className={styles.panelBody}>
                    <p className={styles.muted}>
                      هر ذخیره یک نسخهٔ تازه است. فقط نام فیلدهای تغییرکرده نمایش داده می‌شود، نه مقدار آن‌ها.
                    </p>
                    {busy === "history" && !history ? <p role="status">در حال بارگذاری…</p> : null}
                    {history && history.versions.length === 0 ? <p className={styles.muted}>هنوز نسخه‌ای ذخیره نشده است.</p> : null}
                    {history && history.versions.length > 0 ? (
                    <div className={records.wrap} role="region" aria-label="جدول نسخه‌های تنظیمات" tabIndex={0}>
                      <table className={records.table} role="table">
                        <thead role="rowgroup">
                          <tr role="row">
                            <th role="columnheader" scope="col">نسخه</th>
                            <th role="columnheader" scope="col">زمان</th>
                            <th role="columnheader" scope="col">فیلدهای تغییرکرده</th>
                            <th role="columnheader" scope="col"><span className="visually-hidden">اقدام</span></th>
                          </tr>
                        </thead>
                        <tbody role="rowgroup">
                          {history.versions.map((item) => (
                            <tr role="row" className={records.row} key={item.version}>
                              <td role="cell">
                                <span className={records.title}>نسخهٔ {item.version.toLocaleString("fa-IR")}</span>
                                <span className={records.sub}>
                                  {OPERATION_LABELS[item.operation] ?? "تغییر دیگر"}
                                  {item.restoredFrom ? ` از نسخهٔ ${item.restoredFrom.toLocaleString("fa-IR")}` : ""}
                                </span>
                              </td>
                              <td role="cell">
                                <span className={records.phoneLabel}>زمان: </span>{formatAdminDateTime(item.createdAt)}
                                <span className={records.sub}>کاربر <bdi dir="ltr">{shortActor(item.actorId)}</bdi></span>
                              </td>
                              <td role="cell">
                                <span className={records.phoneLabel}>فیلدهای تغییرکرده: </span>
                                {item.changedFields.length ? item.changedFields.map((f) => FIELD_LABELS[f] ?? f).join("، ") : "—"}
                              </td>
                              <td role="cell">
                                {item.current ? (
                                  <Status tone="good">نسخهٔ فعلی</Status>
                                ) : item.available ? (
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    onClick={() => void onRollback(item.version)}
                                    disabled={busy !== null}
                                    aria-busy={busy === `rollback:${item.version}`}
                                  >
                                    بازگردانی
                                    <span className="visually-hidden"> نسخهٔ {item.version.toLocaleString("fa-IR")}</span>
                                  </Button>
                                ) : (
                                  "در دسترس نیست"
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    ) : null}
                  </div>
                </RecordSection>
                <RecordSection title="رخدادهای ممیزی">
                  <div className={styles.panelBody}>
                    {history?.auditMessage ? <p className={styles.muted}>{history.auditMessage}</p> : null}
                    {history?.audit && history.audit.length === 0 ? <p className={styles.muted}>رخدادی ثبت نشده است.</p> : null}
                    {history?.audit && history.audit.length > 0 ? (
                    <div className={records.wrap} role="region" aria-label="جدول رخدادهای ممیزی" tabIndex={0}>
                      <table className={records.table} role="table">
                        <thead role="rowgroup">
                          <tr role="row">
                            <th role="columnheader" scope="col">رخداد</th>
                            <th role="columnheader" scope="col">نتیجه</th>
                            <th role="columnheader" scope="col">زمان</th>
                          </tr>
                        </thead>
                        <tbody role="rowgroup">
                          {history.audit.map((row, index) => (
                            <tr role="row" className={records.row} key={`${row.at}-${index}`}>
                              <td role="cell">
                                <span className={records.title}>{AUDIT_ACTION_LABELS[row.action] ?? "رخداد دیگر"}</span>
                                <span className={records.sub}>کاربر <bdi dir="ltr">{shortActor(row.actorId)}</bdi></span>
                              </td>
                              <td role="cell">
                                <Status tone={row.status === "success" ? "good" : "bad"}>
                                  {row.status === "success" ? "موفق" : row.status === "denied" ? "رد دسترسی" : "ناموفق"}
                                </Status>
                                {row.reason ? <span className={records.sub}>{AUDIT_REASON_LABELS[row.reason] ?? "علت دیگر"}</span> : null}
                              </td>
                              <td role="cell"><span className={records.phoneLabel}>زمان: </span>{formatAdminDateTime(row.at)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    ) : null}
                    <div className={styles.actions}>
                      <Button type="button" variant="secondary" onClick={() => void loadHistory()} disabled={busy !== null}>
                        بارگذاری دوباره
                      </Button>
                    </div>
                  </div>
                </RecordSection>
              </TabPanel>
            </div>

            {EDITABLE_TABS.includes(tab) ? (
              <div className={styles.formFooter} data-bottom-bar>
                <p className={styles.footerNote} role="status">
                  {dirty ? "تغییرات ذخیره‌نشده دارید." : ""}
                </p>
                <Button
                  type="submit"
                  variant="primary"
                  disabled={busy !== null || !view.secureStorageReady || !dirty}
                  aria-busy={busy === "save"}
                >
                  {busy === "save" ? "در حال ذخیره…" : "ذخیره تغییرات"}
                </Button>
              </div>
            ) : null}
          </form>
        ) : null}
      </AdminShell>
    </>
  );
}
