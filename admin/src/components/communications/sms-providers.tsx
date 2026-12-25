/**
 * SMS provider settings. Credentials are only ever shown as delivered or not; no value
 * reaches this component. Whether a message can leave is stated before anything else.
 */
import { useState, type FormEvent } from "react";
import { toLatinDigits } from "../../lib/support-policy-form";
import { Button } from "../ui/Button";
import { TextInput } from "../ui/Field";
import { Panel } from "../ui/Panel";
import { StatusBanner } from "../ui/StatusBanner";
import { Gate, Tag, type Can } from "./kit";
import styles from "./comms.module.css";

export type SmsProvider = {
  key: string; enabled: boolean; isDefault: boolean; sender: string | null; version: number;
  available: boolean; credentialsDelivered: boolean; sendingSwitch: boolean;
};
export type ProviderInput = { enabled: boolean; isDefault: boolean; sender: string | null; version: number };

/** A command the service answered with a refusal: nothing was changed. */
export class CommandRefused extends Error {
  constructor(readonly code: string) { super(code); }
}

const NAMES: Record<string, string> = { magfa: "مگفا", finnotech: "فینوتک" };
const REFUSALS: Record<string, string> = {
  VERSION_CONFLICT: "تنظیمات در این فاصله تغییر کرده است. مقدارهای فعلی را بخوانید و دوباره تلاش کنید.",
  SENDER_REQUIRED: "برای فعال‌سازی، شمارهٔ خط فرستنده لازم است.",
  VALIDATION_FAILED: "شمارهٔ خط فرستنده پذیرفته نشد.",
  PROVIDER_NOT_AVAILABLE: "برای این سرویس‌دهنده آداپتور پیامک وجود ندارد.",
  SMS_PROVIDER_NOT_CONFIGURED: "اعتبارنامهٔ سرویس‌دهنده تحویل سامانه نشده است.",
};

/** Why nothing leaves through this provider; empty when a message can be sent. */
const blockers = (p: SmsProvider) => [
  !p.sendingSwitch && "کلید استقرار ارسال خاموش است (از پنل تغییر نمی‌کند).",
  !p.enabled && "در پنل فعال نشده است.",
  !p.isDefault && "سرویس‌دهندهٔ پیش‌فرض نیست.",
  !p.credentialsDelivered && "اعتبارنامه تنظیم نشده است.",
  !p.sender && "خط فرستنده ثبت نشده است.",
].filter((reason): reason is string => !!reason);

function Provider({ provider, manage, onSave, onBalance }: {
  provider: SmsProvider; manage: boolean;
  onSave: (key: string, input: ProviderInput) => Promise<unknown>;
  onBalance: (key: string) => Promise<{ balance: string }>;
}) {
  const [sender, setSender] = useState(provider.sender ?? "");
  const [enabled, setEnabled] = useState(provider.enabled);
  const [busy, setBusy] = useState(false);
  const [senderError, setSenderError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [balance, setBalance] = useState<string | null>(null);
  const name = NAMES[provider.key] ?? provider.key;

  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const line = toLatinDigits(sender).trim();
    const wrong = line && !/^\+?\d{4,20}$/.test(line) ? "فقط رقم، با یا بدون + در آغاز."
      : enabled && !line ? REFUSALS.SENDER_REQUIRED : null;
    setSenderError(wrong);
    setOutcome(null);
    if (wrong) return;
    setBusy(true);
    try {
      await onSave(provider.key, { enabled, isDefault: provider.isDefault, sender: line || null, version: provider.version });
      setOutcome({ tone: "success", text: "ثبت شد." });
    } catch (err) {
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

  async function ask() {
    if (busy) return;
    setBusy(true);
    setOutcome(null);
    setBalance(null);
    try {
      setBalance((await onBalance(provider.key)).balance);
    } catch (err) {
      setOutcome({ tone: "error", text: `موجودی دریافت نشد.${err instanceof CommandRefused ? ` ${REFUSALS[err.code] ?? ""}` : ""}` });
    } finally {
      setBusy(false);
    }
  }

  const reasons = blockers(provider);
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
          <p className={styles.muted}>برای این سرویس‌دهنده آداپتور پیامک عملیاتی وجود ندارد.</p>
        ) : (
          <>
            {reasons.length ? <ul className={styles.muted} aria-label={`دلایل خاموش بودن ارسال ${name}`}>{reasons.map((r) => <li key={r}>{r}</li>)}</ul> : null}
            <p className={styles.muted}>
              اعتبارنامه: <strong>{provider.credentialsDelivered ? "تنظیم شده" : "تنظیم نشده"}</strong>. مقدار آن نمایش داده نمی‌شود و ورود آن هنوز از این صفحه ممکن نیست.
            </p>
            <form className={styles.stack} noValidate onSubmit={(e) => void save(e)}>
              <TextInput label={`خط فرستندهٔ ${name}`} ltr inputMode="tel" value={sender} error={senderError}
                readOnly={!manage || busy} onChange={(e) => setSender(e.target.value)} />
              <label className={styles.check}>
                <input type="checkbox" checked={enabled} disabled={!manage || busy} onChange={(e) => setEnabled(e.target.checked)} />
                فعال در پنل
              </label>
              {outcome ? <StatusBanner tone={outcome.tone}>{outcome.text}</StatusBanner> : null}
              {manage ? (
                <div className={styles.row}>
                  <Button type="submit" disabled={busy}>ثبت تنظیمات</Button>
                  <Button type="button" variant="secondary" disabled={busy || !provider.credentialsDelivered} onClick={() => void ask()}>استعلام موجودی</Button>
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

export function SmsProviders({ can, providers, onSave, onBalance }: {
  can: Can; providers: SmsProvider[];
  onSave: (key: string, input: ProviderInput) => Promise<unknown>;
  onBalance: (key: string) => Promise<{ balance: string }>;
}) {
  return (
    <Gate allowed={can("communications:view")} permission="communications:view">
      <div className={styles.stack}>
        {providers.some((p) => p.available && !blockers(p).length) ? null : (
          <StatusBanner tone="warning">ارسال پیامک خاموش است. هیچ پیامکی فرستاده نمی‌شود و به سرویس‌دهندهٔ دیگری هم منتقل نمی‌شود.</StatusBanner>
        )}
        {providers.map((p) => (
          <Provider key={`${p.key}-${p.version}-${p.sender ?? ""}`} provider={p} manage={can("communications:channels_manage")} onSave={onSave} onBalance={onBalance} />
        ))}
      </div>
    </Gate>
  );
}
