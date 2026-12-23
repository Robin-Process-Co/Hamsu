import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import { useEffect, useState } from "react";
import { AdminShell } from "../../../../components/AdminShell";
import { Panel, panelStyles } from "../../../../components/ui/Panel";
import { StatusBanner } from "../../../../components/ui/StatusBanner";
import styles from "../../../../components/ui/Collection.module.css";
import { formatAdminDate } from "../../../../lib/admin-date";
import { ACCOUNT_CATEGORY_LABELS, AUTHORITY_STATUS_LABELS, CEO_LINK_STATUS_LABELS, KYC_ACTION_LABELS, KYC_CHECK_LABELS, KYC_KIND_LABELS, KYC_RESULT_LABELS, KYC_STATUS_LABELS, MEMBERSHIP_STATUS_LABELS, ORGANIZATION_STATUS_LABELS, SIGNING_AUTHORITY_LABELS, adminLabel } from "../../../../lib/admin-labels";

/** Iranian Commercial Code legal forms (identity-service `COMPANY_TYPES`, TASK 13C). */
const COMPANY_TYPE_LABELS: Record<string, string> = {
  private_joint_stock: "سهامی خاص",
  public_joint_stock: "سهامی عام",
  limited_liability: "با مسئولیت محدود",
  general_partnership: "تضامنی",
  mixed_non_joint_stock: "مختلط غیرسهامی",
  mixed_joint_stock: "مختلط سهامی",
  proportional_liability: "نسبی",
  cooperative: "تعاونی",
};

function missing(value: unknown): string {
  if (value === null || value === undefined || value === "") return "ثبت نشده";
  if (typeof value === "boolean") return value ? "بله" : "خیر";
  return String(value);
}

