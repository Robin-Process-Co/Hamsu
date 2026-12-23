import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import { useEffect, useState } from "react";
import { AdminShell } from "../../../../components/AdminShell";
import { Panel, panelStyles } from "../../../../components/ui/Panel";
import { StatusBanner } from "../../../../components/ui/StatusBanner";
import styles from "../../../../components/ui/Collection.module.css";
import { formatAdminDateTime } from "../../../../lib/admin-date";
import { ACCOUNT_CATEGORY_LABELS, ACCOUNT_STATUS_LABELS, AUTHORITY_STATUS_LABELS, CEO_LINK_STATUS_LABELS, KYC_ACTION_LABELS, KYC_CHECK_LABELS, KYC_KIND_LABELS, KYC_RESULT_LABELS, KYC_STATUS_LABELS, MEMBERSHIP_STATUS_LABELS, MOBILE_OWNERSHIP_LABELS, REGISTRATION_LIFECYCLE_LABELS, SIGNING_AUTHORITY_LABELS, adminLabel } from "../../../../lib/admin-labels";

function missing(value: unknown): string {
  if (value === null || value === undefined || value === "") return "ثبت نشده";
  if (typeof value === "boolean") return value ? "بله" : "خیر";
  return String(value);
}

export default function UserPartyDetailPage() {
  const router = useRouter();
  const userAccountId =
    typeof router.query.userAccountId === "string" ? router.query.userAccountId : "";
  const [detail, setDetail] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!userAccountId) return;
    void (async () => {
      setLoading(true);
      const res = await fetch(`/api/identity/parties/users/${userAccountId}`);
      const body = await res.json().catch(() => ({}));
      setLoading(false);
      if (res.status === 401) {
        void router.replace("/login");
        return;
      }
      if (res.status === 403) {
        setDenied(true);
        setError("مجوز identity:users:view برای این حساب موجود نیست.");
        return;
      }
      if (!res.ok) {
        setError(typeof body.message === "string" ? body.message : `بارگذاری ممکن نشد (${res.status})`);
        return;
      }
      setDetail(body as Record<string, unknown>);
    })();
  }, [router, userAccountId]);

  const cases = Array.isArray(detail?.verificationCases)
    ? (detail?.verificationCases as Array<Record<string, unknown>>)
    : [];
  const checks = Array.isArray(detail?.verificationChecks)
    ? (detail?.verificationChecks as Array<Record<string, unknown>>)
    : [];
  const memberships = Array.isArray(detail?.memberships)
    ? (detail?.memberships as Array<Record<string, unknown>>)
    : [];
  const ceo = Array.isArray(detail?.ceoRelationships)
    ? (detail?.ceoRelationships as Array<Record<string, unknown>>)
    : [];
  const authorities = Array.isArray(detail?.representativeAuthorities)
    ? (detail?.representativeAuthorities as Array<Record<string, unknown>>)
    : [];
  const audit = detail?.auditHistory as { available?: boolean; items?: Array<Record<string, unknown>>; reason?: string } | undefined;

  return (
    <>
      <Head>
        <title>جزئیات کاربر · همسو ادمین</title>
      </Head>
      <AdminShell
        title="جزئیات کاربر"
        support="فقط واقعیت‌های ذخیره‌شده نمایش داده می‌شود. تأیید ایمیل به‌معنای تأیید احراز هویت نیست."
      >
        <p>
          <Link href="/identity/parties">بازگشت به فهرست</Link>
        </p>
        {denied ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        {error && !denied ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        {loading ? <p>در حال بارگذاری…</p> : null}
        {detail ? (
          <>
            <Panel title="هویت پایه">
              <ul className={styles.sectionList}>
                <li>شناسه: <span className="ltr-isolate" dir="ltr">{missing(detail.userAccountId)}</span></li>
                <li>دسته حساب: {adminLabel(ACCOUNT_CATEGORY_LABELS, detail.accountCategory)}</li>
                <li>نام: {missing(detail.displayName)}</li>
                <li>ایمیل: <span className="ltr-isolate" dir="ltr">{missing(detail.email)}</span></li>
                <li>کد ملی پوشانده: <span className="ltr-isolate" dir="ltr">{missing(detail.nationalIdMasked)}</span></li>
                <li>
                  گذرنامه پوشانده:{" "}
                  <span className="ltr-isolate" dir="ltr">
                    {missing((detail.passport as { passportNumberMasked?: string } | null)?.passportNumberMasked)}
                  </span>
                </li>
              </ul>
            </Panel>
            <Panel title="پیشرفت ثبت‌نام و چرخه حساب">
              <ul className={styles.sectionList}>
                <li>چرخه ثبت‌نام: {adminLabel(REGISTRATION_LIFECYCLE_LABELS, detail.registrationLifecycle)}</li>
                <li>وضعیت حساب: {adminLabel(ACCOUNT_STATUS_LABELS, detail.status)}</li>
                <li>ایمیل تأیید شده: {missing(detail.emailVerified)}</li>
                <li>رمز تنظیم شده: {missing(detail.passwordConfigured)}</li>
                <li>
                  پذیرش شرایط:{" "}
                  {detail.termsAcceptance
                    ? `${missing((detail.termsAcceptance as { termsVersion?: string }).termsVersion)} / ${missing((detail.termsAcceptance as { privacyVersion?: string }).privacyVersion)}`
                    : "ثبت نشده"}
                </li>
              </ul>
            </Panel>
            <Panel title="موبایل">
              <ul className={styles.sectionList}>
                <li>شماره پوشانده: <span className="ltr-isolate" dir="ltr">{missing((detail.mobile as { e164Masked?: string } | undefined)?.e164Masked)}</span></li>
                <li>تطبیق مالکیت: {adminLabel(MOBILE_OWNERSHIP_LABELS, (detail.mobile as { ownershipMatchStatus?: string } | undefined)?.ownershipMatchStatus)}</li>
                <li>دسترسی تأیید شده: {missing((detail.mobile as { accessVerified?: boolean } | undefined)?.accessVerified)}</li>
              </ul>
            </Panel>
            <Panel title="پرونده‌ها و بررسی‌های احراز">
              {cases.length === 0 ? (
                <p className={styles.unavailable}>سابقه‌ای نیست.</p>
              ) : (
                <ul className={styles.sectionList}>
                  {cases.map((item) => (
                    <li key={String(item.verificationCaseId)}>
                      {adminLabel(KYC_KIND_LABELS, item.caseKind)} · {adminLabel(KYC_STATUS_LABELS, item.status)}
                    </li>
                  ))}
                </ul>
              )}
              {checks.length === 0 ? (
                <p className={styles.unavailable}>بررسی ثبت‌شده‌ای نیست.</p>
              ) : (
                <ul className={styles.sectionList}>
                  {checks.map((item, index) => (
                    <li key={`${item.verificationCaseId}-${index}`}>
                      {adminLabel(KYC_CHECK_LABELS, item.checkPurpose)} · {adminLabel(KYC_RESULT_LABELS, item.result)}
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel title="روابط سازمانی">
              <p>
                اپراتور سازمان:{" "}
                {(detail.organizationOperator as { recorded?: boolean; organizationId?: string } | undefined)?.recorded
                  ? String((detail.organizationOperator as { organizationId?: string }).organizationId)
                  : "ثبت نشده"}
              </p>
              {memberships.length === 0 ? (
                <p className={styles.unavailable}>عضویت ثبت نشده است.</p>
              ) : (
                <ul className={styles.sectionList}>
                  {memberships.map((item) => (
                    <li key={String(item.membershipId)}>
                      {missing(item.organizationId)} · {adminLabel(MEMBERSHIP_STATUS_LABELS, item.status)}
                    </li>
                  ))}
                </ul>
              )}
              {ceo.length === 0 ? (
                <p className={styles.unavailable}>پیوند مدیرعامل ثبت نشده است.</p>
              ) : (
                <ul className={styles.sectionList}>
                  {ceo.map((item) => (
                    <li key={String(item.organizationCeoLinkId)}>
                      {missing(item.organizationId)} · {adminLabel(CEO_LINK_STATUS_LABELS, item.relationshipStatus)}
                    </li>
                  ))}
                </ul>
              )}
              {authorities.length === 0 ? (
                <p className={styles.unavailable}>اختیار نمایندگی ثبت نشده است.</p>
              ) : (
                <ul className={styles.sectionList}>
                  {authorities.map((item) => (
                    <li key={String(item.representativeAuthorityId)}>
                      {missing(item.organizationId)} · {adminLabel(AUTHORITY_STATUS_LABELS, item.status)} · امضا: {adminLabel(SIGNING_AUTHORITY_LABELS, item.signingAuthorityStatus)}
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel title="محدودیت‌های ذخیره‌شده">
              <ul className={styles.sectionList}>
                <li>وضعیت: {adminLabel(ACCOUNT_STATUS_LABELS, detail.status)}</li>
                <li>زمان غیرفعال‌سازی: {detail.deactivatedAt ? formatAdminDateTime(String(detail.deactivatedAt)) : missing(detail.deactivatedAt)}</li>
                <li>دلیل: {missing(detail.deactivationReason)}</li>
              </ul>
            </Panel>
            <Panel title="صلاحیت مشارکت و سیاست دسترسی اصلی">
              <p className={styles.unavailable}>صلاحیت مشارکت در این سطح در دسترس نیست.</p>
              <p className={styles.unavailable}>مدیریت سیاست دسترسی برنامه اصلی فعال نشده است (D-138).</p>
            </Panel>
            <Panel title="تاریخچه ممیزی مجاز">
              {!audit?.available ? (
                <p className={panelStyles.muted}>{audit?.reason || "audit:view لازم است."}</p>
              ) : !audit.items || audit.items.length === 0 ? (
                <p className={styles.unavailable}>سابقه‌ای نیست.</p>
              ) : (
                <ul className={styles.sectionList}>
                  {audit.items.map((item, index) => (
                    <li key={index}>
                      {adminLabel(KYC_ACTION_LABELS, item.action)} · {adminLabel(KYC_STATUS_LABELS, item.status)}
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </>
        ) : null}
      </AdminShell>
    </>
  );
}
