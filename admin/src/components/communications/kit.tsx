/**
 * Presentation pieces of the Admin communication pages (TASK 15). Data and commands arrive as
 * props; nothing here calls an API. A hidden control is never the authorization: the service
 * checks the key of every operation again.
 */
import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "../ui/Button";
import { Status } from "../ui/Status";
import { StatusBanner } from "../ui/StatusBanner";
import { formatAdminDateTime } from "../../lib/admin-date";
import styles from "./comms.module.css";

export type Can = (key: string) => boolean;

export const SECTIONS = [
  { id: "overview", note: "رخدادهای باز و ارسال‌های ناموفق", label: "نمای کلی ارتباطات" },
  { id: "incidents", note: "تاریخچهٔ اختلال همگام‌سازی و یادآوری", label: "رخدادها" },
  { id: "contacts", note: "گیرندگان هشدار، گروه‌ها و تأیید نشانی", label: "گیرندگان" },
  { id: "templates", note: "متن پیام‌ها و انتشار دونفره", label: "قالب‌ها" },
  { id: "routing", note: "تعیین گروه گیرنده برای هر رخداد و کانال", label: "مسیر کانال‌ها" },
  { id: "sms-providers", note: "خط فرستنده، فعال‌سازی و موجودی", label: "سرویس‌دهندهٔ پیامک" },
  { id: "delivery", note: "وضعیت هر ارسال و علت آن", label: "پایش تحویل" },
  { id: "support", note: "تیکت‌های ارجاع‌شده و بدون مسئول", label: "صندوق پشتیبانی" },
  { id: "service-levels", note: "تقویم کاری، زمان پاسخ، دسته‌ها و تشدید", label: "تقویم و زمان پاسخ" },
  { id: "reports", note: "شمار تیکت‌ها بر پایهٔ وضعیت", label: "گزارش پشتیبانی" },
] as const;
export type SectionId = (typeof SECTIONS)[number]["id"];

export function SectionLinks({ current }: { current: SectionId }) {
  return (
    <nav className={styles.links} aria-label="بخش‌های ارتباطات">
      {SECTIONS.map((s) => (
        <Link key={s.id} href={`/communications/${s.id}`} aria-current={s.id === current ? "page" : undefined}>{s.label}</Link>
      ))}
    </nav>
  );
}

const CAPABILITY: Record<string, string> = {
  "communications:view": "دیدن ارتباطات", "communications:recipients_manage": "مدیریت گیرندگان",
  "communications:templates_manage": "نگارش قالب‌ها", "communications:templates_publish": "انتشار قالب‌ها",
  "communications:channels_manage": "مدیریت مسیر کانال‌ها", "communications:delivery_view": "دیدن پایش تحویل",
  "communications:delivery_retry": "ارسال دوباره", "support:view": "دیدن تیکت‌ها", "support:handle": "رسیدگی به تیکت‌ها",
  "support:assign": "ارجاع تیکت‌ها", "support:manage": "مدیریت پشتیبانی", "support:reports_view": "دیدن گزارش پشتیبانی",
};

/** One command at a time; a command that is not confirmed is never reported as not executed. */
export function useCommand() {
  const [busy, setBusy] = useState(false);
  const [unknown, setUnknown] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  async function run(command: () => Promise<unknown>, done?: () => void) {
    if (busy) return;
    setBusy(true);
    setRefused(null);
    setUnknown(false);
    try {
      await command();
      done?.();
    } catch (error) {
      // A refusal carries the service's code and proves that nothing changed.
      const code = (error as { code?: unknown }).code;
      if (typeof code === "string") setRefused(code);
      else setUnknown(true);
    } finally {
      setBusy(false);
    }
  }
  return { busy, unknown, refused, run, reset: () => { setUnknown(false); setRefused(null); } };
}

const REFUSED: Record<string, string> = {
  VERSION_CONFLICT: "اطلاعات در این فاصله تغییر کرده است. مقدارهای فعلی را بررسی کنید و دوباره تلاش کنید.",
  VALIDATION_FAILED: "اطلاعات واردشده پذیرفته نشد. قالب شماره و ایمیل را بررسی کنید.",
  DUPLICATE: "این مورد قبلاً ثبت شده است.",
  CHANNEL_DISABLED: "این کانال هنوز فعال نشده است.",
  INTERNATIONAL_SMS_DISABLED: "پیامک به شمارهٔ بین‌المللی فعال نیست.",
  CONTACT_KEYS_UNAVAILABLE: "کلید رمزنگاری تماس‌ها در دسترس نیست. چیزی ثبت نشد.",
  VERIFICATION_DISABLED: "ارسال کد تأیید هنوز فعال نشده است.",
  VERIFICATION_TEXT_NOT_APPROVED: "متن کد تأیید هنوز منتشر نشده است.",
  VERIFICATION_RATE_LIMITED: "تعداد درخواست کد بیش از حد مجاز است. بعداً دوباره تلاش کنید.",
  VERIFICATION_NOT_SENT: "کد فرستاده نشد.",
  VERIFICATION_EXPIRED: "کد منقضی شده است. کد تازه بفرستید.",
  VERIFICATION_UNUSABLE: "این کد دیگر قابل استفاده نیست. کد تازه بفرستید.",
};

