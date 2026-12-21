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
  shahkar: "شاهکار",
  smsOtp: "پیامک رمز یک‌بارمصرف فین‌تکست",
  visualKyc: "احراز تصویری",
  companyInfo: "اطلاعات شرکت",
  boardMembers: "اعضای هیئت‌مدیره",
  authorizedSignatories: "صاحبان امضای مجاز",
  membershipMatch: "تطبیق عضویت",
  identificationInquiry: "استعلام هویت (آماده، غیراجباری)",
  ocr: "خواندن کارت ملی OCR (آماده، غیراجباری)",
  deathStatusInquiry: "استعلام وضعیت حیات",
  foreignerIdInquiry: "استعلام اتباع خارجی",
  smsShahkar: "تطبیق موبایل و کد ملی با پیامک (در انتظار تأیید قرارداد)",
  chaparMessaging: "پیامک چاپار (در انتظار مستندات فین‌تک)",
} as const;

const SERVICE_SCOPES = {
  shahkar: "facility:shahkar:get",
  smsOtp: "facility:finnotext-otp:post",
  visualKyc: "kyc:compare-live-video-with-national-card-image:post",
  companyInfo: "kyb:company-info:get",
  boardMembers: "kyb:board-members:get",
  authorizedSignatories: "kyb:authorized-signatories:get",
  membershipMatch: "kyb:match-legal-id-with-members:get",
  identificationInquiry: "kyc:identification-inquiry:get",
  ocr: "kyc:ocr-verification:post",
  deathStatusInquiry: "kyc:death-status-inquiry:get",
  foreignerIdInquiry: "kyc:foreigner-id-inquiry:get",
  smsShahkar: "kyc:sms-shahkar-send:get",
  chaparMessaging: "messaging:chapar:post",
} as const;

type ServiceKey = keyof typeof SERVICE_LABELS;

type ReadinessFlag = "yes" | "no" | "unknown";

type ServiceStatus = {
  contractConfirmed?: boolean;
  configured: ReadinessFlag;
  credentialCheck: ReadinessFlag;
  contractEntitlement: ReadinessFlag;
  serviceEnabled: boolean;
  operationalVerification: ReadinessFlag;
};

type ServiceReadiness = { lastCheckedAt: string | null; message: string | null; operationalAt: string | null };

type Settings = {
  clientId: string;
  nidConfigured: boolean;
  nidMasked: string | null;
  environment: "production" | "sandbox" | null;
  host: string | null;
  configVersion: number;
  credentialVersion: number;
  secretConfigured: boolean;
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
  entitled: ReadinessFlag;
  operational: ReadinessFlag;
};

type CheckResult = {
  credentialCheck: "succeeded" | "failed";
  scopeEntitled: boolean | "unknown";
  proves: string;
  message: string | null;
  recorded?: boolean;
};

