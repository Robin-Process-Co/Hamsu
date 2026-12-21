import Head from "next/head";
import { FormEvent, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/router";
import { AdminShell } from "../../../components/AdminShell";
import { Button } from "../../../components/ui/Button";
import { SecretInput, TextInput } from "../../../components/ui/Field";
import { Panel, panelStyles } from "../../../components/ui/Panel";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import styles from "./finnotech.module.css";

const SERVICE_LABELS = {
  identificationInquiry: "استعلام هویت",
  shahkar: "تطبیق مالکیت موبایل (شاهکار)",
  smsShahkar: "تأیید پیامکی موبایل و کد ملی",
  smsOtp: "پیامک رمز یک‌بارمصرف (فین‌تکست)",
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
  proves: string;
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

const TABS = [
  { id: "connection", label: "اطلاعات اتصال" },
  { id: "tokens", label: "مدیریت توکن‌ها" },
  { id: "services", label: "وضعیت سرویس‌ها" },
  { id: "sms", label: "تنظیمات پیامک" },
  { id: "history", label: "تاریخچه تغییرات" },
] as const;

type TabId = (typeof TABS)[number]["id"];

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

const STATE_LABELS: Record<ServiceState, { label: string; tone: "success" | "warning" | "error" | "info" | "neutral" }> = {
  operational: { label: "عملیاتی", tone: "success" },
  authenticated: { label: "احراز شده", tone: "info" },
  enabled: { label: "فعال، بدون تأیید", tone: "info" },
  disabled: { label: "غیرفعال", tone: "neutral" },
  not_configured: { label: "پیکربندی نشده", tone: "neutral" },
  unavailable: { label: "در دسترس نیست", tone: "error" },
  not_contracted: { label: "خارج از قرارداد", tone: "warning" },
  contract_clarification: { label: "نیازمند توضیح قرارداد", tone: "warning" },
};

const OPERATION_LABELS: Record<string, string> = {
  create: "ایجاد",
  update: "ویرایش",
  replace: "جایگزینی اطلاعات اتصال",
  rollback: "بازگردانی",
  migrate: "انتقال",
};

/** Persian labels for the approved Finnotech audit actions; unknown actions fall back to the code. */
const AUDIT_ACTION_LABELS: Record<string, string> = {
  "admin.finnotech.update": "ویرایش تنظیمات",
  "admin.finnotech.replace": "جایگزینی اطلاعات اتصال",
  "admin.finnotech.rollback": "بازگردانی نسخه",
  "admin.finnotech.credential": "بررسی اتصال",
  "admin.finnotech.token": "مدیریت توکن",
  "admin.finnotech.denied": "دسترسی رد شد",
};

function flagLabel(value: ReadinessFlag | boolean): string {
  if (value === true || value === "yes") return "بله";
  if (value === false || value === "no") return "خیر";
  return "نامشخص";
}

function hostFor(environment: "" | "sandbox" | "production"): string {
  if (environment === "sandbox") return "https://sandboxapi.finnotech.ir";
  if (environment === "production") return "https://api.finnotech.ir";
  return "—";
}

function formatDate(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("fa-IR");
}

function shortActor(id: string): string {
  return id ? `…${id.slice(-6)}` : "—";
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  return (await res.json().catch(() => ({}))) as Record<string, unknown>;
}

/**
 * Finnotech connection management (D-139, D-140, TASK 11B). Confidential values are write-only:
 * they go to Vault through the Admin backend and are never shown again. A token issued for the
 * credentials is not operational verification of any service.
 */
export default function FinnotechSettingsPage() {
  const router = useRouter();
  const [tab, setTab] = useState<TabId>("connection");
  const [allowed, setAllowed] = useState(false);
  const [view, setView] = useState<Settings | null>(null);
  const [authMode, setAuthMode] = useState<AuthMode>("client_credentials");
  const [fallback, setFallback] = useState(false);
  const [clientId, setClientId] = useState("");
  const [environment, setEnvironment] = useState<"" | "sandbox" | "production">("");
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
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const derivedHost = useMemo(() => hostFor(environment), [environment]);
  const storedMaterial = Boolean(view && (view.secretConfigured || view.accessTokenConfigured || view.token.refreshTokenConfigured));
  const replacing =
    Boolean(view) &&
    ((secret !== "" && view!.secretConfigured) ||
      (accessToken !== "" && view!.accessTokenConfigured) ||
      (refreshToken !== "" && view!.token.refreshTokenConfigured) ||
      (view!.clientId !== "" && clientId.trim() !== view!.clientId && storedMaterial));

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
        setError("مجوز finnotech:manage برای این حساب موجود نیست.");
        setLoading(false);
        return;
      }
      setAllowed(true);
      const res = await fetch("/api/system/finnotech");
      const body = await readJson(res);
      if (!res.ok) {
        if (res.status === 403) setAllowed(false);
        setError(typeof body.message === "string" ? body.message : "بارگذاری تنظیمات فین‌تک ممکن نشد.");
        setLoading(false);
        return;
      }
      applyView(body as unknown as Settings);
      setLoading(false);
    })();
  }, [router]);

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
  }

  function validate(): boolean {
    const next: Record<string, string> = {};
    const id = clientId.trim();
    if (id && (id.length > 128 || /\s/.test(id))) next.clientId = "شناسه برنامه نباید فاصله داشته باشد.";
    if (nid.trim() && !/^\d{10}$/.test(nid.trim())) next.nid = "کد ملی فراخواننده باید ۱۰ رقم باشد.";
    if (secret && /\s/.test(secret.trim())) next.secret = "گذرواژه برنامه نباید فاصله داشته باشد.";
    if (accessToken && (/\s/.test(accessToken.trim()) || accessToken.trim().length < 8)) {
      next.accessToken = "توکن دسترسی کامل نیست یا فاصله دارد.";
    }
    if (refreshToken && (/\s/.test(refreshToken.trim()) || refreshToken.trim().length < 8)) {
      next.refreshToken = "توکن تمدید کامل نیست یا فاصله دارد.";
    }
    if (replacing && !replace) next.replace = "برای جایگزینی مقادیر ذخیره‌شده این گزینه را تأیید کنید.";
    setFieldErrors(next);
    return Object.keys(next).length === 0;
  }

  async function onSave(event?: FormEvent) {
    event?.preventDefault();
    setError(null);
    setSuccess(null);
    setCheck(null);
    if (!validate()) {
      setError("چند مقدار نیاز به اصلاح دارد. پیام‌های کنار فیلدها را ببینید.");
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
        setError(typeof body.message === "string" ? body.message : "ذخیره ناموفق بود.");
        return;
      }
      applyView(body as unknown as Settings);
      setHistory(null);
      setSuccess("تنظیمات در Vault ذخیره شد. مقادیر محرمانه پاک شدند و دیگر نمایش داده نمی‌شوند.");
    } catch {
      setError("ذخیره تنظیمات فین‌تک ممکن نشد.");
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
        setError(typeof body.message === "string" ? body.message : "بررسی اتصال ناموفق بود.");
        return;
      }
      setCheck(body as unknown as CheckResult);
      await reload();
    } catch {
      setError("بررسی اتصال ممکن نشد.");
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
        setError(typeof body.message === "string" ? body.message : "عملیات توکن ناموفق بود.");
        return;
      }
      if (action === "validate") setValidity(body as unknown as TokenValidity);
      else {
        setSuccess(typeof body.message === "string" ? body.message : "توکن تمدید شد.");
        setValidity(null);
        await reload();
      }
    } catch {
      setError("عملیات توکن ممکن نشد.");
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
    if (!window.confirm(`تنظیمات نسخهٔ ${version.toLocaleString("fa-IR")} به‌عنوان نسخهٔ تازه بازگردانده شود؟`)) return;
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
        setError(typeof body.message === "string" ? body.message : "بازگردانی ناموفق بود.");
        return;
      }
      applyView(body as unknown as Settings);
      setSuccess("نسخهٔ انتخاب‌شده بازگردانده شد.");
      await loadHistory();
    } catch {
      setError("بازگردانی ممکن نشد.");
    } finally {
      setBusy(null);
    }
  }

  function selectTab(next: TabId) {
    setTab(next);
    if (next === "history" && !history) void loadHistory();
  }

  const saveButton = view ? (
    <Button type="submit" variant="primary" disabled={busy !== null || !view.secureStorageReady} aria-busy={busy === "save"}>
      {busy === "save" ? "در حال ذخیره…" : "ذخیره تنظیمات"}
    </Button>
  ) : null;

  return (
    <>
      <Head>
        <title>تنظیمات فین‌تک · همسو ادمین</title>
      </Head>
      <AdminShell
        title="تنظیمات فین‌تک"
        support="پیکربندی سامانه، سرویس‌های خارجی. اطلاعات محرمانه فقط در Vault نگه‌داری می‌شود و پس از ذخیره نمایش داده نمی‌شود. روشن کردن یک سرویس مجوز قراردادی یا تأیید عملیاتی ایجاد نمی‌کند."
      >
        {loading ? <p>در حال بارگذاری…</p> : null}
        {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        {success ? <StatusBanner tone="success">{success}</StatusBanner> : null}
        {view && allowed ? (
          <form className={`${styles.stack} ${styles.touchTargets}`} onSubmit={(event) => void onSave(event)} noValidate>
            {!view.secureStorageReady ? (
              <StatusBanner tone="error">{view.secureStorageMessage || "ذخیره‌سازی امن فین‌تک آماده نیست."}</StatusBanner>
            ) : null}
            <dl className={styles.summary}>
              <div>
                <dt>وضعیت اتصال</dt>
                <dd>{view.configured ? "کامل" : "ناقص"}</dd>
              </div>
              <div>
                <dt>روش احراز</dt>
                <dd>{view.authMode === "direct_token" ? "توکن صادرشده" : "دریافت خودکار توکن"}</dd>
              </div>
              <div>
                <dt>محیط</dt>
                <dd>{view.environment === "production" ? "عملیاتی" : view.environment === "sandbox" ? "آزمایشی" : "انتخاب نشده"}</dd>
              </div>
              <div>
                <dt>نسخهٔ پیکربندی</dt>
                <dd>{view.configVersion.toLocaleString("fa-IR")}</dd>
              </div>
              <div>
                <dt>آخرین تغییر</dt>
                <dd>{formatDate(view.updatedAt)}</dd>
              </div>
            </dl>
            {view.missingFields.length > 0 ? (
              <StatusBanner tone="warning">
                برای اتصال این مقادیر لازم است: {view.missingFields.map((f) => FIELD_LABELS[f] ?? f).join("، ")}.
              </StatusBanner>
            ) : null}

            <div className={styles.tabs} role="tablist" aria-label="بخش‌های تنظیمات فین‌تک">
              {TABS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  id={`finnotech-tab-${item.id}`}
                  className={styles.tab}
                  aria-selected={tab === item.id}
                  aria-controls={`finnotech-panel-${item.id}`}
                  onClick={() => selectTab(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {tab === "connection" ? (
              <Panel title="اطلاعات اتصال">
                <div role="tabpanel" id="finnotech-panel-connection" aria-labelledby="finnotech-tab-connection" className={styles.panelBody}>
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
                      دریافت خودکار توکن (Client Credentials): شناسه برنامه، گذرواژه برنامه و کد ملی فراخواننده لازم است.
                    </label>
                    <label className={styles.choice}>
                      <input
                        type="radio"
                        name="finnotech-auth-mode"
                        value="direct_token"
                        checked={authMode === "direct_token"}
                        onChange={() => setAuthMode("direct_token")}
                      />
                      توکن صادرشده در کنسول فین‌تک: شناسه برنامه و توکن دسترسی لازم است. پس از انقضا، توکن تازه را در همین صفحه وارد کنید.
                    </label>
                    {authMode === "direct_token" ? (
                      <label className={styles.choice}>
                        <input
                          type="checkbox"
                          checked={fallback}
                          onChange={(event) => setFallback(event.target.checked)}
                          aria-describedby="finnotech-fallback-help"
                        />
                        اجازه دریافت خودکار توکن پس از انقضا یا رد توکن صادرشده
                      </label>
                    ) : null}
                    {authMode === "direct_token" ? (
                      <p id="finnotech-fallback-help" className={panelStyles.muted}>
                        به‌طور پیش‌فرض خاموش است: با انقضا یا رد توکن صادرشده، سرویس‌های فین‌تک بسته می‌شوند و روش احراز به‌طور ضمنی تغییر نمی‌کند. با روشن کردن آن، اگر گذرواژه برنامه و کد ملی ذخیره باشد، سرویس هویت با Client Credentials توکن تازه می‌گیرد.
                      </p>
                    ) : null}
                  </fieldset>
                  <div className={styles.fieldGroup}>
                    <label className={panelStyles.muted} htmlFor="finnotech-environment">
                      محیط آزمایشی / عملیاتی (الزامی)
                    </label>
                    <select
                      id="finnotech-environment"
                      className={styles.select}
                      value={environment}
                      onChange={(event) => setEnvironment(event.target.value as "" | "sandbox" | "production")}
                    >
                      <option value="">انتخاب نشده</option>
                      <option value="sandbox">آزمایشی</option>
                      <option value="production">عملیاتی</option>
                    </select>
                    <p className={styles.host}>
                      میزبان مشتق‌شده:{" "}
                      <span className="ltr-isolate" dir="ltr">
                        {derivedHost}
                      </span>
                    </p>
                  </div>
                  <TextInput
                    label="شناسه برنامه (Client ID) — الزامی"
                    value={clientId}
                    onChange={(event) => setClientId(event.target.value)}
                    error={fieldErrors.clientId}
                    ltr
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <SecretInput
                    label={`گذرواژه برنامه (Client Secret) — ${authMode === "client_credentials" ? "الزامی" : "اختیاری"}`}
                    value={secret}
                    onChange={(event) => setSecret(event.target.value)}
                    error={fieldErrors.secret}
                    hint={view.secretConfigured ? "ذخیره شده (مخفی). خالی بگذارید تا مقدار فعلی حفظ شود." : "ذخیره نشده."}
                    autoComplete="new-password"
                    disabled={!view.secureStorageReady}
                  />
                  <SecretInput
                    label={`توکن دسترسی (Access Token) — ${authMode === "direct_token" ? "الزامی" : "اختیاری"}`}
                    value={accessToken}
                    onChange={(event) => setAccessToken(event.target.value)}
                    error={fieldErrors.accessToken}
                    hint={view.accessTokenConfigured ? "ذخیره شده (مخفی). خالی بگذارید تا مقدار فعلی حفظ شود." : "ذخیره نشده."}
                    autoComplete="off"
                    disabled={!view.secureStorageReady}
                  />
                  <SecretInput
                    label="توکن تمدید (Refresh Token) — اختیاری"
                    value={refreshToken}
                    onChange={(event) => setRefreshToken(event.target.value)}
                    error={fieldErrors.refreshToken}
                    hint={view.token.refreshTokenConfigured ? "ذخیره شده (مخفی). خالی بگذارید تا مقدار فعلی حفظ شود." : "ذخیره نشده."}
                    autoComplete="off"
                    disabled={!view.secureStorageReady}
                  />
                  <TextInput
                    label={`کد ملی فراخواننده — ${authMode === "client_credentials" ? "الزامی" : "در صورت نیاز"}`}
                    value={nid}
                    onChange={(event) => setNid(event.target.value)}
                    error={fieldErrors.nid}
                    hint={`ذخیره‌شده: ${view.nidMasked || "ندارد"}. خالی بگذارید تا مقدار فعلی حفظ شود.`}
                    ltr
                    inputMode="numeric"
                    autoComplete="off"
                  />
                  {storedMaterial ? (
                    <div className={styles.fieldGroup}>
                      <label className={styles.choice}>
                        <input
                          type="checkbox"
                          checked={replace}
                          onChange={(event) => setReplace(event.target.checked)}
                          aria-describedby="finnotech-replace-help"
                          aria-invalid={Boolean(fieldErrors.replace)}
                        />
                        جایگزینی اطلاعات اتصال
                      </label>
                      <p id="finnotech-replace-help" className={panelStyles.muted}>
                        مقادیر محرمانهٔ ذخیره‌شده فقط با تأیید این گزینه جایگزین می‌شوند. نسخهٔ قبلی در تاریخچه برای بازگردانی می‌ماند.
                      </p>
                      {fieldErrors.replace ? <p className={styles.fieldError}>{fieldErrors.replace}</p> : null}
                    </div>
                  ) : null}
                  <div className={styles.actions}>{saveButton}</div>
                  <div className={styles.fieldGroup}>
                    <label className={panelStyles.muted} htmlFor="finnotech-check-scope">
                      اسکوپ بررسی اتصال
                    </label>
                    <select
                      id="finnotech-check-scope"
                      className={styles.select}
                      value={checkScope}
                      onChange={(event) => setCheckScope(event.target.value)}
                    >
                      {SERVICE_KEYS.map((key) => (
                        <option key={key} value={SERVICE_SCOPES[key]}>
                          {SERVICE_LABELS[key]}
                        </option>
                      ))}
                    </select>
                    <p className={panelStyles.muted}>
                      بررسی اتصال فقط از سرویس توکن فین‌تک با شناسه، گذرواژه و کد ملی ذخیره‌شده توکن می‌گیرد؛ پیامکی نمی‌فرستد و هزینهٔ استعلام ندارد.
                    </p>
                    <div className={styles.actions}>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => void onCheck()}
                        disabled={busy !== null || !view.secretConfigured || !view.nidConfigured || !view.environment}
                        aria-busy={busy === `check:${checkScope}`}
                      >
                        {busy === `check:${checkScope}` ? "در حال بررسی…" : "بررسی اتصال"}
                      </Button>
                    </div>
                  </div>
                  {check ? (
                    <StatusBanner tone={check.credentialCheck === "succeeded" ? "info" : "error"}>
                      {check.credentialCheck === "succeeded" ? "دریافت توکن برای اسکوپ بررسی‌شده انجام شد." : "دریافت توکن انجام نشد."}{" "}
                      اسکوپ در پاسخ:{" "}
                      {flagLabel(check.scopeEntitled === true ? "yes" : check.scopeEntitled === false ? "no" : "unknown")}. {check.proves}
                      {check.message ? (
                        <>
                          <br />
                          {check.message}
                        </>
                      ) : null}
                    </StatusBanner>
                  ) : null}
                </div>
              </Panel>
            ) : null}

            {tab === "tokens" ? (
              <Panel title="مدیریت توکن‌ها">
                <div role="tabpanel" id="finnotech-panel-tokens" aria-labelledby="finnotech-tab-tokens" className={styles.panelBody}>
                  <dl className={styles.statusGrid}>
                    <div>
                      <dt>توکن دسترسی</dt>
                      <dd>
                        {view.accessTokenConfigured
                          ? view.token.source === "rotated"
                            ? "ذخیره شده (تمدیدشده)"
                            : "ذخیره شده"
                          : "ذخیره نشده"}
                      </dd>
                    </div>
                    <div>
                      <dt>انقضا</dt>
                      <dd>
                        {view.token.expiresAt
                          ? `${formatDate(view.token.expiresAt)}${view.token.expired ? " (منقضی)" : ""}`
                          : "نامشخص"}
                      </dd>
                    </div>
                    <div>
                      <dt>توکن تمدید</dt>
                      <dd>{view.token.refreshTokenConfigured ? "ذخیره شده" : "ذخیره نشده"}</dd>
                    </div>
                    <div>
                      <dt>تمدید خودکار</dt>
                      <dd>{view.refreshAvailable ? "فعال" : "غیرفعال"}</dd>
                    </div>
                  </dl>
                  {view.token.scopes ? (
                    <p className={panelStyles.muted}>
                      اسکوپ‌های توکن:{" "}
                      <span className="ltr-isolate" dir="ltr">
                        {view.token.scopes.join(", ") || "—"}
                      </span>
                    </p>
                  ) : null}
                  {!view.refreshAvailable ? (
                    <StatusBanner tone="warning">
                      تمدید توکن غیرفعال است. مستندات فین‌تک برای این سرویس دو نشانی متفاوت دارد و تا تأیید قرارداد فنی آن، هیچ درخواست تمدیدی ارسال نمی‌شود. توکن تمدید ذخیره می‌ماند.
                      {" "}
                      {view.authMode === "direct_token"
                        ? view.clientCredentialsFallback
                          ? "پس از انقضا، سرویس هویت با Client Credentials توکن تازه می‌گیرد."
                          : "پس از انقضا، توکن تازه را از کنسول فین‌تک در بخش اطلاعات اتصال وارد کنید."
                        : "در روش دریافت خودکار، سرویس هویت پیش از انقضا توکن تازه می‌گیرد."}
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
                    <Button type="button" variant="ghost" onClick={() => selectTab("connection")} disabled={busy !== null}>
                      جایگزینی اطلاعات اتصال
                    </Button>
                  </div>
                  {validity ? (
                    <StatusBanner tone={!validity.present || validity.expired ? "warning" : "info"}>{validity.message}</StatusBanner>
                  ) : null}
                </div>
              </Panel>
            ) : null}

            {tab === "services" ? (
              <Panel title="وضعیت سرویس‌ها">
                <div role="tabpanel" id="finnotech-panel-services" aria-labelledby="finnotech-tab-services" className={styles.panelBody}>
                  <p className={panelStyles.muted}>
                    هر سرویس مستقل است. «احراز شده» یعنی برای این نسخهٔ اعتبارنامه توکن همان اسکوپ صادر شد؛ «عملیاتی» فقط پس از فراخوانی واقعی موفق سرویس هویت نمایش داده می‌شود.
                  </p>
                  <ul className={styles.serviceList}>
                    {SERVICE_KEYS.map((key) => {
                      const status = view.serviceStatus[key];
                      const state = STATE_LABELS[status.state] ?? STATE_LABELS.not_configured;
                      const message = view.readiness?.[key]?.message;
                      return (
                        <li key={key} className={styles.serviceCard}>
                          <div className={styles.serviceHead}>
                            <strong>{SERVICE_LABELS[key]}</strong>
                            <span className={styles.badge} data-tone={state.tone}>
                              {state.label}
                            </span>
                          </div>
                          <p className={styles.scope} dir="ltr">
                            {SERVICE_SCOPES[key]}
                          </p>
                          <dl className={styles.statusGrid}>
                            <div>
                              <dt>پیکربندی‌شده</dt>
                              <dd>{flagLabel(status.configured)}</dd>
                            </div>
                            <div>
                              <dt>فعال</dt>
                              <dd>{flagLabel(status.serviceEnabled)}</dd>
                            </div>
                            <div>
                              <dt>احراز شده</dt>
                              <dd>{flagLabel(status.credentialCheck)}</dd>
                            </div>
                            <div>
                              <dt>در قرارداد</dt>
                              <dd>{status.contracted ? "بله" : "خیر"}</dd>
                            </div>
                            <div>
                              <dt>مجوز تأییدشده</dt>
                              <dd>{flagLabel(status.contractEntitlement)}</dd>
                            </div>
                            <div>
                              <dt>عملیاتی</dt>
                              <dd>{flagLabel(status.operationalVerification)}</dd>
                            </div>
                          </dl>
                          {message ? <StatusBanner tone="warning">{message}</StatusBanner> : null}
                          <div className={styles.actions}>
                            <label className={styles.choice}>
                              <input
                                type="checkbox"
                                checked={services[key] && status.contractConfirmed}
                                disabled={!status.contractConfirmed}
                                onChange={(event) => setServices({ ...services, [key]: event.target.checked })}
                              />
                              فعال‌سازی سرویس
                            </label>
                            <Button
                              type="button"
                              variant="secondary"
                              onClick={() => void onCheck(SERVICE_SCOPES[key])}
                              disabled={busy !== null || !view.secretConfigured || !view.nidConfigured || !view.environment || !status.contractConfirmed}
                              aria-busy={busy === `check:${SERVICE_SCOPES[key]}`}
                            >
                              {busy === `check:${SERVICE_SCOPES[key]}` ? "در حال بررسی…" : "بررسی اتصال این سرویس"}
                            </Button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  <div className={styles.actions}>{saveButton}</div>
                </div>
              </Panel>
            ) : null}

            {tab === "sms" ? (
              <Panel title="تنظیمات پیامک">
                <div role="tabpanel" id="finnotech-panel-sms" aria-labelledby="finnotech-tab-sms" className={styles.panelBody}>
                  <p className={panelStyles.muted}>
                    وضعیت: {view.smsConfigured ? "سرشماره ثبت شده" : "سرشماره ثبت نشده"}. این بخش سیاست رمز یک‌بارمصرف را تغییر نمی‌دهد و پیامک آزمایشی نمی‌فرستد.
                  </p>
                  <TextInput
                    label="سرشماره پیامک — در صورت نیاز"
                    value={smsFrom}
                    onChange={(event) => setSmsFrom(event.target.value)}
                    hint="برای پیامک رمز یک‌بارمصرف فین‌تکست لازم است."
                    ltr
                    inputMode="numeric"
                    autoComplete="off"
                  />
                  <TextInput
                    label="شناسه قالب پیامک — در صورت نیاز"
                    value={templateId}
                    onChange={(event) => setTemplateId(event.target.value)}
                    ltr
                    autoComplete="off"
                  />
                  <div className={styles.actions}>{saveButton}</div>
                </div>
              </Panel>
            ) : null}

            {tab === "history" ? (
              <Panel title="تاریخچه تغییرات">
                <div role="tabpanel" id="finnotech-panel-history" aria-labelledby="finnotech-tab-history" className={styles.panelBody}>
                  <p className={panelStyles.muted}>
                    هر ذخیره یک نسخهٔ جدید در Vault است. فقط نام فیلدهای تغییرکرده نمایش داده می‌شود، نه مقدار آن‌ها. بازگردانی، نسخهٔ قدیمی را به‌عنوان نسخهٔ تازه ثبت می‌کند.
                  </p>
                  {busy === "history" && !history ? <p>در حال بارگذاری…</p> : null}
                  {history && history.versions.length === 0 ? <p className={panelStyles.muted}>هنوز نسخه‌ای ذخیره نشده است.</p> : null}
                  {history && history.versions.length > 0 ? (
                    <div className={styles.tableWrap}>
                      <table className={styles.table}>
                        <caption className="visually-hidden">نسخه‌های پیکربندی فین‌تک</caption>
                        <thead>
                          <tr>
                            <th scope="col">نسخه</th>
                            <th scope="col">زمان</th>
                            <th scope="col">عملیات</th>
                            <th scope="col">کاربر</th>
                            <th scope="col">فیلدهای تغییرکرده</th>
                            <th scope="col">اقدام</th>
                          </tr>
                        </thead>
                        <tbody>
                          {history.versions.map((item) => (
                            <tr key={item.version}>
                              <td className={styles.numeric}>{item.version.toLocaleString("fa-IR")}</td>
                              <td>{formatDate(item.createdAt)}</td>
                              <td>
                                {OPERATION_LABELS[item.operation] ?? (item.operation || "—")}
                                {item.restoredFrom ? ` از نسخهٔ ${item.restoredFrom.toLocaleString("fa-IR")}` : ""}
                              </td>
                              <td dir="ltr" className={styles.identifier}>
                                {shortActor(item.actorId)}
                              </td>
                              <td>{item.changedFields.length ? item.changedFields.map((f) => FIELD_LABELS[f] ?? f).join("، ") : "—"}</td>
                              <td>
                                {item.current ? (
                                  "نسخهٔ فعلی"
                                ) : item.available ? (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    onClick={() => void onRollback(item.version)}
                                    disabled={busy !== null}
                                    aria-busy={busy === `rollback:${item.version}`}
                                  >
                                    بازگردانی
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
                  <h3 className={styles.subTitle}>رخدادهای ممیزی</h3>
                  {history?.auditMessage ? <p className={panelStyles.muted}>{history.auditMessage}</p> : null}
                  {history?.audit && history.audit.length === 0 ? <p className={panelStyles.muted}>رخدادی ثبت نشده است.</p> : null}
                  {history?.audit && history.audit.length > 0 ? (
                    <div className={styles.tableWrap}>
                      <table className={styles.table}>
                        <caption className="visually-hidden">رخدادهای ممیزی فین‌تک</caption>
                        <thead>
                          <tr>
                            <th scope="col">زمان</th>
                            <th scope="col">عملیات</th>
                            <th scope="col">نتیجه</th>
                            <th scope="col">کاربر</th>
                            <th scope="col">علت</th>
                          </tr>
                        </thead>
                        <tbody>
                          {history.audit.map((row, index) => (
                            <tr key={`${row.at}-${index}`}>
                              <td>{formatDate(row.at)}</td>
                              <td dir="ltr" className={styles.identifier}>
                                {AUDIT_ACTION_LABELS[row.action] ?? row.action}
                              </td>
                              <td>{row.status === "success" ? "موفق" : row.status === "denied" ? "رد دسترسی" : "ناموفق"}</td>
                              <td dir="ltr" className={styles.identifier}>
                                {shortActor(row.actorId)}
                              </td>
                              <td dir="ltr" className={styles.identifier}>
                                {row.reason ?? "—"}
                              </td>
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
              </Panel>
            ) : null}
          </form>
        ) : null}
      </AdminShell>
    </>
  );
}
