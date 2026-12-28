import Head from "next/head";
import Link from "next/link";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/router";
import { AdminShell } from "../../../components/AdminShell";
import { Button } from "../../../components/ui/Button";
import { SelectInput, TextInput } from "../../../components/ui/Field";
import filters from "../../../components/ui/FilterBar.module.css";
import records from "../../../components/ui/Records.module.css";
import { Status, type StatusTone } from "../../../components/ui/Status";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { TabPanel, Tabs } from "../../../components/ui/Tabs";
import { usePageTab } from "../../../lib/use-page-tab";
import styles from "../../../components/ui/Collection.module.css";
import { formatAdminDateTime } from "../../../lib/admin-date";
import { ACCOUNT_CATEGORY_LABELS, ACCOUNT_STATUS_LABELS, KYC_CASE_STATUS_FILTER_LABELS, KYC_STATUS_LABELS, ORGANIZATION_STATUS_LABELS, REGISTRATION_LIFECYCLE_LABELS, adminLabel } from "../../../lib/admin-labels";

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
const ACCOUNT_STATUSES = ["active", "disabled", "pending"];
const STATUS_TONES: Record<string, StatusTone> = { active: "good", approved: "good", disabled: "bad", rejected: "bad", pending: "wait", under_review: "wait", in_progress: "wait", correction_required: "unsure", technical_failure: "unsure" };

/** One filter: «همه» and the values that the server knows. A choice applies at once. */
function Filter(props: { label: string; value: string; onChange: (value: string) => void; options: ReadonlyArray<readonly [string, string]> }) {
  return (
    <SelectInput label={props.label} value={props.value} onChange={(event) => props.onChange(event.target.value)}>
      <option value="">همه</option>
      {props.options.map(([value, text]) => (
        <option key={value} value={value}>{text}</option>
      ))}
    </SelectInput>
  );
}

const optionsOf = (labels: Record<string, string>, keys = Object.keys(labels)) => keys.map((key) => [key, labels[key]] as const);

/** A state with its mark, or plain words for a state that asks nothing of anyone. */
function State(props: { labels: Record<string, string>; value: string }) {
  const text = adminLabel(props.labels, props.value);
  const tone = STATUS_TONES[props.value];
  return tone ? <Status tone={tone}>{text}</Status> : <>{text}</>;
}

type PartyTab = "users" | "organizations";
const PARTY_TAB_LABELS: Record<PartyTab, string> = { users: "کاربران", organizations: "شرکت‌ها" };

