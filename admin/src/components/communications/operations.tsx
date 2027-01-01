/** Overview, incidents and delivery monitoring. */
import Link from "next/link";
import { useState } from "react";
import { Button } from "../ui/Button";
import { SelectInput } from "../ui/Field";
import { Panel } from "../ui/Panel";
import { Fact, Facts } from "../ui/Record";
import { StatusBanner } from "../ui/StatusBanner";
import { DataTable, Gate, Tag, num, when, type Can, type Tone } from "./kit";
import styles from "./comms.module.css";

export type Incident = { kind?: string; cause?: string | null; pendingFiles?: number | null; pendingFilesPartial?: boolean; incidentId: string; affectedService: string; startedAt: string; blockedAt: string | null; restricted: boolean | null; restrictedOperations: string[] | null; recoveredAt: string | null; reminderSentAt?: string | null; acknowledgedAt?: string | null; undelivered: number; pending: number };
export type Delivery = { notificationId: string; eventType: string; channel: "in_app" | "sms" | "email"; status: string; failureCode: string | null; attemptCount: number; createdAt: string; recipientLabel: string | null; recipient: string | null; cancelledAt?: string | null ; deliveryState?: "submitted" | "delivered" | "failed" | "unreported" | null };

const SERVICES: Record<string, string> = { "opportunity-service": "فرصت‌ها", "competition-service": "رقابت‌ها", "identity-service": "هویت" };
const SCAN_CAUSES: Record<string, string> = { unreachable: "اسکنر پاسخ نمی‌دهد", outdated: "بانک اطلاعاتی اسکنر قدیمی است" };
export const EVENTS: Record<string, string> = {
  "config.sync_stale": "تأخیر همگام‌سازی",
  "config.sync_blocked": "توقف عملیات به‌دلیل همگام‌سازی",
  "config.sync_recovered": "رفع مشکل همگام‌سازی",
  "config.sync_reminder": "یادآوری و ارجاع هشدار",
  "identity.malware_scan_disrupted": "اختلال اسکنر بدافزار",
  "identity.malware_scan_recovered": "رفع اختلال اسکنر بدافزار",
  "identity.malware_scan_reminder": "یادآوری اختلال اسکنر",
  "support.response_overdue": "گذشتن مهلت پاسخ پشتیبانی",
  "identity.malware_scan_disrupted.unreachable": "متن: اسکنر پاسخ نمی‌دهد",
  "identity.malware_scan_disrupted.outdated": "متن: بانک اطلاعاتی اسکنر قدیمی",
  "config.sync_blocked.unrestricted": "اختلال پایدار بدون محدودیت (رقابت‌ها)",
  "config.sync_blocked.publication": "توقف انتشار فرصت",
  "config.sync_blocked.activation": "توقف فعال‌سازی رقابت",
  "config.sync_blocked.unknown": "اختلال پایدار با وضعیت محدودیت نامشخص",
  "contact.verification": "کد تأیید تماس سازمانی",
  "registration.access_code": "کد تأیید شماره موبایل",
  "confirmation.code": "کد تأیید نتیجه",
  "identity.verification_under_review": "متن: مدارک در حال بررسی",
  "identity.verification_approved": "متن: تأیید احراز هویت",
  "identity.verification_correction": "متن: نیاز به اصلاح احراز هویت",
  "identity.verification_rejected": "متن: رد احراز هویت",
  "identity.representative_added": "متن: ثبت نمایندگی",
  "identity.representative_removed": "متن: پایان نمایندگی",
  "identity.passport_expiring": "متن: یادآوری اعتبار گذرنامه",
  "identity.passport_expired": "متن: پایان اعتبار گذرنامه",
  "identity.representative_change_received": "متن: دریافت درخواست تغییر نماینده",
  "identity.recheck_received": "متن: دریافت درخواست بررسی مجدد",
  "identity.service_disrupted": "متن: اختلال سرویس احراز هویت",
  "identity.verification_status_changed": "تغییر وضعیت احراز هویت",
  "identity.representative_replaced": "تغییر نماینده",
  "confirmation.result_organizer": "اعلام نتیجه به برگزارکننده",
  "confirmation.result_winner": "اعلام نتیجه به برنده",
  "confirmation.awaiting_you": "در انتظار تأیید طرف دیگر",
  "confirmation.established": "ثبت معامله",
  "confirmation.lapsed": "پایان مهلت تأیید",
  "confirmation.suspended": "ارجاع تأیید به مدیریت",
  "confirmation.deadline_extended": "تمدید مهلت تأیید",
  "market.allocation_selected": "متن: انتخاب مشروط",
  "market.reserve_invited": "متن: دعوت ذخیره",
  "market.allocation_confirmed": "متن: پذیرش برنده",
  "market.allocation_finalized": "متن: نهایی‌شدن تخصیص",
  "market.allocation_released": "متن: آزادشدن تخصیص",
  "market.autobid_stopped": "متن: توقف پیشنهاددهی خودکار",
  "market.autobid_suspended": "متن: توقف موقت پیشنهاددهی خودکار",
  "market.autobid_resumed": "متن: ازسرگیری پیشنهاددهی خودکار",
  "market.opportunity_approved": "متن: تأیید فرصت",
  "market.opportunity_rejected": "متن: رد فرصت",
  "market.opportunity_cancelled": "متن: لغو فرصت",
  "market.offer_invalidated": "متن: ابطال پیشنهاد",
  "market.competition_no_winner": "متن: رقابت بدون برنده",
  "market.remainder_not_published": "متن: منتشرنشدن باقی‌مانده",
  "invoice.issued": "متن: صدور صورتحساب",
  "fee.invoice_issued": "صدور صورتحساب",
  "payment.confirmed": "متن: تأیید پرداخت",
  "fee.reminder": "متن: یادآوری پرداخت کارمزد",
  "fee.overdue": "متن: سررسید گذشتهٔ کارمزد",
  "payment.withdrawn": "متن: لغو تأیید پرداخت",
  "fee.invoice_settlement_changed": "تغییر وضعیت پرداخت",
  "opportunity.approved": "تأیید فرصت",
  "opportunity.rejected": "رد فرصت",
  "competition.closed_no_winner": "بسته‌شدن بدون برنده",
  "competition.cancellation_recipients": "لغو رقابت (مشارکت‌کنندگان)",
  "offer.invalidated": "ابطال پیشنهاد",
  "offer.autobid_suspended": "توقف موقت پیشنهاددهی خودکار",
  "offer.autobid_resumed": "ازسرگیری پیشنهاددهی خودکار",
  "allocation.created": "انتخاب برای تخصیص",
  "reserve.invited": "دعوت فهرست ذخیره",
  "allocation.confirmed": "تأیید تخصیص",
  "allocation.finalized": "نهایی‌شدن تخصیص",
  "allocation.side_confirmed": "تأیید یک طرف",
  "allocation.established": "ثبت معامله",
  "allocation.confirmation_deadline_extended": "تغییر مهلت تأیید",
  "allocation.confirmation_suspended": "ارجاع تأیید به مدیریت",
  "allocation.released": "آزادشدن تخصیص",
  "offer.autobid_stopped": "توقف پیشنهاددهی خودکار",
  "opportunity.cancelled": "لغو فرصت",
  "opportunity.remainder_not_published": "منتشرنشدن باقی‌مانده",
};
export const CHANNELS = { in_app: "درون پنل", sms: "پیامک", email: "ایمیل" } as const;
const STATUS: Record<string, [string, Tone]> = {
  pending: ["در صف", "plain"], sending: ["در حال ارسال", "plain"], accepted: ["پذیرفته‌شده توسط سرویس‌دهنده", "warn"],
  delivered: ["تحویل‌شده", "good"], failed: ["ناموفق", "bad"], expired: ["منقضی", "bad"],
  unknown: ["نتیجه نامشخص", "unsure"], cancelled: ["لغوشده", "plain"],
  submitted: ["در انتظار گزارش تحویل", "warn"], undelivered: ["تحویل نشد", "bad"], unreported: ["بدون گزارش تحویل", "unsure"],
};
/** The state shown, filtered and counted: what the provider reported wins over its acceptance. */
const REPORTED = { submitted: "submitted", delivered: "delivered", failed: "undelivered", unreported: "unreported" } as const;
const shown = (d: Delivery): string => (d.status === "accepted" && d.deliveryState ? REPORTED[d.deliveryState] : d.status);

