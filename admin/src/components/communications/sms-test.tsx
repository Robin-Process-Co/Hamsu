/**
 * Magfa credentials (write only) and the controlled test send. Data and commands arrive as
 * props. No credential value is ever read back, and a typed password leaves the form on submit.
 */
import { useEffect, useState, type FormEvent } from "react";
import { toLatinDigits } from "../../lib/support-policy-form";
import { formatAdminDateTime } from "../../lib/admin-date";
import { Button } from "../ui/Button";
import { SecretInput, TextInput } from "../ui/Field";
import { Panel } from "../ui/Panel";
import { StatusBanner } from "../ui/StatusBanner";
import { CommandRefused } from "./sms-providers";
import { Confirm } from "./kit";
import styles from "./comms.module.css";

export type MagfaCredentialsInput = { domain: string; username: string; password: string };
export type SmsTest = {
  testId: string; recipient: string; outcome: string; errorCode: string | null; delivery: string | null; createdAt: string;
};
type Outcome = { tone: "success" | "error"; text: string } | null;

const SAVE_REFUSALS: Record<string, string> = {
  VALIDATION_FAILED: "مقدارها نباید فاصله داشته باشند و حداکثر ۱۲۸ نویسه‌اند.",
  UNAUTHORIZED: "نشست شما تمام شده است؛ دوباره وارد شوید.",
  OPERATOR_TOKEN_INVALID: "نشست شما دیگر معتبر نیست؛ دوباره وارد شوید.",
  FORBIDDEN: "این کار فقط برای مدیر ارشد مجاز است.",
  SAVE_FAILED: "مخزن اعتبارنامه‌ها درخواست را نپذیرفت.",
  IDENTITY_UNAVAILABLE: "سامانهٔ هویت پاسخ نداد.",
};

export function MagfaCredentials({ onSave, onEdited }: {
  onSave: (input: MagfaCredentialsInput) => Promise<unknown>;
  /** Says only whether something typed was not sent yet. Must be stable between renders. */
  onEdited?: (edited: boolean) => void;
}) {
  const [domain, setDomain] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const edited = domain.trim() !== "" || username.trim() !== "" || password !== "";
  useEffect(() => onEdited?.(edited), [onEdited, edited]);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!domain.trim() || !username.trim() || !password) {
      setOutcome({ tone: "error", text: "هر سه مقدار لازم است." });
      return;
    }
    setBusy(true);
    setOutcome(null);
    try {
      await onSave({ domain: domain.trim(), username: username.trim(), password });
      setDomain("");
      setUsername("");
      setOutcome({ tone: "success", text: "ثبت شد. تا حدود یک دقیقهٔ دیگر به سرویس پیامک می‌رسد." });
    } catch (err) {
      setOutcome({
        tone: "error",
        text: err instanceof CommandRefused
          ? `ثبت نشد و اعتبارنامهٔ قبلی تغییر نکرد. ${SAVE_REFUSALS[err.code] ?? ""}`
          : "نتیجهٔ ثبت مشخص نیست. دوباره وارد و ثبت کنید.",
      });
    } finally {
      setPassword("");
      setBusy(false);
    }
  }

  return (
    <Panel title="اعتبارنامهٔ مگفا">
      <form className={styles.stack} noValidate autoComplete="off" onSubmit={(e) => void submit(e)}>
        <p className={styles.muted}>
          مقدارها فقط نوشته می‌شوند و دوباره نمایش داده نمی‌شوند. «رمز سرویس» رمزی است که در پنل مگفا برای وب‌سرویس ساخته می‌شود، نه رمز ورود به پنل.
        </p>
        <div className={styles.narrow}>
          <TextInput label="دامنه (domain)" ltr autoComplete="off" value={domain} readOnly={busy} onChange={(e) => setDomain(e.target.value)} />
          <TextInput label="نام کاربری" ltr autoComplete="off" value={username} readOnly={busy} onChange={(e) => setUsername(e.target.value)} />
          <SecretInput label="رمز سرویس" autoComplete="new-password" value={password} readOnly={busy} onChange={(e) => setPassword(e.target.value)} />
        </div>
        {outcome ? <StatusBanner tone={outcome.tone}>{outcome.text}</StatusBanner> : null}
        <div><Button type="submit" disabled={busy}>ثبت اعتبارنامه</Button></div>
      </form>
    </Panel>
  );
}

const RESULT: Record<string, string> = {
  sending: "نتیجه ثبت نشده", accepted: "پذیرفته‌شده", refused: "رد شده", unknown: "نامشخص", unavailable: "ارسال نشد",
};
const DELIVERY: Record<string, string> = { submitted: "در مسیر", delivered: "به گوشی رسید", failed: "به گوشی نرسید" };
const REFUSALS: Record<string, string> = {
  SMS_SENDING_DISABLED: "ارسال خاموش است؛ چیزی فرستاده نشد.",
  TEST_LIMIT_REACHED: "سقف سه پیامک آزمایشی در ساعت پر شده است.",
  VALIDATION_FAILED: "شمارهٔ موبایل پذیرفته نشد.",
  SMS_PROVIDER_NOT_CONFIGURED: "اعتبارنامه یا خط فرستنده ثبت نشده است؛ چیزی فرستاده نشد.",
};

