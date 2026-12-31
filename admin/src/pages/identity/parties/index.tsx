import Head from "next/head";
import Link from "next/link";
import Router, { useRouter } from "next/router";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { AdminShell } from "../../../components/AdminShell";
import styles from "../../../components/parties/PartiesDirectory.module.css";
import { Button } from "../../../components/ui/Button";
import { SelectInput, TextInput } from "../../../components/ui/Field";
import { Status, type StatusTone } from "../../../components/ui/Status";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { TabPanel, Tabs } from "../../../components/ui/Tabs";
import { formatAdminDateTime } from "../../../lib/admin-date";
import { ACCOUNT_CATEGORY_LABELS, ACCOUNT_STATUS_LABELS, KYC_CASE_STATUS_FILTER_LABELS, ORGANIZATION_STATUS_LABELS, adminLabel } from "../../../lib/admin-labels";
import { PARTIES_ALLOWED_LIMITS } from "../../../lib/parties-query";
import { PARTY_FILTERS, accountNote, countryName, partyListUrl, partyViewQuery, readPartyView, type PartyTab, type PartyView } from "../../../lib/parties-view";
import { usePageTab } from "../../../lib/use-page-tab";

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

/** The list on the screen, with the tab it belongs to: the rows of one list never stand under the titles of the other. */
type Listed = ({ tab: "users"; items: UserRow[] } | { tab: "organizations"; items: OrgRow[] }) & { total: number };

const STATUS_TONES: Record<string, StatusTone> = { active: "good", approved: "good", disabled: "bad", rejected: "bad", pending: "wait", under_review: "wait", in_progress: "wait", correction_required: "unsure", technical_failure: "unsure" };
const WORDS: Record<PartyTab, { tab: string; one: string; search: string; hint: string; table: string; none: string; columns: readonly string[] }> = {
  users: {
    tab: "کاربران", one: "کاربر", search: "جست‌وجوی کاربر", hint: "ابتدای نام یا ایمیل، یا شناسهٔ حساب", table: "جدول کاربران",
    none: "هنوز کاربری ثبت نشده است.", columns: ["کاربر", "نوع حساب", "وضعیت حساب", "احراز هویت", "زمان ثبت"],
  },
  organizations: {
    tab: "شرکت‌ها", one: "شرکت", search: "جست‌وجوی شرکت", hint: "ابتدای نام، یا شمارهٔ ثبت، یا شناسهٔ شرکت", table: "جدول شرکت‌ها",
    none: "هنوز شرکتی ثبت نشده است.", columns: ["شرکت", "محل ثبت", "وضعیت شرکت", "احراز شرکت", "اپراتور", "زمان ثبت"],
  },
};
const fa = (value: number) => value.toLocaleString("fa-IR");

/** A state with its mark, or plain words for a state that asks nothing of anyone. */
function State(props: { labels: Record<string, string>; value: string }) {
  const text = adminLabel(props.labels, props.value);
  const tone = STATUS_TONES[props.value];
  return tone ? <Status tone={tone}>{text}</Status> : <>{text}</>;
}

/** One fact of a record. On a phone the titles of the columns are gone, so each fact carries its own. */
function Cell(props: { title: string; children: ReactNode }) {
  return (
    <td role="cell">
      <span className={styles.phoneLabel}>{props.title}</span>
      {props.children}
    </td>
  );
}