const FAILURES: Record<string, string> = {
  NO_RECIPIENT: "گیرنده‌ای تعریف نشده", CONTACT_UNVERIFIED: "گیرنده تأیید نشده", SMS_PROVIDER_NOT_CONFIGURED: "سرویس پیامک پیکربندی نشده",
  SUPERSEDED_BY_RECOVERY: "پس از رفع مشکل لغو شد", TEMPLATE_NOT_APPROVED: "متن تأیید نشده است",
  TEMPLATE_SUPERSEDED: "متن با نسخهٔ تازه جایگزین شده", NO_APPROVED_TEXT: "برای این وضعیت متن تأییدشده‌ای نیست",
  RESTORED: "پس از بازیابی پشتیبان ارسال نشد",
  RECIPIENT_NOT_ROUTED: "گیرنده دیگر در مسیر نیست", CONTACT_INACTIVE: "گیرنده غیرفعال است",
  SMS_SENDING_DISABLED: "ارسال پیامک خاموش است", TTL_EXPIRED: "مهلت ارسال گذشته است", INTERRUPTED: "ارسال نیمه‌کاره ماند",
  SMTP_NOT_CONFIGURED: "ایمیل پیکربندی نشده است",
  RECIPIENT_NOT_AUTHORIZED: "حساب دیگر اختیار این طرف را ندارد", RECIPIENT_LOOKUP_FAILED: "گیرنده خوانده نشد", SMS_NOT_ALLOWED_FOR_ACCOUNT: "ارسال پیامک به این حساب مجاز نیست",
  EMAIL_NOT_ALLOWED_FOR_ACCOUNT: "ارسال ایمیل به این حساب مجاز نیست", TEST_EMAIL_LIMIT: "سقف روزانهٔ ایمیل آزمایشی", CONFIRMATION_NO_LONGER_OPEN: "تأیید دیگر باز نیست",
};

