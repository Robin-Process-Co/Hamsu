/**
 * SMS provider settings. Credentials are only ever shown as delivered or not; no value
 * reaches this component. Whether a message can leave is stated before anything else.
 */
import { useEffect, useState, type FormEvent } from "react";
import { toLatinDigits } from "../../lib/support-policy-form";
import { Button } from "../ui/Button";
import { TextInput } from "../ui/Field";
import { Panel } from "../ui/Panel";
import { StatusBanner } from "../ui/StatusBanner";
import { Confirm, Gate, Tag, type Can } from "./kit";
import styles from "./comms.module.css";

export type SmsProvider = {
  key: string; enabled: boolean; isDefault: boolean; sender: string | null; version: number;
  available: boolean; credentialsDelivered: boolean; sendingSwitch: boolean;
};
export type ProviderInput = { enabled: boolean; isDefault: boolean; sender: string | null; version: number };
export type Failover = { enabled: boolean; version: number };

/** A command the service answered with a refusal: nothing was changed. */
export class CommandRefused extends Error {
  constructor(readonly code: string) { super(code); }
}

const NAMES: Record<string, string> = { magfa: "مگفا", finnotech: "فینوتک" };
const REFUSALS: Record<string, string> = {
  VERSION_CONFLICT: "تنظیمات در این فاصله تغییر کرده است. مقدارهای فعلی را بخوانید و دوباره تلاش کنید.",
  SENDER_REQUIRED: "برای فعال‌سازی، شمارهٔ خط فرستنده لازم است.",
  VALIDATION_FAILED: "شمارهٔ خط فرستنده پذیرفته نشد.",
  PROVIDER_CANNOT_SEND: "این سرویس‌دهنده هنوز نمی‌تواند ارسال کند؛ پیش‌فرض شدن آن همهٔ پیامک‌های اعلان را متوقف می‌کند.",
  SECOND_PROVIDER_NOT_READY: "سرویس‌دهندهٔ دوم آماده نیست: باید در پنل فعال و کلید سرور آن روشن باشد و اعتبارنامه و خط فرستنده داشته باشد.",
  PROVIDER_NOT_AVAILABLE: "برای این سرویس‌دهنده آداپتور پیامک وجود ندارد.",
  SMS_PROVIDER_NOT_CONFIGURED: "اعتبارنامهٔ سرویس‌دهنده تحویل سامانه نشده است.",
};

/** Why nothing leaves through this provider; empty when a message can be sent. */
const blockers = (p: SmsProvider) => [
  !p.sendingSwitch && "ارسال در تنظیمات سرور خاموش است (از پنل تغییر نمی‌کند).",
  !p.enabled && "در پنل فعال نشده است.",
  !p.isDefault && "سرویس‌دهندهٔ پیش‌فرض نیست.",
  !p.credentialsDelivered && "اعتبارنامه تنظیم نشده است.",
  !p.sender && "خط فرستنده ثبت نشده است.",
].filter((reason): reason is string => !!reason);

const balanceFailure = (err: unknown): string => {
  if (!(err instanceof CommandRefused)) return "پاسخ سامانه دریافت نشد.";
  if (err.code === "MAGFA_NO_ANSWER") return "سرویس‌دهنده پاسخ نداد.";
  const refused = /^MAGFA_(\d+)$/.exec(err.code);
  return refused ? `سرویس‌دهنده درخواست را رد کرد (کد ${refused[1]}).` : REFUSALS[err.code] ?? "";
};

