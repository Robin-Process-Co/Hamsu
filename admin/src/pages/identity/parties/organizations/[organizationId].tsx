import Head from "next/head";
import Router, { useRouter } from "next/router";
import { useEffect, useState } from "react";
import { AdminShell } from "../../../../components/AdminShell";
import { Entries, Fact, Facts, Record as RecordView, RecordSection, TabbedRecord } from "../../../../components/ui/Record";
import { StatusBanner } from "../../../../components/ui/StatusBanner";
import { TabPanel, Tabs } from "../../../../components/ui/Tabs";
import { formatAdminDate, formatAdminDateTime } from "../../../../lib/admin-date";
import { ACCOUNT_CATEGORY_LABELS, AUTHORITY_STATUS_LABELS, CEO_LINK_STATUS_LABELS, KYC_CHECK_LABELS, KYC_KIND_LABELS, KYC_RESULT_LABELS, KYC_STATUS_LABELS, MEMBERSHIP_STATUS_LABELS, ORGANIZATION_STATUS_LABELS, SIGNING_AUTHORITY_LABELS, adminLabel, auditHistoryNotice, type AuditHistorySection } from "../../../../lib/admin-labels";
import { usePageTab } from "../../../../lib/use-page-tab";

const TAB_IDS = ["registration", "verification", "people"] as const;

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
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = usePageTab(TAB_IDS, "registration");

  useEffect(() => {
    if (!organizationId) return;
    void (async () => {
      setLoading(true);
      const res = await fetch(`/api/identity/parties/organizations/${organizationId}`);
      const body = await res.json().catch(() => ({}));
      setLoading(false);
      if (res.status === 401) {
        void Router.replace("/login");
        return;
      }
      if (res.status === 403) {
        setError("حساب شما مجوز «مشاهدهٔ شرکت‌ها» را ندارد.");
        return;
      }
      if (!res.ok) {
        setError(typeof body.message === "string" ? body.message : `بارگذاری ممکن نشد (${res.status})`);
        return;
      }
      setDetail(body as Record<string, unknown>);
    })();
    // Not `router`: it changes with every tab, and the record would be read and audited again.
  }, [organizationId]);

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
  const audit = detail?.auditHistory as AuditHistorySection;
  const people = [
    ...memberships.map((item) => ({ key: String(item.membershipId), name: <>عضو <bdi dir="ltr">{missing(item.userAccountId)}</bdi></>, state: adminLabel(MEMBERSHIP_STATUS_LABELS, item.status) })),
    ...ceo.map((item) => ({ key: String(item.organizationCeoLinkId), name: "پیوند مدیرعامل", state: adminLabel(CEO_LINK_STATUS_LABELS, item.relationshipStatus) })),
    ...authorities.map((item) => ({ key: String(item.representativeAuthorityId), name: "اختیار نمایندگی", state: `${adminLabel(AUTHORITY_STATUS_LABELS, item.status)}؛ اختیار امضا: ${adminLabel(SIGNING_AUTHORITY_LABELS, item.signingAuthorityStatus)}` })),
  ];

  return (
    <>
      <Head>
        <title>جزئیات شرکت · همسو ادمین</title>
      </Head>
      <AdminShell title={detail?.legalName ? String(detail.legalName) : "جزئیات شرکت"}>
        {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        {loading ? <p role="status">در حال بارگذاری…</p> : null}
        {detail ? (
          <TabbedRecord>
            <RecordView>
              <Facts summary>
                <Fact label="وضعیت شرکت">{adminLabel(ORGANIZATION_STATUS_LABELS, detail.status)}</Fact>
                <Fact label="احراز شرکت">{adminLabel(ORGANIZATION_STATUS_LABELS, detail.kybStatus)}</Fact>
                <Fact label="شمارهٔ ثبت" code="short">{missing(detail.registrationNumber)}</Fact>
                <Fact label="شناسهٔ شرکت" code="long">{missing(detail.organizationId)}</Fact>
              </Facts>
            </RecordView>
            <Tabs
              items={[
                { id: "registration", label: "اطلاعات ثبت" },
                { id: "verification", label: "احراز شرکت", count: cases.length },
                { id: "people", label: "افراد مرتبط", count: people.length },
              ]}
              value={tab}
              onChange={setTab}
              label="بخش‌های پرونده"
              idBase="organization"
            />
            <TabPanel idBase="organization" id="registration" active={tab === "registration"}>
              <RecordView>
                <RecordSection title="اطلاعات ثبت" note="ثبت شرکت به‌معنای تأیید احراز شرکت نیست.">
                  <Facts>
                    <Fact label="نوع شرکت">
                      {detail.companyType === "other"
                        ? `سایر: ${missing(detail.companyTypeOther)}`
                        : COMPANY_TYPE_LABELS[String(detail.companyType)] ?? missing(detail.companyType)}
                    </Fact>
                    <Fact label="تاریخ ثبت">{detail.registrationDate ? formatAdminDate(String(detail.registrationDate)) : "ثبت نشده"}</Fact>
                    <Fact label="زمان ثبت در همسو">{detail.createdAt ? formatAdminDateTime(String(detail.createdAt)) : "ثبت نشده"}</Fact>
                    <Fact label="کشور محل ثبت">{missing(detail.countryOfIncorporation)}</Fact>
                    <Fact label="شرکت خارجی">{missing(detail.isForeign)}</Fact>
                    <Fact label="شکل اطلاعات ثبت">
                      {detail.registrationDataFormat === "structured"
                        ? "ساخت‌یافته"
                        : "متن آزاد پیش از ثبت‌نام ساخت‌یافته (نمایش داده نمی‌شود)"}
                    </Fact>
                  </Facts>
                </RecordSection>
                <RecordSection title="اپراتور ثبت‌کننده">
                  {operator?.recorded ? (
                    <Facts>
                      <Fact label="ایمیل" code="short">{missing(operator.emailMasked)}</Fact>
                      {operator.accountCategory ? <Fact label="نوع حساب">{adminLabel(ACCOUNT_CATEGORY_LABELS, operator.accountCategory)}</Fact> : null}
                      <Fact label="شناسهٔ حساب" code="long">{missing(operator.userAccountId)}</Fact>
                    </Facts>
                  ) : (
                    <Entries empty="اپراتوری ثبت نشده است." items={[]} />
                  )}
                </RecordSection>
              </RecordView>
            </TabPanel>
            <TabPanel idBase="organization" id="verification" active={tab === "verification"}>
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
            <TabPanel idBase="organization" id="people" active={tab === "people"}>
              <RecordView>
                <RecordSection title="افراد مرتبط" note="اطلاعات شرکت به‌معنای اختیار امضا نیست.">
                  <Entries
                    empty="عضو، مدیرعامل یا نماینده‌ای ثبت نشده است."
                    items={people}
                  />
                </RecordSection>
              </RecordView>
            </TabPanel>
            <RecordSection
              title="آنچه این صفحه نشان نمی‌دهد"
              note={`اعضای هیئت‌مدیره و امضاداران مجاز در دسترس نیستند. ${auditHistoryNotice(audit)}`}
            />
          </TabbedRecord>
        ) : null}
      </AdminShell>
    </>
  );
}