const OPERATIONS: Record<string, string> = { "opportunity.publication": "انتشار فرصت", "competition.activation": "فعال‌سازی رقابت" };
const UNKNOWN_RESTRICTION = "وضعیت محدودیت عملیاتی نامشخص است";
const stopped = (i: Incident) =>
  i.kind === "malware_scan" ? `فایل در انتظار بررسی: ${i.pendingFilesPartial ? "حداقل " : ""}${num(i.pendingFiles ?? 0)}` : i.restricted === null ? UNKNOWN_RESTRICTION : !i.restricted ? "هیچ" : (i.restrictedOperations ?? []).map((o) => OPERATIONS[o] ?? o).join("، ");

const state = (i: Incident) =>
  i.recoveredAt ? <Tag tone="good">رفع شده</Tag> : i.kind === "malware_scan" ? <Tag tone="bad">{SCAN_CAUSES[i.cause ?? ""] ?? "اختلال اسکنر"}</Tag> : i.restricted === null ? <Tag tone="unsure">{UNKNOWN_RESTRICTION}</Tag> : i.restricted ? <Tag tone="bad">عملیات متوقف</Tag> : i.blockedAt ? <Tag tone="bad">اختلال پایدار، بدون محدودیت</Tag> : <Tag tone="warn">باز</Tag>;

export function Overview({ can, incidents, deliveries }: { can: Can; incidents: Incident[]; deliveries: Delivery[] }) {
  const open = incidents.filter((i) => !i.recoveredAt);
  const failed = deliveries.filter((d) => d.channel !== "in_app" && ["failed", "undelivered", "expired", "unknown"].includes(shown(d)));
  return (
    <Gate allowed={can("communications:view")} permission="communications:view">
      <div className={styles.stack}>
        <Facts summary>
          <Fact label="رخداد باز">{num(open.length)}</Fact>
          <Fact label="ارسال ناموفق یا نامشخص">{num(failed.length)}</Fact>
          <Fact label="در صف ارسال">{num(deliveries.filter((d) => d.status === "pending").length)}</Fact>
        </Facts>
        {failed.length ? (
          <StatusBanner tone="error">بعضی هشدارهای الزامی ارسال نشده‌اند. <Link href="/communications/delivery">مشاهده در پایش تحویل</Link></StatusBanner>
        ) : null}
        <Panel title="رخدادهای باز">
          <IncidentTable rows={open} />
        </Panel>
      </div>
    </Gate>
  );
}

type Acknowledge = (incidentId: string) => void;

