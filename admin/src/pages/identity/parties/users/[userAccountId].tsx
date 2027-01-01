import Head from "next/head";
import Router, { useRouter } from "next/router";
import { useEffect, useState } from "react";
import { AdminShell } from "../../../../components/AdminShell";
import { Entries, Fact, Facts, Record as RecordView, RecordSection, TabbedRecord } from "../../../../components/ui/Record";
import { StatusBanner } from "../../../../components/ui/StatusBanner";
import { TabPanel, Tabs } from "../../../../components/ui/Tabs";
import { formatAdminDateTime } from "../../../../lib/admin-date";
import { ACCOUNT_CATEGORY_LABELS, ACCOUNT_STATUS_LABELS, AUTHORITY_STATUS_LABELS, CEO_LINK_STATUS_LABELS, KYC_CHECK_LABELS, KYC_KIND_LABELS, KYC_RESULT_LABELS, KYC_STATUS_LABELS, MEMBERSHIP_STATUS_LABELS, MOBILE_OWNERSHIP_LABELS, REGISTRATION_LIFECYCLE_LABELS, SIGNING_AUTHORITY_LABELS, adminLabel, auditHistoryNotice, type AuditHistorySection } from "../../../../lib/admin-labels";
import { usePageTab } from "../../../../lib/use-page-tab";