export function CommandState({ busy, unknown, refused, hasText = false }: { busy: boolean; unknown: boolean; refused: string | null; hasText?: boolean }) {
  // The result may be far from the button that was pressed, above all on a phone.
  const banner = useRef<HTMLDivElement>(null);
  useEffect(() => { banner.current?.scrollIntoView({ block: "nearest" }); }, [refused, unknown]);
  if (busy) return <p className={styles.muted} role="status">در حال ثبت…</p>;
  if (refused) return <div ref={banner}><StatusBanner tone="error">{REFUSED[refused] ?? <>درخواست پذیرفته نشد و چیزی تغییر نکرد: <bdi dir="ltr">{refused}</bdi></>}</StatusBanner></div>;
  return unknown ? <div ref={banner}><StatusBanner tone="error">نتیجهٔ ثبت مشخص نیست. پیش از تلاش دوباره، وضعیت فعلی را بررسی کنید.{hasText ? " متن شما پاک نشده است." : ""}</StatusBanner></div> : null;
}

/** Says what an action does before it is done. */
export function Confirm({ text, action, keep, busy, onConfirm, onCancel }: { text: ReactNode; action: string; keep: string; busy?: boolean; onConfirm: () => void; onCancel: () => void }) {
  // Read while rendering: the cancel button takes focus before any effect runs.
  const [opener] = useState(() => (typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null)));
  useEffect(() => () => { if (opener?.isConnected) opener.focus(); }, [opener]);
  const textId = useId();
  return (
    <div className={styles.stack} role="alertdialog" aria-label={action} aria-describedby={textId}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onCancel(); } }}>
      <StatusBanner tone="warning"><span id={textId}>{text}</span></StatusBanner>
      <div className={styles.row}>
        <Button disabled={busy} onClick={onConfirm}>{action}</Button>
        <Button variant="ghost" autoFocus onClick={onCancel}>{keep}</Button>
      </div>
    </div>
  );
}

export function Gate({ allowed, permission, children }: { allowed: boolean; permission: string; children: ReactNode }) {
  if (allowed) return <>{children}</>;
  return (
    <StatusBanner tone="warning">
      برای دیدن این بخش مجوز صریح «{CAPABILITY[permission] ?? permission}» لازم است.
    </StatusBanner>
  );
}

/** "warn" waits for a next step; "unsure" is a result nobody knows yet. */
export type Tone = "good" | "warn" | "bad" | "unsure" | "plain";
export const Tag = ({ tone = "plain", children }: { tone?: Tone; children: ReactNode }) =>
  tone === "plain" ? <span className={styles.tag}>{children}</span> : <Status tone={tone === "warn" ? "wait" : tone}>{children}</Status>;

export type Column<T> = { label: string; cell: (row: T) => ReactNode };

/** A table whose rows become labelled blocks on a narrow screen. */
export function DataTable<T>({ label, rows, columns, rowKey, empty }: {
  label: string; rows: T[]; columns: Column<T>[]; rowKey: (row: T) => string; empty: string;
}) {
  if (!rows.length) return <p className={styles.muted}>{empty}</p>;
  return (
    <div className={styles.wrapTable} role="region" aria-label={label} tabIndex={0}>
      <table className={styles.table} role="table">
        <thead role="rowgroup"><tr role="row">{columns.map((c) => <th key={c.label} role="columnheader" scope="col">{c.label}</th>)}</tr></thead>
        <tbody role="rowgroup">
          {rows.map((row) => (
            <tr key={rowKey(row)} role="row">{columns.map((c) => <td key={c.label} role="cell" data-label={c.label}><span>{c.cell(row)}</span></td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const number = new Intl.NumberFormat("fa-IR");
export const num = (value: number) => number.format(value);
export const when = (iso: string | null) => formatAdminDateTime(iso);