const EMPTY_SERVICES: Record<ServiceKey, boolean> = {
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

const TABS = [
  { id: "connection", label: "تنظیمات اتصال" },
  { id: "services", label: "پیکربندی سرویس‌ها" },
  { id: "sms", label: "تنظیمات پیامک" },
  { id: "history", label: "تاریخچه پیکربندی" },
] as const;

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

/**
 * Finnotech credential and service settings (D-139 / D-140).
 * The client secret is write-only. A token check is not operational verification.
 */
export default function FinnotechSettingsPage() {
  const router = useRouter();
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("connection");
  const [allowed, setAllowed] = useState(false);
  const [clientId, setClientId] = useState("");
  const [nid, setNid] = useState("");
  const [environment, setEnvironment] = useState<"" | "sandbox" | "production">("");
  const [secret, setSecret] = useState("");
  const [smsFrom, setSmsFrom] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [services, setServices] = useState(EMPTY_SERVICES);
  const [view, setView] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [checkScope, setCheckScope] = useState<string>(SERVICE_SCOPES.shahkar);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const derivedHost = useMemo(() => hostFor(environment), [environment]);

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
      if (res.status === 403) {
        setError("مجوز finnotech:manage برای این حساب موجود نیست.");
        setAllowed(false);
        setLoading(false);
        return;
      }
      if (!res.ok) {
        setError("بارگذاری تنظیمات فین‌تک ممکن نشد.");
        setLoading(false);
        return;
      }
      const body = (await res.json()) as Settings;
      applyView(body);
      setLoading(false);
    })();
  }, [router]);

  function applyView(body: Settings) {
    setView(body);
    setClientId(body.clientId || "");
    setEnvironment(body.environment || "");
    setSmsFrom(body.smsFrom || "");
    setTemplateId(body.templateId || "");
    setServices({ ...EMPTY_SERVICES, ...body.services });
    setNid("");
    setSecret("");
  }

  function validate(): boolean {
    const next: Record<string, string> = {};
    if (clientId.trim() && (clientId.trim().length > 128 || /\s/.test(clientId.trim()))) {
      next.clientId = "شناسه کلاینت معتبر نیست.";
    }
    if (nid.trim() && !/^\d{10}$/.test(nid.trim())) {
      next.nid = "کد ملی فراخواننده باید ۱۰ رقم باشد.";
    }
    setFieldErrors(next);
    return Object.keys(next).length === 0;
  }

  async function onSave(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    setCheck(null);
    if (!validate()) return;
    setSaving(true);
    try {
      const res = await fetch("/api/system/finnotech", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId,
          nid,
          environment,
          host: environment ? derivedHost : undefined,
          secret,
          smsFrom,
          templateId,
          services,
          configVersion: view?.configVersion,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof body.message === "string" ? body.message : "ذخیره ناموفق بود.");
        return;
      }
      applyView(body as Settings);
      setSuccess("ذخیره شد. رمز کلاینت در پاسخ برنمی‌گردد.");
    } catch {
      setError("ذخیره تنظیمات فین‌تک ممکن نشد.");
    } finally {
      setSaving(false);
    }
  }

  async function refresh() {
    const res = await fetch("/api/system/finnotech");
    if (res.ok) setView((await res.json()) as Settings);
  }

  async function onCheck(scope: string = checkScope) {
    setError(null);
    setCheck(null);
    setCheckScope(scope);
    setChecking(true);
    try {
      const res = await fetch("/api/system/finnotech/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof body.message === "string" ? body.message : "بررسی اتصال ناموفق بود.");
        return;
      }
      setCheck(body as CheckResult);
      await refresh();
    } catch {
      setError("بررسی اتصال ممکن نشد.");
    } finally {
      setChecking(false);
    }
  }

  return (
    <>
      <Head>
        <title>تنظیمات فین‌تک · همسو ادمین</title>
      </Head>
      <AdminShell
        title="تنظیمات فین‌تک"
        support="پیکربندی سامانه، سرویس‌های خارجی. رمز کلاینت فقط برای جایگزینی است. روشن کردن یک سرویس مجوز قراردادی یا تأیید عملیاتی ایجاد نمی‌کند."
      >
        {loading ? <p>در حال بارگذاری…</p> : null}
        {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        {success ? <StatusBanner tone="success">{success}</StatusBanner> : null}
        {view && allowed ? (
          <form className={styles.stack} onSubmit={(event) => void onSave(event)}>
            {!view.secureStorageReady ? (
              <StatusBanner tone="error">
                {view.secureStorageMessage || "ذخیره‌سازی امن فین‌تک آماده نیست."}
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
                  onClick={() => setTab(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {tab === "connection" ? (
              <Panel title="تنظیمات اتصال">
                <div
                  role="tabpanel"
                  id="finnotech-panel-connection"
                  aria-labelledby="finnotech-tab-connection"
                >
                  <p className={panelStyles.muted}>
                    وضعیت اعتبارنامه: {view.secretConfigured ? "پیکربندی‌شده (مخفی)" : "پیکربندی نشده"}
                  </p>
                  <p className={panelStyles.muted}>
                    بررسی اعتبارنامه: {flagLabel(view.credentialCheck)}. مجوز قرارداد:{" "}
                    {flagLabel(view.entitled)}. تأیید عملیاتی: {flagLabel(view.operational)}.
                  </p>
                  <p className={panelStyles.muted}>
                    کد ملی ذخیره‌شده:{" "}
                    <span className={styles.identifier} dir="ltr">
                      {view.nidMasked || "ثبت نشده"}
                    </span>
                  </p>
                  <label className={panelStyles.muted} htmlFor="finnotech-environment">
                    محیط
                  </label>
                  <select
                    id="finnotech-environment"
                    className={styles.select}
                    value={environment}
                    onChange={(event) =>
                      setEnvironment(event.target.value as "" | "sandbox" | "production")
                    }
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
                  <TextInput
                    label="شناسه کلاینت"
                    value={clientId}
                    onChange={(event) => setClientId(event.target.value)}
                    error={fieldErrors.clientId}
                    ltr
                    autoComplete="off"
                  />
                  <TextInput
                    label="کد ملی فراخواننده"
                    value={nid}
                    onChange={(event) => setNid(event.target.value)}
                    error={fieldErrors.nid}
                    hint="خالی بگذارید تا مقدار ذخیره‌شده حفظ شود. مقدار کامل هرگز بازخوانی نمی‌شود."
                    ltr
                    inputMode="numeric"
                    autoComplete="off"
                  />
                  <SecretInput
                    label="رمز کلاینت (فقط جایگزینی)"
                    value={secret}
                    onChange={(event) => setSecret(event.target.value)}
                    hint="خالی بگذارید تا رمز فعلی تغییر نکند. مقدار ذخیره‌شده هرگز نمایش داده نمی‌شود."
                    disabled={!view.secureStorageReady}
                  />
                  <div className={styles.actions}>
                    <Button
                      type="submit"
                      variant="primary"
                      disabled={saving || !view.secureStorageReady}
                      aria-busy={saving}
                    >
                      {saving ? "در حال ذخیره…" : "ذخیره"}
                    </Button>
                    <label className={panelStyles.muted} htmlFor="finnotech-check-scope">
                      اسکوپ بررسی
                    </label>
                    <select
                      id="finnotech-check-scope"
                      className={styles.select}
                      value={checkScope}
                      onChange={(event) => setCheckScope(event.target.value)}
                    >
                      {(Object.keys(SERVICE_SCOPES) as ServiceKey[]).map((key) => (
                        <option key={key} value={SERVICE_SCOPES[key]}>
                          {SERVICE_LABELS[key]}
                        </option>
                      ))}
                    </select>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => void onCheck()}
                      disabled={checking || !view.configured}
                      aria-busy={checking}
                    >
                      {checking ? "در حال بررسی…" : "بررسی اتصال"}
                    </Button>
                  </div>
                  {check ? (
                    <StatusBanner tone={check.credentialCheck === "succeeded" ? "info" : "error"}>
                      {check.credentialCheck === "succeeded"
                        ? "دریافت توکن برای اسکوپ بررسی‌شده انجام شد."
                        : "دریافت توکن انجام نشد."}{" "}
                      اسکوپ در پاسخ: {flagLabel(check.scopeEntitled === true ? "yes" : check.scopeEntitled === false ? "no" : "unknown")}.{" "}
                      {check.proves}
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

            {tab === "services" ? (
              <Panel title="پیکربندی سرویس‌ها">
                <div
                  role="tabpanel"
                  id="finnotech-panel-services"
                  aria-labelledby="finnotech-tab-services"
                >
                  <p className={panelStyles.muted}>
                    هر کلید مستقل است. وضعیت نامشخص سبز یا موفق نمایش داده نمی‌شود. OCR و استعلام هویت آماده‌اند ولی در هیچ مسیر متقاضی اجباری نیستند.
                    «بررسی اعتبارنامه» و «مجوز قرارداد» از آخرین بررسی همین نسخهٔ اعتبارنامه می‌آیند؛ «تأیید عملیاتی» از آخرین فراخوانی واقعی سرویس هویت.
                  </p>
                  <ul className={styles.serviceList}>
                    {(Object.keys(SERVICE_LABELS) as ServiceKey[]).map((key) => {
                      const status = view.serviceStatus[key];
                      return (
                        <li key={key} className={styles.serviceCard}>
                          <div className={styles.serviceHead}>
                            <strong>{SERVICE_LABELS[key]}</strong>
                            <label>
                              <input
                                className={styles.check}
                                type="checkbox"
                                checked={services[key] && status.contractConfirmed !== false}
                                disabled={status.contractConfirmed === false}
                                onChange={(event) =>
                                  setServices({ ...services, [key]: event.target.checked })
                                }
                              />{" "}
                              فعال‌سازی سرویس
                            </label>
                          </div>
                          <dl className={styles.statusGrid}>
                            <div>
                              <dt>پیکربندی‌شده</dt>
                              <dd>{flagLabel(status.configured)}</dd>
                            </div>
                            <div>
                              <dt>بررسی اعتبارنامه</dt>
                              <dd>{flagLabel(status.credentialCheck)}</dd>
                            </div>
                            <div>
                              <dt>مجوز قرارداد (با فراخوانی موفق)</dt>
                              <dd>{flagLabel(status.contractEntitlement)}</dd>
                            </div>
                            <div>
                              <dt>سرویس فعال</dt>
                              <dd>{flagLabel(status.serviceEnabled)}</dd>
                            </div>
                            <div>
                              <dt>تأیید عملیاتی</dt>
                              <dd>{flagLabel(status.operationalVerification)}</dd>
                            </div>
                          </dl>
                          {view.readiness?.[key]?.message ? (
                            <StatusBanner tone="warning">{view.readiness[key].message}</StatusBanner>
                          ) : null}
                          <div className={styles.actions}>
                            <Button
                              type="button"
                              variant="secondary"
                              onClick={() => void onCheck(SERVICE_SCOPES[key])}
                              disabled={checking || !view.configured || status.contractConfirmed === false}
                              aria-busy={checking && checkScope === SERVICE_SCOPES[key]}
                            >
                              {checking && checkScope === SERVICE_SCOPES[key] ? "در حال بررسی…" : "بررسی اتصال این سرویس"}
                            </Button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={saving || !view.secureStorageReady}
                    aria-busy={saving}
                  >
                    {saving ? "در حال ذخیره…" : "ذخیره"}
                  </Button>
                </div>
              </Panel>
            ) : null}

            {tab === "sms" ? (
              <Panel title="تنظیمات پیامک">
                <div role="tabpanel" id="finnotech-panel-sms" aria-labelledby="finnotech-tab-sms">
                  <p className={panelStyles.muted}>
                    وضعیت پیکربندی پیامک: {view.smsConfigured ? "سرشماره ثبت شده" : "سرشماره ثبت نشده"}
                  </p>
                  <p className={panelStyles.muted}>
                    این صفحه سیاست امنیتی رمز یک‌بارمصرف را تغییر نمی‌دهد و ارسال آزاد پیامک ندارد.
                  </p>
                  <TextInput
                    label="سرشماره مجاز"
                    value={smsFrom}
                    onChange={(event) => setSmsFrom(event.target.value)}
                    ltr
                    autoComplete="off"
                  />
                  <TextInput
                    label="شناسه قالب (اختیاری)"
                    value={templateId}
                    onChange={(event) => setTemplateId(event.target.value)}
                    ltr
                    autoComplete="off"
                  />
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={saving || !view.secureStorageReady}
                    aria-busy={saving}
                  >
                    {saving ? "در حال ذخیره…" : "ذخیره"}
                  </Button>
                </div>
              </Panel>
            ) : null}

            {tab === "history" ? (
              <Panel title="تاریخچه پیکربندی">
                <div
                  role="tabpanel"
                  id="finnotech-panel-history"
                  aria-labelledby="finnotech-tab-history"
                >
                  <p className={panelStyles.body}>
                    تغییرات پیکربندی در زیرساخت ممیزی موجود ثبت می‌شود. قرارداد خواندن ممیزی مجاز در این پنل پیاده نشده است؛ بنابراین تاریخچه در این صفحه نمایش داده نمی‌شود.
                  </p>
                </div>
              </Panel>
            ) : null}
          </form>
        ) : null}
      </AdminShell>
    </>
  );
}