function IncidentTable({ rows, onAcknowledge }: { rows: Incident[]; onAcknowledge?: Acknowledge }) {
  return (
    <DataTable
      label="رخدادهای عملیاتی" rows={rows} rowKey={(i) => i.incidentId} empty="رخدادی ثبت نشده است."
      columns={[
        { label: "سرویس", cell: (i) => SERVICES[i.affectedService] ?? i.affectedService },
        { label: "وضعیت", cell: state },
        { label: "عملیات متوقف‌شده", cell: stopped },
        { label: "شروع", cell: (i) => <>{when(i.startedAt)}<span className={styles.sub}>رفع: {when(i.recoveredAt)}</span></> },
        { label: "آستانهٔ بحرانی", cell: (i) => <>{when(i.blockedAt)}<span className={styles.sub}>یادآوری: {when(i.reminderSentAt ?? null)}</span></> },
        { label: "ارسال‌نشده", cell: (i) => (i.undelivered ? <Tag tone="bad">{num(i.undelivered)}</Tag> : num(0)) },
        { label: "در صف", cell: (i) => num(i.pending) },
        {
          label: "رسیدگی",
          cell: (i) => (i.acknowledgedAt ? <>دیده شد<span className={styles.sub}>{when(i.acknowledgedAt)}</span></>
            : onAcknowledge && !i.recoveredAt ? <Button variant="secondary" onClick={() => onAcknowledge(i.incidentId)}>دیدم</Button> : "—"),
        },
      ]}
    />
  );
}

export function Incidents({ can, incidents, onAcknowledge }: { can: Can; incidents: Incident[]; onAcknowledge?: Acknowledge }) {
  return (
    <Gate allowed={can("communications:view")} permission="communications:view">
      <Panel title="رخدادهای ثبت‌شده">
        <IncidentTable rows={incidents} onAcknowledge={can("communications:delivery_retry") ? onAcknowledge : undefined} />
      </Panel>
    </Gate>
  );
}

export function DeliveryMonitor({ can, deliveries }: { can: Can; deliveries: Delivery[] }) {
  const [status, setStatus] = useState("");
  const rows = deliveries.filter((d) => !status || shown(d) === status);
  return (
    <Gate allowed={can("communications:delivery_view")} permission="communications:delivery_view">
      <Panel title="پایش تحویل">
        <div className={styles.stack}>
          <p className={styles.muted}>پذیرش توسط سرویس‌دهنده به معنای تحویل نیست. ارسالی که نتیجه‌اش نامشخص است دوباره فرستاده نمی‌شود.</p>
          <div className={styles.row}>
            <SelectInput label="وضعیت" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">همه</option>
              {Object.entries(STATUS).map(([k, [label]]) => <option key={k} value={k}>{label}</option>)}
            </SelectInput>
          </div>
          <DataTable
            label="ارسال‌ها" rows={rows} rowKey={(d) => d.notificationId} empty="ارسالی با این وضعیت نیست."
            columns={[
              { label: "رخداد", cell: (d) => EVENTS[d.eventType] ?? d.eventType },
              { label: "کانال", cell: (d) => CHANNELS[d.channel] },
              { label: "گیرنده", cell: (d) => d.recipientLabel ? <>{d.recipientLabel} <bdi dir="ltr">{d.recipient}</bdi></> : "—" },
              { label: "وضعیت", cell: (d) => <><Tag tone={STATUS[shown(d)]?.[1]}>{STATUS[shown(d)]?.[0] ?? d.status}</Tag>{d.cancelledAt ? <> {when(d.cancelledAt)}</> : null}</> },
              { label: "علت", cell: (d) => (d.failureCode ? FAILURES[d.failureCode] ?? <>{d.failureCode.startsWith("MAGFA_") ? "خطای مگفا " : ""}<bdi dir="ltr">{d.failureCode}</bdi></> : "—") },
              { label: "تلاش", cell: (d) => num(d.attemptCount) },
              { label: "زمان", cell: (d) => when(d.createdAt) },
            ]}
          />
          {can("communications:delivery_retry") ? (
            <div className={styles.row}>
              <Button variant="secondary" disabled aria-describedby="retry-note">ارسال دوباره</Button>
              <p id="retry-note" className={styles.muted}>تا تصویب سیاست ارسال دوباره غیرفعال است.</p>
            </div>
          ) : null}
        </div>
      </Panel>
    </Gate>
  );
}