export default function PartiesDirectoryPage() {
  const router = useRouter();
  const [permissions, setPermissions] = useState<string[]>([]);
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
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
    // The two lists do not share their states or their search, so a filter never follows unseen.
    clearFilters();
    selectTab(next);
  }

  function clearFilters() {
    setTyped("");
    for (const set of [setQ, setAccountCategory, setLifecycle, setStatus, setEmailVerified, setKycCaseStatus, setKybStatus, setIsForeign]) set("");
  }
  const activeFilters = (tab === "users" ? [accountCategory, status, kycCaseStatus, lifecycle, emailVerified] : [status, kybStatus, isForeign]).filter(Boolean).length;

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
        setError(`خواندن فهرست ممکن نشد (${res.status}).`);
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
    setQ(typed.trim());
  }

  return (
    <>
      <Head>
        <title>کاربران و شرکت‌ها · همسو ادمین</title>
      </Head>
      <AdminShell
        title="کاربران و شرکت‌ها"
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
              <form className={filters.search} data-wide="" onSubmit={onSearch} noValidate>
                <TextInput
                  label={tab === "users" ? "جست‌وجوی کاربر" : "جست‌وجوی شرکت"}
                  hideLabel
                  placeholder={tab === "users" ? "ابتدای نام یا ایمیل، یا شناسهٔ حساب" : "ابتدای نام، یا شمارهٔ ثبت، یا شناسهٔ شرکت"}
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  dir="auto"
                />
                <Button type="submit" variant="secondary">جست‌وجو</Button>
              </form>
              <button type="button" className={filters.toggle} aria-expanded={filtersOpen} aria-controls="party-filters" onClick={() => setFiltersOpen((open) => !open)}>
                {activeFilters ? `فیلترها (${activeFilters.toLocaleString("fa-IR")} فعال)` : "فیلترها"}
              </button>
              <div id="party-filters" className={filters.selects} data-open={filtersOpen}>
                {tab === "users" ? (
                  <>
                    <Filter label="نوع حساب" value={accountCategory} onChange={setAccountCategory} options={optionsOf(ACCOUNT_CATEGORY_LABELS)} />
                    <Filter label="وضعیت حساب" value={status} onChange={setStatus} options={optionsOf(ACCOUNT_STATUS_LABELS, ACCOUNT_STATUSES)} />
                    <Filter label="احراز هویت" value={kycCaseStatus} onChange={setKycCaseStatus} options={optionsOf(KYC_CASE_STATUS_FILTER_LABELS)} />
                    <Filter label="مرحلهٔ ثبت‌نام" value={lifecycle} onChange={setLifecycle} options={optionsOf(REGISTRATION_LIFECYCLE_LABELS)} />
                    <Filter label="ایمیل" value={emailVerified} onChange={setEmailVerified} options={[["true", "تأیید شده"], ["false", "تأیید نشده"]]} />
                  </>
                ) : (
                  <>
                    <Filter label="وضعیت شرکت" value={status} onChange={setStatus} options={optionsOf(ORGANIZATION_STATUS_LABELS, ACCOUNT_STATUSES)} />
                    <Filter label="احراز شرکت" value={kybStatus} onChange={setKybStatus} options={optionsOf(KYC_STATUS_LABELS)} />
                    <Filter label="محل ثبت" value={isForeign} onChange={setIsForeign} options={[["false", "ایران"], ["true", "خارج از ایران"]]} />
                  </>
                )}
              </div>
              {loading ? (
                <p role="status">در حال بارگذاری…</p>
              ) : error ? null : (tab === "users" ? users : orgs).length === 0 ? (
                <div className={filters.empty}>
                  <p>{q || activeFilters ? "موردی با این جست‌وجو و فیلترها نیست." : tab === "users" ? "هنوز کاربری ثبت نشده است." : "هنوز شرکتی ثبت نشده است."}</p>
                  {q || activeFilters ? <Button variant="secondary" onClick={clearFilters}>پاک کردن جست‌وجو و فیلترها</Button> : null}
                </div>
              ) : (
                <div className={records.wrap} role="region" aria-label={tab === "users" ? "جدول کاربران" : "جدول شرکت‌ها"} tabIndex={0}>
                  <table className={records.table} role="table">
                    <thead role="rowgroup">
                      <tr role="row">
                        {(tab === "users" ? ["کاربر", "نوع حساب", "وضعیت حساب", "احراز هویت", "زمان ثبت"] : ["شرکت", "اپراتور", "وضعیت شرکت", "احراز شرکت", "زمان ثبت"]).map((title) => (
                          <th role="columnheader" scope="col" key={title}>{title}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody role="rowgroup">
                      {tab === "users"
                        ? users.map((row) => (
                            <tr role="row" key={row.userAccountId} className={records.row}>
                              <td role="cell">
                                <Link className={records.name} href={`/identity/parties/users/${row.userAccountId}`}>{row.displayName || "نام ثبت نشده"}</Link>
                                <span className={records.sub}><bdi dir="ltr">{row.emailMasked}</bdi>{row.emailVerified ? null : "، تأیید نشده"}</span>
                              </td>
                              <td role="cell">{adminLabel(ACCOUNT_CATEGORY_LABELS, row.accountCategory)}</td>
                              <td role="cell">
                                <State labels={ACCOUNT_STATUS_LABELS} value={row.status} />
                                {row.registrationLifecycle === row.status ? null : <span className={records.sub}>ثبت‌نام: {adminLabel(REGISTRATION_LIFECYCLE_LABELS, row.registrationLifecycle)}</span>}
                                {row.passwordConfigured ? null : <span className={records.sub}>رمز عبور تنظیم نشده</span>}
                              </td>
                              <td role="cell"><State labels={KYC_CASE_STATUS_FILTER_LABELS} value={row.kycCaseStatus} /></td>
                              <td role="cell"><span className={records.phoneLabel}>زمان ثبت: </span>{formatAdminDateTime(row.createdAt)}</td>
                            </tr>
                          ))
                        : orgs.map((row) => (
                            <tr role="row" key={row.organizationId} className={records.row}>
                              <td role="cell">
                                <Link className={records.name} href={`/identity/parties/organizations/${row.organizationId}`}>{row.legalName}</Link>
                                <span className={records.sub}>
                                  شمارهٔ ثبت: <bdi>{row.registrationNumber || "ثبت نشده"}</bdi>، {row.isForeign ? `شرکت خارجی (${row.countryOfIncorporation})` : "شرکت ایرانی"}
                                </span>
                              </td>
                              <td role="cell">{row.registeringOperatorEmailMasked ? <bdi dir="ltr">{row.registeringOperatorEmailMasked}</bdi> : row.registeringOperatorId ? "ایمیل ثبت نشده" : "ثبت نشده"}</td>
                              <td role="cell"><State labels={ORGANIZATION_STATUS_LABELS} value={row.status} /></td>
                              <td role="cell"><State labels={ORGANIZATION_STATUS_LABELS} value={row.kybStatus} /></td>
                              <td role="cell"><span className={records.phoneLabel}>زمان ثبت: </span>{formatAdminDateTime(row.createdAt)}</td>
                            </tr>
                          ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className={filters.foot}>
                {error ? null : (
                  <span>
                    {total === 0
                      ? "۰ مورد"
                      : `${(offset + 1).toLocaleString("fa-IR")} تا ${Math.min(offset + limit, total).toLocaleString("fa-IR")} از ${total.toLocaleString("fa-IR")}`}
                  </span>
                )}
                {total > PAGE_SIZES[0] ? (
                  <>
                    <label>
                      تعداد در صفحه{" "}
                      <select
                        value={limit}
                        onChange={(e) => {
                          setLimit(Number(e.target.value));
                          setOffset(0);
                        }}
                      >
                        {PAGE_SIZES.map((size) => (
                          <option key={size} value={size}>{size.toLocaleString("fa-IR")}</option>
                        ))}
                      </select>
                    </label>
                    <div className={filters.pages}>
                      <Button variant="secondary" disabled={loading || offset <= 0} onClick={() => setOffset(Math.max(0, offset - limit))}>قبلی</Button>
                      <Button variant="secondary" disabled={loading || offset + limit >= total} onClick={() => setOffset(offset + limit)}>بعدی</Button>
                    </div>
                  </>
                ) : null}
              </div>
            </TabPanel>
          </>
        ) : null}
      </AdminShell>
    </>
  );
}