function UserCells({ row, titles }: { row: UserRow; titles: readonly string[] }) {
  const note = accountNote(row);
  const email = <bdi dir="ltr">{row.emailMasked}</bdi>;
  return (
    <>
      <td role="cell">
        {/* Without a name the email is what tells one account from another, so it leads. */}
        <Link className={styles.name} href={`/identity/parties/users/${row.userAccountId}`}>{row.displayName ? <bdi>{row.displayName}</bdi> : email}</Link>
        <span className={styles.sub}>
          <span>{row.displayName ? email : "نام ثبت نشده"}</span>
          {row.emailVerified ? null : <b>ایمیل تأیید نشده</b>}
        </span>
      </td>
      <Cell title={titles[1]}>{adminLabel(ACCOUNT_CATEGORY_LABELS, row.accountCategory)}</Cell>
      <Cell title={titles[2]}>
        <State labels={ACCOUNT_STATUS_LABELS} value={row.status} />
        {note ? <span className={styles.sub}>{note}</span> : null}
      </Cell>
      <Cell title={titles[3]}><State labels={KYC_CASE_STATUS_FILTER_LABELS} value={row.kycCaseStatus} /></Cell>
      <Cell title={titles[4]}><time dateTime={row.createdAt}>{formatAdminDateTime(row.createdAt)}</time></Cell>
    </>
  );
}

function OrgCells({ row, titles }: { row: OrgRow; titles: readonly string[] }) {
  return (
    <>
      <td role="cell">
        <Link className={styles.name} href={`/identity/parties/organizations/${row.organizationId}`}><bdi>{row.legalName}</bdi></Link>
        <span className={styles.sub}><span>شمارهٔ ثبت: <bdi>{row.registrationNumber || "ثبت نشده"}</bdi></span></span>
      </td>
      <Cell title={titles[1]}>{row.isForeign ? <bdi>{countryName(row.countryOfIncorporation)}</bdi> : "ایران"}</Cell>
      <Cell title={titles[2]}><State labels={ORGANIZATION_STATUS_LABELS} value={row.status} /></Cell>
      <Cell title={titles[3]}><State labels={ORGANIZATION_STATUS_LABELS} value={row.kybStatus} /></Cell>
      <Cell title={titles[4]}>{row.registeringOperatorEmailMasked ? <bdi dir="ltr">{row.registeringOperatorEmailMasked}</bdi> : row.registeringOperatorId ? "ایمیل ثبت نشده" : "ثبت نشده"}</Cell>
      <Cell title={titles[5]}><time dateTime={row.createdAt}>{formatAdminDateTime(row.createdAt)}</time></Cell>
    </>
  );
}