export function SmsTestPanel({ ready, tests, onSend, onCheck, onEdited }: {
  ready: boolean; tests: SmsTest[];
  onSend: (recipient: string) => Promise<unknown>;
  onCheck: (testId: string) => Promise<{ answered: boolean }>;
  /** Says only whether a number was typed and not sent yet. Must be stable between renders. */
  onEdited?: (edited: boolean) => void;
}) {
  const [recipient, setRecipient] = useState("");
  const edited = recipient.trim() !== "";
  useEffect(() => onEdited?.(edited), [onEdited, edited]);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function submit(e: FormEvent) {
    e.preventDefault();
    const number = toLatinDigits(recipient).trim();
    const valid = /^(?:\+98|98|0)9\d{9}$/.test(number);
    setError(valid ? null : "شمارهٔ موبایل ایران را وارد کنید، مانند ۰۹۱۲۰۰۰۰۰۰۰.");
    setOutcome(null);
    if (valid) setConfirming(number);
  }

  async function run<T>(command: () => Promise<T>, done: (result: T) => string, after?: () => void) {
    if (busy) return;
    setBusy(true);
    setOutcome(null);
    try {
      const result = await command();
      after?.();
      setOutcome({ tone: "success", text: done(result) });
    } catch (err) {
      setOutcome({
        tone: "error",
        text: err instanceof CommandRefused
          ? REFUSALS[err.code] ?? "سرویس درخواست را نپذیرفت."
          : "نتیجه مشخص نیست و ممکن است پیامک رفته باشد. پیش از تکرار، گوشی و فهرست زیر را بررسی کنید.",
      });
    } finally {
      setBusy(false);
      setConfirming(null);
    }
  }

  return (
    <Panel title="پیامک آزمایشی">
      <div className={styles.stack}>
        <p className={styles.muted}>
          یک متن ثابت یک‌بار به شمارهٔ خودتان فرستاده می‌شود؛ هزینه دارد و تکرار خودکار ندارد. فعال‌بودن در پنل لازم نیست و پیامک‌های در صف آزاد نمی‌شوند. از شماره فقط چهار رقم آخر نگه داشته می‌شود.
        </p>
        {ready ? null : <StatusBanner tone="warning">پیامک آزمایشی کلید سرور، اعتبارنامه و خط فرستنده می‌خواهد.</StatusBanner>}
        <form className={styles.stack} noValidate onSubmit={submit}>
          <div className={styles.narrow}>
            <TextInput label="شمارهٔ موبایل شما" ltr inputMode="tel" autoComplete="off" value={recipient} error={error}
              disabled={!ready} readOnly={busy || confirming !== null} onChange={(e) => setRecipient(e.target.value)} />
          </div>
          {confirming ? (
            <Confirm text={<>پیامک واقعی به <bdi dir="ltr">{confirming}</bdi> فرستاده می‌شود.</>} action="ارسال پیامک" keep="انصراف" busy={busy}
              onConfirm={() => void run(() => onSend(confirming), () => "درخواست ثبت شد؛ نتیجه در فهرست زیر است.", () => setRecipient(""))}
              onCancel={() => setConfirming(null)} />
          ) : <div><Button type="submit" disabled={!ready || busy}>ارسال آزمایشی</Button></div>}
        </form>
        {outcome ? <StatusBanner tone={outcome.tone}>{outcome.text}</StatusBanner> : null}
        {tests.length ? (
          <ul className={styles.stack} aria-label="آخرین پیامک‌های آزمایشی">
            {tests.map((t) => (
              <li key={t.testId} className={styles.row}>
                <bdi dir="ltr">{t.recipient}</bdi>
                <span>{formatAdminDateTime(t.createdAt)}</span>
                <span>
                  {RESULT[t.outcome] ?? t.outcome}
                  {t.delivery ? `، ${DELIVERY[t.delivery] ?? t.delivery}` : ""}
                  {t.errorCode ? <> (<bdi dir="ltr">{t.errorCode}</bdi>)</> : null}
                </span>
                {["accepted", "unknown", "sending"].includes(t.outcome) && t.delivery !== "delivered" && t.delivery !== "failed" ? (
                  <Button type="button" variant="secondary" disabled={busy}
                    onClick={() => void run(() => onCheck(t.testId), (r) => (r.answered ? "وضعیت از سرویس‌دهنده خوانده شد." : "وضعیت تازه‌ای از سرویس‌دهنده دریافت نشد."))}>بررسی تحویل</Button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </Panel>
  );
}