const TAB_IDS = ["registration", "verification", "companies"] as const;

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
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = usePageTab(TAB_IDS, "registration");

  useEffect(() => {
    if (!userAccountId) return;
    void (async () => {
      setLoading(true);
      const res = await fetch(`/api/identity/parties/users/${userAccountId}`);
      const body = await res.json().catch(() => ({}));
      setLoading(false);
      if (res.status === 401) {
        void Router.replace("/login");
        return;
      }
      if (res.status === 403) {
        setError("حساب شما مجوز «مشاهدهٔ کاربران» را ندارد.");
        return;
      }
      if (!res.ok) {
        setError(typeof body.message === "string" ? body.message : `بارگذاری ممکن نشد (${res.status})`);
        return;
      }
      setDetail(body as Record<string, unknown>);
    })();
    // Not `router`: it changes with every tab, and the record would be read and audited again.
  }, [userAccountId]);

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
  const audit = detail?.auditHistory as AuditHistorySection;

  const mobile = detail?.mobile as { e164Masked?: string; ownershipMatchStatus?: string; accessVerified?: boolean } | undefined;
  const passport = (detail?.passport as { passportNumberMasked?: string } | null)?.passportNumberMasked;
  const terms = detail?.termsAcceptance as { termsVersion?: string; privacyVersion?: string } | null | undefined;
  const operatorOf = detail?.organizationOperator as { recorded?: boolean; organizationId?: string } | undefined;
  const deactivated = Boolean(detail && (detail.status === "disabled" || detail.deactivatedAt || detail.deactivationReason));
  const relations = [
    ...(operatorOf?.recorded ? [{ key: "operator", name: <>اپراتور شرکت <bdi dir="ltr">{missing(operatorOf.organizationId)}</bdi></>, state: "ثبت شده" }] : []),
    ...memberships.map((item) => ({ key: String(item.membershipId), name: <>عضویت در شرکت <bdi dir="ltr">{missing(item.organizationId)}</bdi></>, state: adminLabel(MEMBERSHIP_STATUS_LABELS, item.status) })),
    ...ceo.map((item) => ({ key: String(item.organizationCeoLinkId), name: <>مدیرعامل شرکت <bdi dir="ltr">{missing(item.organizationId)}</bdi></>, state: adminLabel(CEO_LINK_STATUS_LABELS, item.relationshipStatus) })),
    ...authorities.map((item) => ({ key: String(item.representativeAuthorityId), name: <>نمایندگی شرکت <bdi dir="ltr">{missing(item.organizationId)}</bdi></>, state: `${adminLabel(AUTHORITY_STATUS_LABELS, item.status)}؛ اختیار امضا: ${adminLabel(SIGNING_AUTHORITY_LABELS, item.signingAuthorityStatus)}` })),
  ];

  return (
    <>
      <Head>
        <title>جزئیات کاربر · همسو ادمین</title>
      </Head>
      <AdminShell title={detail ? (detail.displayName ? String(detail.displayName) : "کاربر بدون نام ثبت‌شده") : "جزئیات کاربر"}>
        {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        {loading ? <p role="status">در حال بارگذاری…</p> : null}
        {detail ? (
          <TabbedRecord>
            <RecordView>
              <Facts summary>
                <Fact label="وضعیت حساب">{adminLabel(ACCOUNT_STATUS_LABELS, detail.status)}</Fact>
                <Fact label="نوع حساب">{adminLabel(ACCOUNT_CATEGORY_LABELS, detail.accountCategory)}</Fact>
                <Fact label="ایمیل" code="short">{missing(detail.email)}</Fact>
                <Fact label="شناسهٔ حساب" code="long">{missing(detail.userAccountId)}</Fact>
                {deactivated ? (
                  <>
                    <Fact label="زمان غیرفعال‌سازی">{detail.deactivatedAt ? formatAdminDateTime(String(detail.deactivatedAt)) : "ثبت نشده"}</Fact>
                    <Fact label="دلیل غیرفعال‌سازی">{missing(detail.deactivationReason)}</Fact>
                  </>
                ) : null}
              </Facts>
            </RecordView>
            <Tabs
              items={[
                { id: "registration", label: "ثبت‌نام و هویت" },
                { id: "verification", label: "احراز هویت", count: cases.length },
                { id: "companies", label: "شرکت‌ها", count: relations.length },
              ]}
              value={tab}
              onChange={setTab}
              label="بخش‌های پرونده"
              idBase="user"
            />
            <TabPanel idBase="user" id="registration" active={tab === "registration"}>
              <RecordView>
                <RecordSection title="ثبت‌نام" note="تأیید ایمیل به‌معنای تأیید احراز هویت نیست.">
                  <Facts>
                    <Fact label="زمان ثبت">{detail.createdAt ? formatAdminDateTime(String(detail.createdAt)) : "ثبت نشده"}</Fact>
                    <Fact label="مرحلهٔ ثبت‌نام">{adminLabel(REGISTRATION_LIFECYCLE_LABELS, detail.registrationLifecycle)}</Fact>
                    <Fact label="ایمیل تأیید شده">{missing(detail.emailVerified)}</Fact>
                    <Fact label="رمز عبور تنظیم شده">{missing(detail.passwordConfigured)}</Fact>
                    <Fact label="نسخهٔ شرایط پذیرفته‌شده">{terms ? missing(terms.termsVersion) : "ثبت نشده"}</Fact>
                    <Fact label="نسخهٔ حریم خصوصی پذیرفته‌شده">{terms ? missing(terms.privacyVersion) : "ثبت نشده"}</Fact>
                  </Facts>
                </RecordSection>
                <RecordSection title="هویت و موبایل" note="بخشی از هر شماره پوشانده شده است.">
                  <Facts>
                    <Fact label="کد ملی" code="short">{missing(detail.nationalIdMasked)}</Fact>
                    <Fact label="گذرنامه" code="short">{missing(passport)}</Fact>
                    <Fact label="شمارهٔ موبایل" code="short">{missing(mobile?.e164Masked)}</Fact>
                    <Fact label="مالکیت موبایل">{adminLabel(MOBILE_OWNERSHIP_LABELS, mobile?.ownershipMatchStatus)}</Fact>
                    <Fact label="دسترسی به موبایل تأیید شده">{missing(mobile?.accessVerified)}</Fact>
                  </Facts>
                </RecordSection>
              </RecordView>
            </TabPanel>
            <TabPanel idBase="user" id="verification" active={tab === "verification"}>
              <RecordView>
                <RecordSection title="پرونده‌های احراز">
                  <Entries
                    empty="پرونده‌ای ثبت نشده است."
                    items={cases.map((item) => ({ key: String(item.verificationCaseId), name: adminLabel(KYC_KIND_LABELS, item.caseKind), state: adminLabel(KYC_STATUS_LABELS, item.status) }))}
                  />
                </RecordSection>
                <RecordSection title="بررسی‌های احراز">
                  <Entries
                    empty="بررسی ثبت‌شده‌ای نیست."
                    items={checks.map((item, index) => ({ key: `${item.verificationCaseId}-${index}`, name: adminLabel(KYC_CHECK_LABELS, item.checkPurpose), state: adminLabel(KYC_RESULT_LABELS, item.result) }))}
                  />
                </RecordSection>
              </RecordView>
            </TabPanel>
            <TabPanel idBase="user" id="companies" active={tab === "companies"}>
              <RecordView>
                <RecordSection title="رابطه با شرکت‌ها">
                  <Entries
                    empty="رابطه‌ای با شرکتی ثبت نشده است."
                    items={relations}
                  />
                </RecordSection>
              </RecordView>
            </TabPanel>
            <RecordSection
              title="آنچه این صفحه نشان نمی‌دهد"
              note={`صلاحیت مشارکت در این صفحه در دسترس نیست. مدیریت سیاست دسترسی برنامه اصلی هنوز فعال نشده است. ${auditHistoryNotice(audit)}`}
            />
          </TabbedRecord>
        ) : null}
      </AdminShell>
    </>
  );
}