function Provider({ provider, manage, onSave, onBalance, onReload, onEdited }: {
  provider: SmsProvider; manage: boolean;
  onSave: (key: string, input: ProviderInput) => Promise<unknown>;
  onBalance: (key: string) => Promise<{ balance: string }>;
  onReload: () => Promise<unknown>;
  onEdited?: (edited: boolean) => void;
}) {
  const [sender, setSender] = useState(provider.sender ?? "");
  const [enabled, setEnabled] = useState(provider.enabled);
  const [asDefault, setAsDefault] = useState(false);
  const [busy, setBusy] = useState(false);
  const [senderError, setSenderError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [balance, setBalance] = useState<string | null>(null);
  // Set when the typed values may no longer match what is stored: nothing is saved until it is read again.
  const [stale, setStale] = useState(false);
  const [reread, setReread] = useState(false);
  const [confirming, setConfirming] = useState<string | null | undefined>(undefined);
  // New stored values are taken into an untouched form; typed values are never overwritten.
  const [base, setBase] = useState({ sender: provider.sender ?? "", enabled: provider.enabled });
  if (base.sender !== (provider.sender ?? "") || base.enabled !== provider.enabled) {
    if (sender === base.sender && enabled === base.enabled) {
      setSender(provider.sender ?? "");
      setEnabled(provider.enabled);
    }
    setBase({ sender: provider.sender ?? "", enabled: provider.enabled });
  }
  const name = NAMES[provider.key] ?? provider.key;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || stale) return;
    const line = toLatinDigits(sender).trim();
    const wrong = line && !/^\+?\d{4,20}$/.test(line) ? "فقط رقم، با یا بدون + در آغاز."
      : enabled && !line ? REFUSALS.SENDER_REQUIRED : null;
    setSenderError(wrong);
    setOutcome(null);
    if (wrong) return;
    // Enabling while the server switch is on starts real sending: it is asked first.
    if (enabled && (!provider.enabled || asDefault) && provider.sendingSwitch) setConfirming(line || null);
    else void save(line || null);
  }

  async function save(line: string | null) {
    setConfirming(undefined);
    setBusy(true);
    try {
      await onSave(provider.key, { enabled, isDefault: provider.isDefault || asDefault, sender: line, version: provider.version });
      setAsDefault(false);
      setSender(line ?? "");
      setReread(false);
      setOutcome({ tone: "success", text: "ثبت شد." });
    } catch (err) {
      setStale(!(err instanceof CommandRefused) || err.code === "VERSION_CONFLICT");
      setOutcome({
        tone: "error",
        text: err instanceof CommandRefused
          ? `ثبت نشد. ${REFUSALS[err.code] ?? "سرویس درخواست را نپذیرفت."}`
          : "نتیجهٔ ثبت مشخص نیست. پیش از تلاش دوباره، وضعیت فعلی را بررسی کنید. مقدارهای فرم پاک نشده‌اند.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function reload() {
    if (busy) return;
    setBusy(true);
    try {
      await onReload();
      setStale(false);
      setReread(true);
      setOutcome(null);
    } catch {
      setOutcome({ tone: "error", text: "خواندن وضعیت فعلی ممکن نشد." });
    } finally {
      setBusy(false);
    }
  }

  async function ask() {
    if (busy) return;
    setBusy(true);
    setOutcome(null);
    setBalance(null);
    try {
      setBalance((await onBalance(provider.key)).balance);
    } catch (err) {
      setOutcome({ tone: "error", text: `موجودی دریافت نشد. ${balanceFailure(err)}` });
    } finally {
      setBusy(false);
    }
  }

  const reasons = blockers(provider);
  // While a confirmation is open, the form is what will be saved: it cannot be changed.
  const locked = confirming !== undefined;
  const typed = sender !== (provider.sender ?? "") || enabled !== provider.enabled || asDefault;
  // A provider without a form has nothing to send.
  const edited = provider.available ? typed : undefined;
  useEffect(() => {
    if (edited !== undefined) onEdited?.(edited);
  }, [onEdited, edited]);
  return (
    <Panel title={name}>
      <div className={styles.stack}>
        <div className={styles.row}>
          {provider.isDefault ? <Tag tone="good">پیش‌فرض</Tag> : null}
          {provider.available ? (
            <Tag tone={reasons.length ? "warn" : "good"}>{reasons.length ? "ارسال خاموش" : "آمادهٔ ارسال"}</Tag>
          ) : <Tag>پیاده‌سازی نشده</Tag>}
        </div>
        {!provider.available ? (
          <p className={styles.muted}>برای پیامک اعلان‌ها آداپتور این سرویس‌دهنده ساخته نشده است.</p>
        ) : (
          <>
            {reasons.length ? <ul className={styles.muted} aria-label={`دلایل خاموش بودن ارسال ${name}`}>{reasons.map((r) => <li key={r}>{r}</li>)}</ul> : null}
            <p className={styles.muted}>
              اعتبارنامه: <strong>{provider.credentialsDelivered ? "تنظیم شده" : "تنظیم نشده"}</strong>. مقدار آن نمایش داده نمی‌شود.
            </p>
            <form className={styles.stack} noValidate onSubmit={submit}>
              <div className={styles.narrow}>
                <TextInput label={`خط فرستندهٔ ${name}`} ltr inputMode="tel" value={sender} error={senderError}
                  disabled={!manage} readOnly={busy || locked} onChange={(e) => setSender(e.target.value)} />
              </div>
              <label className={styles.check}>
                <input type="checkbox" checked={enabled} disabled={!manage || busy || locked} onChange={(e) => setEnabled(e.target.checked)} />
                فعال در پنل
              </label>
              {!provider.isDefault ? (
                <label className={styles.check}>
                  <input type="checkbox" checked={asDefault} disabled={!manage || busy || locked} onChange={(e) => setAsDefault(e.target.checked)} />
                  پیش‌فرض شود
                </label>
              ) : null}
              {outcome ? <StatusBanner tone={outcome.tone}>{outcome.text}</StatusBanner> : null}
              {reread ? (
                <p role="status" className={styles.muted}>
                  وضعیت فعلی: خط فرستنده <bdi dir="ltr">{provider.sender ?? "—"}</bdi>، {provider.enabled ? "در پنل فعال" : "در پنل غیرفعال"}.{typed ? " مقدارهای فرم همان است که وارد کرده‌اید." : ""}
                </p>
              ) : null}
              {stale ? <div><Button type="button" variant="secondary" disabled={busy} onClick={() => void reload()}>خواندن وضعیت فعلی</Button></div> : null}
              {confirming !== undefined ? (
                <Confirm text="با ثبت، پیامک اعلان‌ها، از جمله پیامک‌های در صف، واقعاً ارسال می‌شود." action="فعال‌سازی ارسال" keep="ارسال خاموش بماند" busy={busy}
                  onConfirm={() => void save(confirming)} onCancel={() => setConfirming(undefined)} />
              ) : null}
              {manage ? (
                <div className={styles.row}>
                  <Button type="submit" disabled={busy || stale || locked}>ثبت تنظیمات</Button>
                  {provider.key === "magfa" ? <Button type="button" variant="secondary" disabled={busy || !provider.credentialsDelivered} onClick={() => void ask()}>استعلام موجودی</Button> : null}
                </div>
              ) : <p className={styles.muted}>برای تغییر، مجوز «مدیریت مسیر کانال‌ها» لازم است.</p>}
              {balance !== null ? <p role="status">موجودی اعلامی سرویس‌دهنده: <bdi dir="ltr">{balance}</bdi></p> : null}
            </form>
          </>
        )}
      </div>
    </Panel>
  );
}

/** Whether a message can leave at all. It is said before anything else. */
export function SendingState({ providers }: { providers: SmsProvider[] }) {
  return providers.some((p) => p.available && !blockers(p).length) ? null : (
    <StatusBanner tone="warning">ارسال پیامک اعلان‌ها با سرویس‌دهندهٔ پیش‌فرض خاموش است.</StatusBanner>
  );
}

/** Whether a definitely failed SMS also goes to the second provider. Saved by its own button. */
function FailoverSetting({ failover, providers, manage, onChange, onReload }: {
  failover: Failover; providers: SmsProvider[]; manage: boolean; onChange: (input: Failover) => Promise<unknown>;
  onReload: () => Promise<unknown>;
}) {
  // Set when what is shown may no longer be what is stored: it is read again before another change.
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [outcome, setOutcome] = useState<string | null>(null);
  const second = providers.find((p) => !p.isDefault && p.available);
  const ready = !!second && second.enabled && second.sendingSwitch && second.credentialsDelivered && !!second.sender;
  async function change(enabled: boolean) {
    setAsking(false);
    setBusy(true);
    setOutcome(null);
    try {
      await onChange({ enabled, version: failover.version });
    } catch (err) {
      setStale(!(err instanceof CommandRefused) || err.code === "VERSION_CONFLICT");
      setOutcome(err instanceof CommandRefused
        ? `ثبت نشد. ${REFUSALS[err.code] ?? "سرویس درخواست را نپذیرفت."}`
        : "نتیجهٔ ثبت مشخص نیست. پیش از تلاش دوباره، وضعیت فعلی را بررسی کنید.");
    } finally {
      setBusy(false);
    }
  }
  async function reload() {
    setBusy(true);
    try {
      await onReload();
      setStale(false);
      setOutcome(null);
    } catch {
      setOutcome("خواندن وضعیت فعلی ممکن نشد.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Panel title="جابه‌جایی خودکار">
      <div className={styles.stack}>
        <div className={styles.row}>
          <Tag tone={failover.enabled && ready ? "good" : "warn"}>{!failover.enabled ? "خاموش" : ready ? "روشن" : "روشن، ولی سرویس‌دهندهٔ دوم آماده نیست"}</Tag>
        </div>
        <p className={styles.muted}>فقط وقتی سرویس‌دهندهٔ پیش‌فرض پیامک را قطعاً نپذیرفته یا تحویل‌نشدن آن تأیید شده باشد، همان پیامک یک بار با سرویس‌دهندهٔ دوم فرستاده می‌شود. اگر نتیجه نامشخص باشد، دوباره فرستاده نمی‌شود.</p>
        {outcome ? <StatusBanner tone="error">{outcome}</StatusBanner> : null}
        {stale ? <div><Button type="button" variant="secondary" disabled={busy} onClick={() => void reload()}>خواندن وضعیت فعلی</Button></div> : null}
        {asking ? (
          <Confirm text="با روشن‌کردن، پیامک‌های ناموفق ممکن است با سرویس‌دهندهٔ دوم و با هزینهٔ آن ارسال شود." action="روشن شود" keep="خاموش بماند" busy={busy}
            onConfirm={() => void change(true)} onCancel={() => setAsking(false)} />
        ) : null}
        {manage && !asking ? (
          <div>
            <Button type="button" variant="secondary" disabled={busy || stale} onClick={() => (failover.enabled ? void change(false) : setAsking(true))}>
              {failover.enabled ? "خاموش‌کردن جابه‌جایی" : "روشن‌کردن جابه‌جایی"}
            </Button>
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

export function SmsProviders({ can, providers, onSave, onBalance, onReload, onEdited, state = true, failover, onFailover }: {
  /** Absent where the service does not state it. */
  failover?: Failover;
  onFailover?: (input: Failover) => Promise<unknown>;
  /** Off where the page shows `SendingState` above its tabs. */
  state?: boolean;
  /** Says whether typed settings were not sent yet. Must be stable between renders. */
  onEdited?: (edited: boolean) => void;
  can: Can; providers: SmsProvider[];
  onSave: (key: string, input: ProviderInput) => Promise<unknown>;
  onBalance: (key: string) => Promise<{ balance: string }>;
  onReload: () => Promise<unknown>;
}) {
  return (
    <Gate allowed={can("communications:view")} permission="communications:view">
      <div className={styles.stack}>
        {state ? <SendingState providers={providers} /> : null}
        {providers.map((p) => (
          <Provider key={p.key} provider={p} manage={can("communications:channels_manage")} onSave={onSave} onBalance={onBalance} onReload={onReload} onEdited={onEdited} />
        ))}
        {failover && onFailover ? (
          <FailoverSetting failover={failover} providers={providers} manage={can("communications:channels_manage")} onChange={onFailover} onReload={onReload} />
        ) : null}
      </div>
    </Gate>
  );
}
