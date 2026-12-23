import Head from "next/head";
import Link from "next/link";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/router";
import { AdminShell } from "../../../components/AdminShell";
import { Button } from "../../../components/ui/Button";
import { TextInput } from "../../../components/ui/Field";
import { Panel, panelStyles } from "../../../components/ui/Panel";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { TabPanel, Tabs } from "../../../components/ui/Tabs";
import { usePageTab } from "../../../lib/use-page-tab";
import styles from "../../../components/ui/Collection.module.css";
import { formatAdminDateTime } from "../../../lib/admin-date";
import { ACCOUNT_CATEGORY_LABELS, ACCOUNT_STATUS_LABELS, KYC_CASE_STATUS_FILTER_LABELS, ORGANIZATION_STATUS_LABELS, REGISTRATION_LIFECYCLE_LABELS, adminLabel } from "../../../lib/admin-labels";

type UserRow = {
  userAccountId: string;
  accountCategory: string;
  displayName: string | null;
  emailMasked: string;
  registrationLifecycle: string;
  status: string;
  emailVerified: boolean;
  passwordConfigured: boolean;
  kycCaseStatus: string;
  createdAt: string;
};

type OrgRow = {
  organizationId: string;
  legalName: string;
  countryOfIncorporation: string;
  registrationNumber: string | null;
  status: string;
  isForeign: boolean;
  kybStatus: string;
  registeringOperatorId: string | null;
  registeringOperatorEmailMasked: string | null;
  createdAt: string;
};

const PAGE_SIZES = [25, 50, 100];

type PartyTab = "users" | "organizations";
const PARTY_TAB_LABELS: Record<PartyTab, string> = { users: "کاربران", organizations: "شرکت‌ها" };