export default function PartiesDirectoryPage() {
  const router = useRouter();
  const addressKnown = router.isReady;
  const [permissions, setPermissions] = useState<string[]>([]);
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [listed, setListed] = useState<Listed | null>(null);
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
  const [tab] = usePageTab<PartyTab>(partyTabs, partyTabs[0] ?? "users");
  const view = readPartyView(router.query, tab);
  const words = WORDS[tab];
  const applied = PARTY_FILTERS[tab].filter(({ key }) => view.chosen[key]);
  const narrowed = applied.length > 0 || search !== "";

  /** Another choice in the same list replaces the address; Back then leaves the list instead of undoing a filter. */
  function show(next: Partial<PartyView>) {
    const query = { ...(tab === partyTabs[0] ? {} : { tab }), ...partyViewQuery({ ...view, page: 1, ...next }) };
    void Router.replace({ pathname: Router.pathname, query }, undefined, { shallow: true, scroll: false });
  }
  function choose(key: string, value: string) {
    const chosen = { ...view.chosen };
    if (value) chosen[key] = value;
    else delete chosen[key];
    show({ chosen });
  }
  function clearSearch() {
    setTyped("");
    setSearch("");
  }
  function clearAll() {
    clearSearch();
    show({ chosen: {} });
  }
  function changeTab(next: PartyTab) {
    if (next === tab) return;
    // The two lists do not share their states or their search, so a filter never follows unseen.
    clearSearch();
    void Router.push({ pathname: Router.pathname, query: next === partyTabs[0] ? {} : { tab: next } }, undefined, { shallow: true, scroll: false });
  }

  const url = partyListUrl(tab, view, search);
  const allowed = tab === "users" ? canUsers : canOrgs;
  /** Only the newest request may update the table; earlier responses are dropped. */
  const latestRequest = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    if (!allowed || !addressKnown) return;
    latestRequest.current?.abort();
    const request = new AbortController();
    latestRequest.current = request;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(url, { signal: request.signal });
      const body = await res.json().catch(() => ({}));
      if (request.signal.aborted) return;
      if (res.status === 401) {
        void Router.replace("/login");
        return;
      }
      if (res.status === 403) {
        setDenied(true);
        return;
      }
      if (!res.ok || !Array.isArray(body.items)) {
        setError(`خواندن فهرست ممکن نشد (${res.status}).`);
        setListed(null);
        return;
      }
      setListed({ tab, items: body.items, total: Number(body.total) || 0 } as Listed);
    } catch {
      if (request.signal.aborted) return;
      setError("دریافت فهرست ممکن نشد. چند لحظه دیگر دوباره تلاش کنید.");
      setListed(null);
    } finally {
      if (latestRequest.current === request) setLoading(false);
    }
  }, [tab, allowed, addressKnown, url]);

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/auth/me");
      if (!res.ok) {
        void Router.replace("/login");
        return;
      }
      const me = await res.json();
      if (me.state !== "active") {
        void Router.replace(me.state === "setup_password" ? "/setup/password" : "/setup/totp");
        return;
      }
      const perms = Array.isArray(me.permissions) ? (me.permissions as string[]) : [];
      setPermissions(perms);
      if (!perms.includes("identity:users:view") && !perms.includes("identity:organizations:view")) {
        setDenied(true);
        setLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (!permissions.length) return;
    void load();
  }, [permissions, load]);

  function onSearch(event: FormEvent) {
    event.preventDefault();
    const next = typed.trim();
    if (next === search) return;
    setSearch(next);
    if (view.page > 1) show({});
  }

  const list = listed?.tab === tab ? listed : null;
  const first = (view.page - 1) * view.size;
  return (
    <>
      <Head>
        <title>کاربران و شرکت‌ها · همسو ادمین</title>
      </Head>
      <AdminShell title="کاربران و شرکت‌ها">
        {denied ? <StatusBanner tone="error">مجوز مشاهده این بخش موجود نیست.</StatusBanner> : (
          <>
            {partyTabs.length > 1 ? (
              <Tabs items={partyTabs.map((id) => ({ id, label: WORDS[id].tab }))} value={tab} onChange={changeTab} label="فهرست" idBase="parties" />
            ) : null}
            <TabPanel idBase="parties" id={tab} active className={styles.page}>
              <section className={styles.panel} aria-label={`فهرست ${words.tab}`} aria-busy={loading}>
                <div className={styles.tools}>
                  <form className={styles.search} role="search" onSubmit={onSearch} noValidate>
                    <TextInput label={words.search} hideLabel placeholder={words.hint} value={typed} onChange={(event) => setTyped(event.target.value)} dir={typed ? "auto" : "rtl"} />
                    <Button type="submit" variant="secondary">جست‌وجو</Button>
                  </form>
                  <button type="button" className={styles.toggle} aria-expanded={filtersOpen} aria-controls="party-filters" onClick={() => setFiltersOpen((open) => !open)}>
                    {applied.length ? `فیلترها (${fa(applied.length)} فعال)` : "فیلترها"}
                  </button>
                  <div id="party-filters" className={styles.filters} data-open={filtersOpen}>
                    {PARTY_FILTERS[tab].map(({ key, label, options }) => (
                      <div key={`${tab}-${key}`} className={styles.filter} data-on={Boolean(view.chosen[key]) || undefined}>
                        <SelectInput label={label} value={view.chosen[key] ?? ""} onChange={(event) => choose(key, event.target.value)}>
                          <option value="">همه</option>
                          {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
                        </SelectInput>
                      </div>
                    ))}
                  </div>
                </div>

                <div className={styles.summary} data-empty={(!list && !loading && !narrowed) || undefined}>
                  <p role="status">
                    {list ? <><b>{fa(list.total)} {words.one}</b>{narrowed ? " با این انتخاب" : ""}{list.total > 1 ? <>{" "}<span className={styles.order}>تازه‌ترین ثبت اول</span></> : null}</> : loading ? "در حال بارگذاری…" : null}
                  </p>
                  {narrowed ? (
                    <div className={styles.applied} role="group" aria-label="انتخاب‌های فعال">
                      {search ? <Chip label="جست‌وجو" value={search} onRemove={() => { clearSearch(); if (view.page > 1) show({}); }} /> : null}
                      {applied.map(({ key, label, options }) => (
                        <Chip key={key} label={label} value={options.find(([value]) => value === view.chosen[key])?.[1] ?? ""} onRemove={() => choose(key, "")} />
                      ))}
                      <Button variant="ghost" onClick={clearAll}>پاک کردن همه</Button>
                    </div>
                  ) : null}
                </div>

                {error ? (
                  <div className={styles.message}>
                    <StatusBanner tone="error">{error}</StatusBanner>
                    <Button variant="secondary" onClick={() => void load()}>تلاش مجدد</Button>
                  </div>
                ) : !list ? null : list.items.length === 0 ? (
                  <div className={styles.message}>
                    {list.total > 0 ? (
                      <>
                        <p>این صفحه از فهرست دیگر موردی ندارد.</p>
                        <Button variant="secondary" onClick={() => show({})}>رفتن به صفحهٔ اول</Button>
                      </>
                    ) : <p>{narrowed ? "موردی با این جست‌وجو و فیلترها نیست. یکی از انتخاب‌های بالا را بردارید." : words.none}</p>}
                  </div>
                ) : (
                  <div className={styles.wrap} data-stale={loading || undefined} role="region" aria-label={words.table} tabIndex={0}>
                    <table className={styles.table} role="table">
                      <thead role="rowgroup">
                        <tr role="row">{words.columns.map((title) => <th role="columnheader" scope="col" key={title}>{title}</th>)}</tr>
                      </thead>
                      <tbody role="rowgroup">
                        {list.tab === "users"
                          ? list.items.map((row) => <tr role="row" key={row.userAccountId} className={styles.row}><UserCells row={row} titles={words.columns} /></tr>)
                          : list.items.map((row) => <tr role="row" key={row.organizationId} className={styles.row}><OrgCells row={row} titles={words.columns} /></tr>)}
                      </tbody>
                    </table>
                  </div>
                )}

                {list && list.items.length > 0 && list.total > PARTIES_ALLOWED_LIMITS[0] ? (
                  <div className={styles.foot}>
                    <span>{fa(first + 1)} تا {fa(first + list.items.length)} از {fa(list.total)}</span>
                    <label>
                      تعداد در صفحه{" "}
                      <select value={view.size} onChange={(event) => show({ size: Number(event.target.value) })}>
                        {PARTIES_ALLOWED_LIMITS.map((size) => <option key={size} value={size}>{fa(size)}</option>)}
                      </select>
                    </label>
                    <div className={styles.pages}>
                      <Button variant="secondary" disabled={loading || view.page <= 1} onClick={() => show({ page: view.page - 1 })}>قبلی</Button>
                      <Button variant="secondary" disabled={loading || first + view.size >= list.total} onClick={() => show({ page: view.page + 1 })}>بعدی</Button>
                    </div>
                  </div>
                ) : null}
              </section>
            </TabPanel>
          </>
        )}
      </AdminShell>
    </>
  );
}

/** One active choice, which its own button takes away. */
function Chip(props: { label: string; value: string; onRemove: () => void }) {
  return (
    <button type="button" className={styles.chip} onClick={props.onRemove} aria-label={`برداشتن ${props.label}: ${props.value}`}>
      <span>{props.label}: <b><bdi>{props.value}</bdi></b></span>
      <svg viewBox="0 0 20 20" width={14} height={14} aria-hidden="true" focusable="false"><path d="m5 5 10 10M15 5 5 15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
    </button>
  );
}
