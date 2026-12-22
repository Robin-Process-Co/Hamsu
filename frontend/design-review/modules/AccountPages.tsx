/**
 * SYNTHETIC M09 account pages for the design review (main-menu.md §3 M09). Not production code.
 *
 * Verification reuses the production `AccountReadiness` with the scenario's synthetic facts.
 * Organization fields follow the TASK 13C structured legal-entity direction (D-123 amendment);
 * every value is invented.
 */
import { useState, type ReactNode } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { AccountReadiness } from "@/components/dashboard/AccountReadiness";
import { StatusBadge } from "@/components/dashboard/StatusBadge";
import { buildJourney } from "@/components/verification/journeyModel";
import type { SessionMeResponse } from "@/lib/auth/api";
import type { DataState, Lang } from "../scenarios";
import { CollectionPage, L, PageHeader, ReviewForm, StateFrame, formatCell, formatDate, type CollectionSpec, type Fact, type FormSpec } from "./kit";
import styles from "./modules.module.css";

type PageProps = { lang: Lang; data: DataState; readOnly: boolean; onRetry: () => void; me: SessionMeResponse };

const NOW = Date.parse("2026-12-21T07:30:00.000Z");
const at = (hours: number) => new Date(NOW + hours * 3_600_000).toISOString();

function FactCard({ title, facts, lang, action }: { title: string; facts: Fact[]; lang: Lang; action?: ReactNode }) {
  return (
    <section className={styles.card} aria-label={title}>
      <div className={styles.header}>
        <h2 className={styles.sectionTitle}>{title}</h2>
        {action}
      </div>
      <dl className={styles.facts}>
        {facts.map((f, i) => (
          <div key={i}>
            <dt>{f.label[lang]}</dt>
            <dd>{formatCell(f.value, lang)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function VerificationPage({ lang, data, onRetry, me }: PageProps) {
  const journey = buildJourney(me);
  return (
    <div className={styles.page}>
      <PageHeader title={lang === "fa" ? "وضعیت احراز هویت" : "Verification status"} />
      <StateFrame lang={lang} data={data} readOnly={false} onRetry={onRetry}>
        <AccountReadiness journey={journey} />
      </StateFrame>
    </div>
  );
}

const CONTACT_FORM: FormSpec = {
  id: "contact",
  title: L("ویرایش اطلاعات تماس", "Edit contact details"),
  intro: L("تغییر شماره همراه نیاز به تأیید دوباره دارد.", "Changing the mobile number requires verifying it again."),
  fields: [
    { id: "phone", label: L("تلفن ثابت", "Landline"), kind: "text", ltr: true, pattern: /^0\d{10}$/, patternError: L("شماره ثابت ۱۱ رقمی با ۰ شروع می‌شود.", "A landline has 11 digits and starts with 0.") },
    { id: "postal", label: L("کد پستی", "Postal code"), kind: "text", ltr: true, required: true, pattern: /^\d{10}$/, patternError: L("کد پستی ۱۰ رقم است.", "The postal code has 10 digits.") },
    { id: "province", label: L("استان", "Province"), kind: "select", required: true, options: [L("تهران", "Tehran"), L("هرمزگان", "Hormozgan"), L("خوزستان", "Khuzestan"), L("اصفهان", "Isfahan")] },
    { id: "city", label: L("شهر", "City"), kind: "text", required: true },
    { id: "address", label: L("نشانی", "Address"), kind: "textarea", required: true },
  ],
  submit: L("ذخیره", "Save"),
  success: L("اطلاعات تماس نمونه ذخیره شد (فقط در بازبینی).", "Sample contact details saved (review only)."),
};

export function AccountDetailsPage({ lang, data, readOnly, onRetry, me }: PageProps) {
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  if (editing) {
    return (
      <div className={styles.page}>
        <ReviewForm spec={CONTACT_FORM} lang={lang} onCancel={() => setEditing(false)} onDone={() => { setSaved(CONTACT_FORM.success[lang]); setEditing(false); }} />
      </div>
    );
  }
  const corporate = me.accountCategory === "legal_entity_operator";
  return (
    <div className={styles.page}>
      <PageHeader title={lang === "fa" ? "اطلاعات حساب" : "Account details"} intro={lang === "fa" ? "نام نمایشی از ایمیل ساخته نمی‌شود." : "A display name is never built from the email."} />
      {saved ? <Alert tone="success"><p>{saved}</p></Alert> : null}
      <StateFrame lang={lang} data={data} readOnly={readOnly} onRetry={onRetry}>
        <FactCard
          lang={lang}
          title={lang === "fa" ? "حساب" : "Account"}
          facts={[
            { label: L("ایمیل", "Email"), value: { ltr: me.email } },
            { label: L("نوع حساب", "Account type"), value: corporate ? L("حساب شخص حقوقی", "Legal-entity account") : L("حساب شخص حقیقی ایرانی", "Iranian individual account") },
            { label: L("وضعیت ثبت‌نام", "Registration status"), value: me.registrationLifecycle === "active" ? L("فعال", "Active") : L("فعال، احراز هویت در جریان", "Active, verification pending") },
            { label: L("تاریخ ثبت‌نام", "Registered"), value: { date: at(-900) } },
          ]}
        />
        <FactCard
          lang={lang}
          title={lang === "fa" ? "اطلاعات تماس" : "Contact details"}
          action={!readOnly ? <Button type="button" variant="secondary" onClick={() => { setSaved(null); setEditing(true); }}>{lang === "fa" ? "ویرایش" : "Edit"}</Button> : null}
          facts={[
            { label: L("شماره همراه", "Mobile"), value: { ltr: me.mobile.e164Masked ?? "—" } },
            { label: L("تلفن ثابت", "Landline"), value: { ltr: "021-8800 0000" } },
            { label: L("کد پستی", "Postal code"), value: { ltr: "1234567890" } },
            { label: L("شهر", "City"), value: L("تهران", "Tehran") },
          ]}
        />
      </StateFrame>
    </div>
  );
}

const ORG_CHANGE_FORM: FormSpec = {
  id: "orgchange",
  title: L("درخواست اصلاح اطلاعات شرکت", "Request a company details change"),
  intro: L("اطلاعات ثبتی پس از تأیید قفل است؛ تغییر با بررسی کارشناس انجام می‌شود.", "Registered details are locked after approval; a change is reviewed by an officer."),
  fields: [
    { id: "field", label: L("مورد", "Item"), kind: "select", required: true, options: [L("نشانی ثبتی", "Registered address"), L("تلفن", "Telephone"), L("مدیرعامل", "CEO")] },
    { id: "value", label: L("مقدار جدید", "New value"), kind: "text", required: true, wide: true },
    { id: "evidence", label: L("مدرک پشتیبان", "Supporting document"), kind: "file", required: true, help: L("روزنامه رسمی یا آگهی تغییرات", "Official Gazette or change notice") },
    { id: "reason", label: L("توضیح", "Explanation"), kind: "textarea" },
  ],
  submit: L("ارسال درخواست", "Send request"),
  success: L("درخواست نمونه ثبت شد (فقط در بازبینی).", "Sample request recorded (review only)."),
};

export function OrganizationPage({ lang, data, readOnly, onRetry }: PageProps) {
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  if (editing) {
    return <div className={styles.page}><ReviewForm spec={ORG_CHANGE_FORM} lang={lang} onCancel={() => setEditing(false)} onDone={() => { setSaved(ORG_CHANGE_FORM.success[lang]); setEditing(false); }} /></div>;
  }
  return (
    <div className={styles.page}>
      <PageHeader
        title={lang === "fa" ? "اطلاعات شرکت" : "Company information"}
        intro={lang === "fa" ? "اطلاعات ساختاریافته شخص حقوقی، مطابق ثبت رسمی." : "Structured legal-entity details, as officially registered."}
        action={<StatusBadge tone="success" label={lang === "fa" ? "تأییدشده" : "Approved"} />}
      />
      {saved ? <Alert tone="success"><p>{saved}</p></Alert> : null}
      <StateFrame lang={lang} data={data} readOnly={readOnly} onRetry={onRetry}>
        <FactCard
          lang={lang}
          title={lang === "fa" ? "ثبت شرکت" : "Company registration"}
          action={!readOnly ? <Button type="button" variant="secondary" onClick={() => { setSaved(null); setEditing(true); }}>{lang === "fa" ? "درخواست اصلاح" : "Request a change"}</Button> : null}
          facts={[
            { label: L("نام ثبتی", "Registered legal name"), value: L("شرکت نمونه پالایش آرین (سهامی خاص)", "Sample Arian Refining Co. (private joint-stock)") },
            { label: L("کشور ثبت", "Country of registration"), value: L("ایران", "Iran") },
            { label: L("نوع شرکت", "Company type"), value: L("سهامی خاص", "Private joint-stock") },
            { label: L("شناسه ملی", "National identifier"), value: { ltr: "10100000000" } },
            { label: L("شماره ثبت", "Registration number"), value: { ltr: "000000" } },
            { label: L("تاریخ ثبت", "Registration date"), value: { date: "2015-05-10T08:00:00.000Z" } },
          ]}
        />
        <FactCard
          lang={lang}
          title={lang === "fa" ? "نشانی و تماس" : "Address and contact"}
          facts={[
            { label: L("تلفن", "Telephone"), value: { ltr: "021-0000 0000" } },
            { label: L("کد پستی", "Postal code"), value: { ltr: "0000000000" } },
            { label: L("استان", "Province"), value: L("تهران", "Tehran") },
            { label: L("شهر", "City"), value: L("تهران", "Tehran") },
            { label: L("نشانی ثبتی", "Registered address"), value: L("خیابان نمونه، پلاک ۰، طبقه ۰", "Sample Street, No. 0, Floor 0") },
          ]}
        />
        <FactCard
          lang={lang}
          title={lang === "fa" ? "مدیرعامل" : "Chief executive"}
          facts={[
            { label: L("نام", "First name"), value: L("نمونه", "Sample") },
            { label: L("نام خانوادگی", "Last name"), value: L("مدیرعامل", "Executive") },
            { label: L("ملیت", "Nationality"), value: L("ایرانی", "Iranian") },
            { label: L("کد ملی", "National code"), value: { ltr: "000•••••00" } },
            { label: L("تاریخ تولد", "Birth date"), value: { ltr: "13••/••/••" } },
            { label: L("شماره همراه", "Mobile"), value: { ltr: "+98912***0000" } },
          ]}
        />
      </StateFrame>
    </div>
  );
}

const REPRESENTATIVES: CollectionSpec = {
  id: "reps",
  title: L("نمایندگان و اختیارات", "Representatives and authority"),
  intro: L("افرادی که از طرف شرکت اقدام می‌کنند و مدرک اختیار هر یک.", "People who act for the company and each one's evidence of authority."),
  tabs: [{ id: "active", label: L("فعال", "Active") }, { id: "pending", label: L("در انتظار بررسی", "Awaiting review") }],
  search: L("جستجو در نمایندگان", "Search representatives"),
  columns: [
    { id: "name", label: L("نام", "Name") },
    { id: "position", label: L("سمت", "Position") },
    { id: "authority", label: L("رابطه اختیار", "Authority") },
    { id: "until", label: L("اعتبار تا", "Valid until"), numeric: true },
  ],
  rows: [
    {
      id: "R1", tab: "active", title: L("نماینده نمونه یک", "Sample representative one"),
      cells: { name: L("نماینده نمونه یک", "Sample representative one"), position: L("مدیر بازرگانی", "Commercial manager"), authority: L("وکالت‌نامه رسمی", "Formal power of attorney"), until: { date: at(4000) } },
      status: { tone: "success", label: L("تأییدشده", "Approved") },
      facts: [
        { label: L("سمت", "Position"), value: L("مدیر بازرگانی", "Commercial manager") },
        { label: L("رابطه اختیار", "Authority relationship"), value: L("وکالت‌نامه رسمی", "Formal power of attorney") },
        { label: L("کد ملی", "National code"), value: { ltr: "000•••••11" } },
        { label: L("اعتبار تا", "Valid until"), value: { date: at(4000) } },
      ],
      documents: [L("وکالت‌نامه رسمی (PDF)", "Power of attorney (PDF)")],
    },
    {
      id: "R2", tab: "pending", title: L("نماینده نمونه دو", "Sample representative two"),
      cells: { name: L("نماینده نمونه دو", "Sample representative two"), position: L("کارشناس فروش", "Sales officer"), authority: L("معرفی‌نامه", "Letter of introduction"), until: { date: at(2000) } },
      status: { tone: "info", label: L("در انتظار بررسی", "Awaiting review") },
      facts: [
        { label: L("سمت", "Position"), value: L("کارشناس فروش", "Sales officer") },
        { label: L("رابطه اختیار", "Authority relationship"), value: L("معرفی‌نامه", "Letter of introduction") },
      ],
      documents: [L("معرفی‌نامه (PDF)", "Letter of introduction (PDF)")],
    },
  ],
  emptyTitle: L("نماینده‌ای ثبت نشده", "No representatives recorded"),
  emptyBody: L("نمایندگان پس از ثبت و بررسی اینجا نمایش داده می‌شوند.", "Representatives appear here after they are recorded and reviewed."),
};

export function RepresentativesPage(props: PageProps) {
  return <CollectionPage spec={REPRESENTATIVES} lang={props.lang} data={props.data} readOnly={props.readOnly} onRetry={props.onRetry} />;
}

type ReviewSession = { handle: string; current: boolean; device: { fa: string; en: string }; created: string; last: string };

const SESSIONS: ReviewSession[] = [
  { handle: "s1", current: true, device: L("این دستگاه", "This device"), created: at(-3), last: at(0) },
  { handle: "s2", current: false, device: L("نشست دیگر", "Another session"), created: at(-30), last: at(-2) },
  { handle: "s3", current: false, device: L("نشست دیگر", "Another session"), created: at(-70), last: at(-20) },
];

/** Mirrors the TASK 13D session list: no device fingerprint is collected, so none is shown. */
export function SecurityPage({ lang, data, onRetry }: PageProps) {
  const [sessions, setSessions] = useState(SESSIONS);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const fa = lang === "fa";
  function end(handle: string | "others") {
    setSessions((list) => list.filter((s) => s.current || (handle !== "others" && s.handle !== handle)));
    setStatus(fa ? "نشست پایان یافت (فقط در بازبینی)." : "Session ended (review only).");
    setConfirm(null);
  }
  return (
    <div className={styles.page}>
      <PageHeader title={fa ? "امنیت و نشست‌ها" : "Security and sessions"} intro={fa ? "نشست‌های فعال حساب شما. نشست فعلی از اینجا پایان نمی‌یابد؛ برای آن از «خروج» استفاده کنید." : "Your account's active sessions. The current session is ended with Sign out, not here."} />
      {status ? <Alert tone="success"><p>{status}</p></Alert> : null}
      <StateFrame lang={lang} data={data} readOnly={false} onRetry={onRetry}>
        <section className={styles.card} aria-label={fa ? "نشست‌های فعال" : "Active sessions"}>
          <div className={styles.header}>
            <h2 className={styles.sectionTitle}>{fa ? "نشست‌های فعال" : "Active sessions"}</h2>
            {sessions.length > 1 ? (
              confirm === "others" ? (
                <div className={styles.actions}>
                  <Button type="button" onClick={() => end("others")}>{fa ? "تأیید پایان همه" : "Confirm ending all"}</Button>
                  <Button type="button" variant="tertiary" onClick={() => setConfirm(null)}>{fa ? "انصراف" : "Cancel"}</Button>
                </div>
              ) : (
                <Button type="button" variant="secondary" onClick={() => setConfirm("others")}>{fa ? "پایان همه نشست‌های دیگر" : "End all other sessions"}</Button>
              )
            ) : null}
          </div>
          <ul className={styles.cards} style={{ display: "grid" }}>
            {sessions.map((s) => (
              <li key={s.handle}>
                <div className={styles.cardHead}>
                  <p className={styles.cardTitle}>{s.device[lang]}</p>
                  {s.current ? <StatusBadge tone="success" label={fa ? "نشست فعلی" : "Current session"} /> : null}
                </div>
                <dl className={styles.cardFacts}>
                  <div><dt>{fa ? "شروع" : "Started"}</dt><dd>{formatDate(s.created, lang)}</dd></div>
                  <div><dt>{fa ? "آخرین فعالیت" : "Last activity"}</dt><dd>{formatDate(s.last, lang)}</dd></div>
                </dl>
                {!s.current ? (
                  confirm === s.handle ? (
                    <div className={styles.actions}>
                      <Button type="button" onClick={() => end(s.handle)}>{fa ? "تأیید پایان نشست" : "Confirm"}</Button>
                      <Button type="button" variant="tertiary" onClick={() => setConfirm(null)}>{fa ? "انصراف" : "Cancel"}</Button>
                    </div>
                  ) : (
                    <Button type="button" variant="tertiary" onClick={() => setConfirm(s.handle)}>{fa ? "پایان این نشست" : "End this session"}</Button>
                  )
                ) : null}
              </li>
            ))}
          </ul>
        </section>
        <section className={styles.card}>
          <h2 className={styles.sectionTitle}>{fa ? "ورود و رمز عبور" : "Sign-in and password"}</h2>
          <p className={styles.muted}>{fa ? "ورود با ایمیل، رمز عبور و کد یک‌بارمصرف انجام می‌شود. تغییر رمز از صفحه ورود و «فراموشی رمز» انجام می‌شود." : "Sign-in uses email, password and a one-time code. Change the password through sign-in and “Forgot password”."}</p>
        </section>
      </StateFrame>
    </div>
  );
}