export default function PartiesDirectoryPage() {
  const router = useRouter();
  const [permissions, setPermissions] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(25);
  const [offset, setOffset] = useState(0);
  const [accountCategory, setAccountCategory] = useState("");
  const [lifecycle, setLifecycle] = useState("");
  const [status, setStatus] = useState("");
  const [emailVerified, setEmailVerified] = useState("");
  const [kycCaseStatus, setKycCaseStatus] = useState("");
  const [kybStatus, setKybStatus] = useState("");
  const [isForeign, setIsForeign] = useState("");
  const [users, setUsers] = useState<UserRow[]>([]);
  const [orgs, setOrgs] = useState<OrgRow[]>([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [loading, setLoading] = useState(true);

  const canUsers = permissions.includes("identity:users:view");
  const canOrgs = permissions.includes("identity:organizations:view");
  // Only permitted views are tabs; the URL may select one of them and nothing else.
  const partyTabs = useMemo(
    () => (["users", "organizations"] as const).filter((id) => (id === "users" ? canUsers : canOrgs)),
    [canUsers, canOrgs],
  );
  const [tab, selectTab] = usePageTab<PartyTab>(partyTabs, partyTabs[0] ?? "users");
  function changeTab(next: PartyTab) {
    setOffset(0);
    selectTab(next);
  }

  const queryString = useMemo(() => {
    const params = new URLSearchParams();
    params.set("limit", String(limit));
    params.set("offset", String(offset));
    if (q.trim()) params.set("q", q.trim());
    if (tab === "users") {
      if (accountCategory) params.set("accountCategory", accountCategory);
      if (lifecycle) params.set("registrationLifecycle", lifecycle);
      if (status) params.set("status", status);
      if (emailVerified) params.set("emailVerified", emailVerified);
      if (kycCaseStatus) params.set("kycCaseStatus", kycCaseStatus);
    } else {
      if (status) params.set("status", status);
      if (isForeign) params.set("isForeign", isForeign);
      if (kybStatus) params.set("kybStatus", kybStatus);
    }
    return params.toString();
  }, [limit, offset, q, tab, accountCategory, lifecycle, status, emailVerified, kycCaseStatus, kybStatus, isForeign]);

  /** Only the newest request may update the table; earlier responses are dropped. */
  const latestRequest = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    if (tab === "users" && !canUsers) return;
    if (tab === "organizations" && !canOrgs) return;
    latestRequest.current?.abort();
    const request = new AbortController();
    latestRequest.current = request;
    setLoading(true);
    setError(null);
    const path =
      tab === "users"
        ? `/api/identity/parties/users?${queryString}`
        : `/api/identity/parties/organizations?${queryString}`;
    try {
      const res = await fetch(path, { signal: request.signal });
      const body = await res.json().catch(() => ({}));
      if (request.signal.aborted) return;
      if (res.status === 401) {
        void router.replace("/login");
        return;
      }
      if (res.status === 403) {
        setDenied(true);
        setError("مجوز مشاهده این فهرست موجود نیست.");
        return;
      }
      if (!res.ok) {
        setError(typeof body.message === "string" ? body.message : `بارگذاری ممکن نشد (${res.status})`);
        setUsers([]);
        setOrgs([]);
        setTotal(0);
        return;
      }
      setTotal(Number(body.total) || 0);
      if (tab === "users") setUsers((body.items as UserRow[]) || []);
      else setOrgs((body.items as OrgRow[]) || []);
    } catch {
      if (request.signal.aborted) return;
      setError("دریافت فهرست ممکن نشد. چند لحظه دیگر دوباره تلاش کنید.");
    } finally {
      if (latestRequest.current === request) setLoading(false);
    }
  }, [tab, canUsers, canOrgs, queryString, router]);

  // A new search or filter starts from the first page.
  useEffect(() => {
    setOffset(0);
  }, [tab, q, accountCategory, lifecycle, status, emailVerified, kycCaseStatus, kybStatus, isForeign]);

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/auth/me");
      if (!res.ok) {
        void router.replace("/login");
        return;
      }
      const me = await res.json();
      if (me.state !== "active") {
        void router.replace(me.state === "setup_password" ? "/setup/password" : "/setup/totp");
        return;
      }
      const perms = Array.isArray(me.permissions) ? (me.permissions as string[]) : [];
      setPermissions(perms);
      if (!perms.includes("identity:users:view") && !perms.includes("identity:organizations:view")) {
        setDenied(true);
        setLoading(false);
        return;
      }
    })();
  }, [router]);

  useEffect(() => {
    if (!permissions.length) return;
    void load();
  }, [permissions, load]);

  function onSearch(event: FormEvent) {
    event.preventDefault();
    setOffset(0);
  }

  return (
    <>
      <Head>
        <title>کاربران و شرکت‌ها · همسو ادمین</title>
      </Head>
      <AdminShell
        title="کاربران و شرکت‌ها"
        support="جست‌وجو و مشاهدهٔ حساب‌های کاربری و شرکت‌ها. ثبت شرکت به‌معنای تأیید احراز شرکت نیست."
      >
        {denied ? (
          <StatusBanner tone="error">مجوز مشاهده این بخش موجود نیست.</StatusBanner>
        ) : null}
        {error && !denied ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        {!denied ? (
          <>
            {partyTabs.length > 1 ? (
              <Tabs
                items={partyTabs.map((id) => ({ id, label: PARTY_TAB_LABELS[id] }))}
                value={tab}
                onChange={changeTab}
                label="نوع حساب"
                idBase="parties"
              />
            ) : null}
            <TabPanel idBase="parties" id={tab} active className={styles.tabPanel}>
            <Panel title={tab === "users" ? "فهرست کاربران" : "فهرست شرکت‌ها"}>
              <form className={styles.toolbar} onSubmit={onSearch}>
                <TextInput
                  label="جستجو"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  hint={
                    tab === "users"
                      ? "شناسه حساب، پیشوند ایمیل یا نام"
                      : "شناسه شرکت، نام حقوقی یا شماره ثبت"
                  }
                  dir="auto"
                />
                <div className={styles.filters}>
                  {tab === "users" ? (
                    <>
                      <label>
                        دسته حساب
                        <select
                          value={accountCategory}
                          onChange={(e) => setAccountCategory(e.target.value)}
                        >
                          <option value="">همه</option>
                          <option value="iranian_individual">فرد ایرانی</option>
                          <option value="non_iranian_individual">فرد غیرایرانی</option>
                          <option value="legal_entity_operator">اپراتور شخص حقوقی</option>
                        </select>
                      </label>
                      <label>
                        چرخه ثبت‌نام
                        <select value={lifecycle} onChange={(e) => setLifecycle(e.target.value)}>
                          <option value="">همه</option>
                          <option value="pending_email">در انتظار ایمیل</option>
                          <option value="pending_password">در انتظار رمز عبور</option>
                          <option value="active_restricted">فعال محدود</option>
                          <option value="active">فعال</option>
                          <option value="deactivated_incomplete">غیرفعال ناقص</option>
                        </select>
                      </label>
                      <label>
                        وضعیت حساب
                        <select value={status} onChange={(e) => setStatus(e.target.value)}>
                          <option value="">همه</option>
                          <option value="active">فعال</option>
                          <option value="disabled">غیرفعال</option>
                          <option value="pending">در انتظار</option>
                        </select>
                      </label>
                      <label>
                        تأیید ایمیل
                        <select
                          value={emailVerified}
                          onChange={(e) => setEmailVerified(e.target.value)}
                        >
                          <option value="">همه</option>
                          <option value="true">تأیید شده</option>
                          <option value="false">تأیید نشده</option>
                        </select>
                      </label>
                      <label>
                        وضعیت پرونده احراز
                        <select
                          value={kycCaseStatus}
                          onChange={(e) => setKycCaseStatus(e.target.value)}
                        >
                          <option value="">همه</option>
                          <option value="no_case">بدون پرونده</option>
                          <option value="not_started">شروع نشده</option>
                          <option value="in_progress">در جریان</option>
                          <option value="under_review">در بررسی</option>
                          <option value="correction_required">نیاز به اصلاح</option>
                          <option value="approved">تأیید شده</option>
                          <option value="rejected">رد شده</option>
                          <option value="technical_failure">خطای فنی</option>
                        </select>
                      </label>
                    </>
                  ) : (
                    <>
                      <label>
                        وضعیت شرکت
                        <select value={status} onChange={(e) => setStatus(e.target.value)}>
                          <option value="">همه</option>
                          <option value="active">فعال</option>
                          <option value="disabled">غیرفعال</option>
                          <option value="pending">در انتظار</option>
                        </select>
                      </label>
                      <label>
                        خارجی
                        <select value={isForeign} onChange={(e) => setIsForeign(e.target.value)}>
                          <option value="">همه</option>
                          <option value="true">بله</option>
                          <option value="false">خیر</option>
                        </select>
                      </label>
                      <label>
                        وضعیت ذخیره‌شده KYB
                        <TextInput
                          label="مقدار ذخیره‌شده"
                          value={kybStatus}
                          onChange={(e) => setKybStatus(e.target.value)}
                          ltr
                        />
                      </label>
                    </>
                  )}
                  <label>
                    اندازه صفحه
                    <select
                      value={limit}
                      onChange={(e) => {
                        setLimit(Number(e.target.value));
                        setOffset(0);
                      }}
                    >
                      {PAGE_SIZES.map((size) => (
                        <option key={size} value={size}>
                          {size}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <Button type="submit" variant="primary">
                  اعمال
                </Button>
              </form>
              {loading ? (
                <p>در حال بارگذاری…</p>
              ) : tab === "users" ? (
                users.length === 0 ? (
                  <p className={panelStyles.body}>موردی برای نمایش نیست.</p>
                ) : (
                  <div className={styles.tableWrap} role="region" aria-label="جدول کاربران" tabIndex={0}>
                    <table className={styles.table}>
                      <thead>
                        <tr>
                          <th>شناسه</th>
                          <th>دسته</th>
                          <th>نام</th>
                          <th>ایمیل</th>
                          <th>چرخه</th>
                          <th>وضعیت</th>
                          <th>ایمیل تأییدشده</th>
                          <th>رمز عبور</th>
                          <th>احراز</th>
                          <th>ایجاد</th>
                        </tr>
                      </thead>
                      <tbody>
                        {users.map((row) => (
                          <tr key={row.userAccountId}>
                            <td className="ltr-isolate" dir="ltr">
                              <Link href={`/identity/parties/users/${row.userAccountId}`}>
                                {row.userAccountId}
                              </Link>
                            </td>
                            <td>
                              {adminLabel(ACCOUNT_CATEGORY_LABELS, row.accountCategory)}
                            </td>
                            <td>{row.displayName || "ثبت نشده"}</td>
                            <td className="ltr-isolate" dir="ltr">
                              {row.emailMasked}
                            </td>
                            <td>{adminLabel(REGISTRATION_LIFECYCLE_LABELS, row.registrationLifecycle)}</td>
                            <td>{adminLabel(ACCOUNT_STATUS_LABELS, row.status)}</td>
                            <td>{row.emailVerified ? "بله" : "خیر"}</td>
                            <td>{row.passwordConfigured ? "تنظیم شده" : "تنظیم نشده"}</td>
                            <td>{adminLabel(KYC_CASE_STATUS_FILTER_LABELS, row.kycCaseStatus)}</td>
                            <td>{formatAdminDateTime(row.createdAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              ) : orgs.length === 0 ? (
                <p className={panelStyles.body}>موردی برای نمایش نیست.</p>
              ) : (
                <div className={styles.tableWrap} role="region" aria-label="جدول شرکت‌ها" tabIndex={0}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>شناسه</th>
                        <th>نام حقوقی</th>
                        <th>کشور</th>
                        <th>شماره ثبت</th>
                        <th>وضعیت</th>
                        <th>خارجی</th>
                        <th>KYB</th>
                        <th>اپراتور</th>
                        <th>ایجاد</th>
                      </tr>
                    </thead>
                    <tbody>
                      {orgs.map((row) => (
                        <tr key={row.organizationId}>
                          <td className="ltr-isolate" dir="ltr">
                            <Link href={`/identity/parties/organizations/${row.organizationId}`}>
                              {row.organizationId}
                            </Link>
                          </td>
                          <td>{row.legalName}</td>
                          <td>{row.countryOfIncorporation}</td>
                          <td>{row.registrationNumber || "ثبت نشده"}</td>
                          <td>{adminLabel(ORGANIZATION_STATUS_LABELS, row.status)}</td>
                          <td>{row.isForeign ? "بله" : "خیر"}</td>
                          <td>{adminLabel(ORGANIZATION_STATUS_LABELS, row.kybStatus)}</td>
                          <td className="ltr-isolate" dir="ltr">
                            {row.registeringOperatorId || "ثبت نشده"}
                            {row.registeringOperatorEmailMasked
                              ? ` · ${row.registeringOperatorEmailMasked}`
                              : ""}
                          </td>
                          <td>{formatAdminDateTime(row.createdAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className={styles.pager}>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={loading || offset <= 0}
                  onClick={() => setOffset(Math.max(0, offset - limit))}
                >
                  قبلی
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={loading || offset + limit >= total}
                  onClick={() => setOffset(offset + limit)}
                >
                  بعدی
                </Button>
                <span className={panelStyles.muted}>
                  {total === 0
                    ? "۰ مورد"
                    : `${(offset + 1).toLocaleString("fa-IR")}–${Math.min(offset + limit, total).toLocaleString("fa-IR")} از ${total.toLocaleString("fa-IR")}`}
                </span>
              </div>
            </Panel>
            </TabPanel>
          </>
        ) : null}
      </AdminShell>
    </>
  );
}