export default function OrganizationPartyDetailPage() {
  const router = useRouter();
  const organizationId =
    typeof router.query.organizationId === "string" ? router.query.organizationId : "";
  const [detail, setDetail] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!organizationId) return;
    void (async () => {
      setLoading(true);
      const res = await fetch(`/api/identity/parties/organizations/${organizationId}`);
      const body = await res.json().catch(() => ({}));
      setLoading(false);
      if (res.status === 401) {
        void router.replace("/login");
        return;
      }
      if (res.status === 403) {
        setDenied(true);
        setError("مجوز identity:organizations:view برای این حساب موجود نیست.");
        return;
      }
      if (!res.ok) {
        setError(typeof body.message === "string" ? body.message : `بارگذاری ممکن نشد (${res.status})`);
        return;
      }
      setDetail(body as Record<string, unknown>);
    })();
  }, [router, organizationId]);

  const operator = detail?.registeringOperator as Record<string, unknown> | undefined;
  const memberships = Array.isArray(detail?.memberships)
    ? (detail?.memberships as Array<Record<string, unknown>>)
    : [];
  const ceo = Array.isArray(detail?.ceoRelationships)
    ? (detail?.ceoRelationships as Array<Record<string, unknown>>)
    : [];
  const authorities = Array.isArray(detail?.representativeAuthorities)
    ? (detail?.representativeAuthorities as Array<Record<string, unknown>>)
    : [];
  const cases = Array.isArray(detail?.verificationCases)
    ? (detail?.verificationCases as Array<Record<string, unknown>>)
    : [];
  const checks = Array.isArray(detail?.verificationChecks)
    ? (detail?.verificationChecks as Array<Record<string, unknown>>)
    : [];
  const audit = detail?.auditHistory as { available?: boolean; items?: Array<Record<string, unknown>>; reason?: string } | undefined;

  return (
    <>
      <Head>
        <title>جزئیات شرکت · همسو ادمین</title>
      </Head>
      <AdminShell
        title="جزئیات شرکت"
        support="ثبت شرکت به‌معنای تأیید احراز شرکت نیست. اطلاعات شرکت به‌معنای اختیار امضا نیست."
      >
        <p>
          <Link href="/identity/parties">بازگشت به فهرست</Link>
        </p>
        {denied ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        {error && !denied ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        {loading ? <p>در حال بارگذاری…</p> : null}
        {detail ? (
          <>
            <Panel title="واقعیت‌های ثبت شرکت">
              <ul className={styles.sectionList}>
                <li>شناسه: <span className="ltr-isolate" dir="ltr">{missing(detail.organizationId)}</span></li>
                <li>نام حقوقی: {missing(detail.legalName)}</li>
                <li>کشور محل ثبت: {missing(detail.countryOfIncorporation)}</li>
                <li>شماره ثبت: <span className="ltr-isolate" dir="ltr">{missing(detail.registrationNumber)}</span></li>
                <li>
                  نوع شرکت:{" "}
                  {detail.companyType === "other"
                    ? `سایر — ${missing(detail.companyTypeOther)}`
                    : COMPANY_TYPE_LABELS[String(detail.companyType)] ?? missing(detail.companyType)}
                </li>
                <li>تاریخ ثبت: {detail.registrationDate ? formatAdminDate(String(detail.registrationDate)) : missing(detail.registrationDate)}</li>
                <li>
                  قالب اطلاعات ثبت:{" "}
                  {detail.registrationDataFormat === "structured"
                    ? "ساخت‌یافته"
                    : "متن آزاد پیش از ثبت‌نام ساخت‌یافته (نمایش داده نمی‌شود)"}
                </li>
                <li>وضعیت شرکت: {adminLabel(ORGANIZATION_STATUS_LABELS, detail.status)}</li>
                <li>خارجی: {missing(detail.isForeign)}</li>
                <li>وضعیت ذخیره‌شده KYB: {adminLabel(ORGANIZATION_STATUS_LABELS, detail.kybStatus)}</li>
              </ul>
            </Panel>
            <Panel title="اپراتور ثبت‌کننده">
              {operator?.recorded ? (
                <ul className={styles.sectionList}>
                  <li>شناسه اپراتور: <span className="ltr-isolate" dir="ltr">{missing(operator.userAccountId)}</span></li>
                  <li>ایمیل پوشانده: <span className="ltr-isolate" dir="ltr">{missing(operator.emailMasked)}</span></li>
                  {operator.accountCategory ? <li>دسته حساب اپراتور: {adminLabel(ACCOUNT_CATEGORY_LABELS, operator.accountCategory)}</li> : null}
                </ul>
              ) : (
                <p className={styles.unavailable}>سابقه‌ای نیست.</p>
              )}
            </Panel>
            <Panel title="عضویت‌ها، مدیرعامل و نمایندگی">
              {memberships.length === 0 ? (
                <p className={styles.unavailable}>عضویت ثبت نشده است.</p>
              ) : (
                <ul className={styles.sectionList}>
                  {memberships.map((item) => (
                    <li key={String(item.membershipId)}>
                      {missing(item.userAccountId)} · {adminLabel(MEMBERSHIP_STATUS_LABELS, item.status)}
                    </li>
                  ))}
                </ul>
              )}
              {ceo.length === 0 ? (
                <p className={styles.unavailable}>پیوند مدیرعامل ثبت نشده است.</p>
              ) : (
                <ul className={styles.sectionList}>
                  {ceo.map((item) => (
                    <li key={String(item.organizationCeoLinkId)}>{adminLabel(CEO_LINK_STATUS_LABELS, item.relationshipStatus)}</li>
                  ))}
                </ul>
              )}
              {authorities.length === 0 ? (
                <p className={styles.unavailable}>اختیار نمایندگی ثبت نشده است.</p>
              ) : (
                <ul className={styles.sectionList}>
                  {authorities.map((item) => (
                    <li key={String(item.representativeAuthorityId)}>
                      {adminLabel(AUTHORITY_STATUS_LABELS, item.status)} · امضا: {adminLabel(SIGNING_AUTHORITY_LABELS, item.signingAuthorityStatus)}
                    </li>
                  ))}
                </ul>
              )}
              <p className={styles.unavailable}>اعضای هیئت‌مدیره: در دسترس نیست.</p>
              <p className={styles.unavailable}>امضاداران مجاز: در دسترس نیست.</p>
            </Panel>
            <Panel title="پرونده‌ها و بررسی‌های احراز شرکت">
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
