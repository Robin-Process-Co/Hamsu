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

/**
 * The last answer, with the tab and the request it belongs to: the rows of one list never stand under the titles of the
 * other, and what it says about one choice is never said about the next.
 */
type Listed = ({ tab: "users"; items: UserRow[] } | { tab: "organizations"; items: OrgRow[] }) & { total: number; url: string };

const STATUS_TONES: Record<string, StatusTone> = { active: "good", approved: "good", disabled: "bad", rejected: "bad", pending: "wait", under_review: "wait", in_progress: "wait", correction_required: "unsure", technical_failure: "unsure" };
const WORDS: Record<PartyTab, { tab: string; one: string; search: string; hint: string; table: string; none: string; columns: readonly string[] }> = {
  users: {
    tab: "کاربران", one: "کاربر", search: "جست‌وجوی کاربر", hint: "ابتدای نام یا ایمیل، یا شناسه", table: "جدول کاربران",
    none: "هنوز کاربری ثبت نشده است.", columns: ["کاربر", "نوع حساب", "وضعیت حساب", "احراز هویت", "زمان ثبت"],
  },
  organizations: {
    tab: "شرکت‌ها", one: "شرکت", search: "جست‌وجوی شرکت", hint: "ابتدای نام، شمارهٔ ثبت یا شناسه", table: "جدول شرکت‌ها",
    none: "هنوز شرکتی ثبت نشده است.", columns: ["شرکت", "محل ثبت", "وضعیت شرکت", "احراز شرکت", "اپراتور", "زمان ثبت"],
  },
};
type Asked = { tab: PartyTab; view: PartyView };
const fa = (value: number) => value.toLocaleString("fa-IR");

/** A state with its mark, or quiet words for a state that asks nothing of anyone. */
function State(props: { labels: Record<string, string>; value: string }) {
  const text = adminLabel(props.labels, props.value);
  const tone = STATUS_TONES[props.value];
  return tone ? <Status tone={tone}>{text}</Status> : <span className={styles.quiet}>{text}</span>;
}

const MARKS = {
  person: "M12 11.5a3.75 3.75 0 1 0 0-7.5 3.75 3.75 0 0 0 0 7.5ZM4.75 20a7.25 7.25 0 0 1 14.5 0",
  operator: "M8.5 11a3.25 3.25 0 1 0 0-6.5 3.25 3.25 0 0 0 0 6.5ZM2.75 19.5a5.75 5.75 0 0 1 9.25-4.55M14.5 19.5v-8h6.75v8M13.25 19.5h9M17 14.25h1.75M17 16.75h1.75",
  foreigner: "M8.5 11a3.25 3.25 0 1 0 0-6.5 3.25 3.25 0 0 0 0 6.5ZM2.75 19.5a5.75 5.75 0 0 1 8.5-5.05M17.25 20.25a4.25 4.25 0 1 0 0-8.5 4.25 4.25 0 0 0 0 8.5ZM13 16h8.5M17.25 11.75c-2.3 2.6-2.3 5.9 0 8.5 2.3-2.6 2.3-5.9 0-8.5",
  company: "M5 20V4.5h9V20M14 9.5h5V20M3.5 20h17M8 8h3M8 11.5h3M8 15h3",
  foreignCompany: "M4 20V4.5h8V9M2.75 20H10M7 8h2M7 11.5h2M16.25 20.25a5 5 0 1 0 0-10 5 5 0 0 0 0 10ZM11.25 15.25h10M16.25 10.25c-2.7 3-2.7 7 0 10 2.7-3 2.7-7 0-10",
} as const;
type Mark = keyof typeof MARKS;
const ACCOUNT_MARKS: Record<string, Mark> = { non_iranian_individual: "foreigner", legal_entity_operator: "operator" };

/** Who the record is about: its kind as a mark, its name as the link of the whole row, and one quieter line. */
function Lead(props: { mark: Mark; href: string; name: ReactNode; nameless?: boolean; children: ReactNode }) {
  return (
    <td role="cell">
      <span className={styles.mark}>
        <svg viewBox="0 0 24 24" width={22} height={22} aria-hidden="true" focusable="false"><path d={MARKS[props.mark]} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </span>
      <div className={styles.who}>
        <Link className={styles.name} href={props.href}>{props.name}</Link>
        {props.nameless ? <>{" "}<span className={styles.quietTag}>بدون نام</span></> : null}
        <span className={styles.sub}>{props.children}</span>
      </div>
      <svg className={styles.go} viewBox="0 0 20 20" width={18} height={18} aria-hidden="true" focusable="false"><path d="m12 5-5 5 5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </td>
  );
}

/** One fact of a record. A phone shows only what tells one record from another; the record itself holds the rest. */
function Cell(props: { onPhone?: boolean; phoneLabel?: string; children: ReactNode }) {
  return (
    <td role="cell" data-wide={!props.onPhone || undefined}>
      {props.phoneLabel ? <span className={styles.phoneLabel}>{props.phoneLabel}</span> : null}
      {props.children}
    </td>
  );
}

function UserCells({ row }: { row: UserRow }) {
  const note = accountNote(row);
  const kind = adminLabel(ACCOUNT_CATEGORY_LABELS, row.accountCategory);
  const email = <bdi dir="ltr">{row.emailMasked}</bdi>;
  return (
    <>
      {/* Without a name the email is what tells one account from another, so it leads. */}
      <Lead mark={ACCOUNT_MARKS[row.accountCategory] ?? "person"} href={`/identity/parties/users/${row.userAccountId}`} name={row.displayName ? <bdi>{row.displayName}</bdi> : email} nameless={!row.displayName}>
        <span className={styles.phoneOnly}>{kind}</span>
        {row.displayName ? <span>{email}</span> : null}
        {row.emailVerified ? null : <b>ایمیل تأیید نشده</b>}
      </Lead>
      <Cell>{kind}</Cell>
      <Cell onPhone>
        <State labels={ACCOUNT_STATUS_LABELS} value={row.status} />
        {note ? <span className={styles.sub}>{note}</span> : null}
      </Cell>
      <Cell onPhone phoneLabel="احراز:"><State labels={KYC_CASE_STATUS_FILTER_LABELS} value={row.kycCaseStatus} /></Cell>
      <Cell><time className={styles.quiet} dateTime={row.createdAt}>{formatAdminDateTime(row.createdAt)}</time></Cell>
    </>
  );
}

function OrgCells({ row }: { row: OrgRow }) {
  const place = row.isForeign ? <bdi>{countryName(row.countryOfIncorporation)}</bdi> : "ایران";
  return (
    <>
      <Lead mark={row.isForeign ? "foreignCompany" : "company"} href={`/identity/parties/organizations/${row.organizationId}`} name={<bdi>{row.legalName}</bdi>}>
        <span className={styles.phoneOnly}>{place}</span>
        <span>شمارهٔ ثبت: <bdi>{row.registrationNumber || "ثبت نشده"}</bdi></span>
      </Lead>
      <Cell>{place}</Cell>
      <Cell onPhone><State labels={ORGANIZATION_STATUS_LABELS} value={row.status} /></Cell>
      <Cell onPhone phoneLabel="احراز:"><State labels={ORGANIZATION_STATUS_LABELS} value={row.kybStatus} /></Cell>
      <Cell>{row.registeringOperatorEmailMasked ? <bdi dir="ltr">{row.registeringOperatorEmailMasked}</bdi> : <span className={styles.quiet}>{row.registeringOperatorId ? "ایمیل ثبت نشده" : "ثبت نشده"}</span>}</Cell>
      <Cell><time className={styles.quiet} dateTime={row.createdAt}>{formatAdminDateTime(row.createdAt)}</time></Cell>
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

  const canUsers = permissions.includes("identity:users:view");
  const canOrgs = permissions.includes("identity:organizations:view");
  // Only permitted views are tabs; the URL may select one of them and nothing else.
  const partyTabs = useMemo(
    () => (["users", "organizations"] as const).filter((id) => (id === "users" ? canUsers : canOrgs)),
    [canUsers, canOrgs],
  );
  const [tab] = usePageTab<PartyTab>(partyTabs, partyTabs[0] ?? "users");
  /**
   * What was chosen last, while its address is still on the way. The page follows it at once, so a search and its return
   * to the first page are one request, and a second quick choice adds to the first instead of undoing it.
   */
  const [pending, setPending] = useState<Asked | null>(null);
  const asked = useRef<Asked | null>(null);
  const view = pending?.tab === tab ? pending.view : readPartyView(router.query, tab);
  const latestView = () => (asked.current?.tab === tab ? asked.current.view : view);
  // The two lists do not share their search, however the other one was opened: by its tab, a link or Back.
  const [searchedTab, setSearchedTab] = useState(tab);
  if (searchedTab !== tab) {
    setSearchedTab(tab);
    clearSearch();
  }
  const words = WORDS[tab];
  const applied = PARTY_FILTERS[tab].filter(({ key }) => view.chosen[key]);
  const narrowed = applied.length > 0 || search !== "";

  /** Another choice in the same list replaces the address; Back then leaves the list instead of undoing a filter. */
  function show(next: Partial<PartyView>) {
    const wanted: Asked = { tab, view: { ...latestView(), page: 1, ...next } };
    asked.current = wanted;
    setPending(wanted);
    const query = { ...(tab === partyTabs[0] ? {} : { tab }), ...partyViewQuery(wanted.view) };
    void Router.replace({ pathname: Router.pathname, query }, undefined, { shallow: true, scroll: false }).finally(() => {
      if (asked.current === wanted) asked.current = null;
      setPending((now) => (now === wanted ? null : now));
    });
  }
  function choose(key: string, value: string) {
    const chosen = { ...latestView().chosen };
    if (value) chosen[key] = value;
    else delete chosen[key];
    show({ chosen });
  }
  function clearSearch() {
    setTyped("");
    setSearch("");
  }
  /** Taking a choice back removes its own button, so the count beside it takes the focus. */
  const count = useRef<HTMLParagraphElement>(null);
  function takeBack(change: () => void) {
    change();
    count.current?.focus();
  }
  function changeTab(next: PartyTab) {
    if (next === tab) return;
    // The two lists do not share their states, so a filter never follows unseen.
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
      setListed({ tab, url, items: body.items, total: Number(body.total) || 0 } as Listed);
    } catch {
      if (request.signal.aborted) return;
      setError("دریافت فهرست ممکن نشد. چند لحظه دیگر دوباره تلاش کنید.");
      setListed(null);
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
    if (latestView().page > 1) show({});
  }

  /** The last answer stays in sight, dimmed and closed, until the next one: only the rows, never a word about them. */
  const kept = listed?.tab === tab ? listed : null;
  const list = kept?.url === url ? kept : null;
  const waiting = !list && !error;
  const first = (view.page - 1) * view.size;
  return (
    <>
      <Head>
        <title>کاربران و شرکت‌ها · همسو ادمین</title>
      </Head>
      <AdminShell title="کاربران و شرکت‌ها">
        {denied ? <StatusBanner tone="error">مجوز مشاهده این بخش موجود نیست.</StatusBanner> : (
          <div className={styles.folder}>
            {partyTabs.length > 1 ? (
              <Tabs items={partyTabs.map((id) => ({ id, label: WORDS[id].tab }))} value={tab} onChange={changeTab} label="فهرست" idBase="parties" />
            ) : null}
            <TabPanel idBase="parties" id={tab} active className={styles.page}>
              <section aria-label={`فهرست ${words.tab}`} aria-busy={waiting}>
                <div className={styles.tools}>
                  <form className={styles.search} role="search" onSubmit={onSearch} noValidate>
                    <TextInput label={words.search} hideLabel placeholder={words.hint} value={typed} onChange={(event) => setTyped(event.target.value)} dir={typed ? "auto" : "rtl"} />
                    <button type="submit" className={styles.searchGo} aria-label="جست‌وجو">
                      <svg viewBox="0 0 20 20" width={18} height={18} aria-hidden="true" focusable="false"><path d="M8.75 14.5a5.75 5.75 0 1 0 0-11.5 5.75 5.75 0 0 0 0 11.5ZM13 13l4 4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
                    </button>
                  </form>
                  <button type="button" className={styles.toggle} aria-expanded={filtersOpen} aria-controls="party-filters" onClick={() => setFiltersOpen((open) => !open)}>
                    {applied.length ? `فیلترها (${fa(applied.length)} فعال)` : "فیلترها"}
                  </button>
                  <div id="party-filters" className={styles.filters} data-open={filtersOpen}>
                    {PARTY_FILTERS[tab].map(({ key, label, options }) => (
                      <div key={`${tab}-${key}`} className={styles.filter} data-on={Boolean(view.chosen[key]) || undefined}>
                        <SelectInput label={label} value={view.chosen[key] ?? ""} onChange={(event) => choose(key, event.target.value)}>
                          {/* The closed control names itself, so that five of them fit in one line without titles above. */}
                          <option value="">{label}</option>
                          {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
                        </SelectInput>
                      </div>
                    ))}
                  </div>
                </div>

                <div className={styles.summary} data-empty={(Boolean(error) && !narrowed) || undefined}>
                  <p role="status" ref={count} tabIndex={-1}>
                    {list ? <><b>{fa(list.total)} {words.one}</b>{narrowed ? " با این انتخاب" : ""}{list.total > 1 ? <>{" "}<span className={styles.order}>تازه‌ترین ثبت اول</span></> : null}</> : waiting ? "در حال بارگذاری…" : null}
                  </p>
                  {narrowed ? (
                    <div className={styles.applied} role="group" aria-label="انتخاب‌های فعال">
                      {search ? <Chip label="جست‌وجو" value={search} onRemove={() => takeBack(() => { clearSearch(); if (latestView().page > 1) show({}); })} /> : null}
                      {applied.map(({ key, label, options }) => (
                        <Chip key={key} label={label} value={options.find(([value]) => value === view.chosen[key])?.[1] ?? ""} onRemove={() => takeBack(() => choose(key, ""))} />
                      ))}
                      <Button variant="ghost" onClick={() => takeBack(() => { clearSearch(); show({ chosen: {} }); })}>پاک کردن همه</Button>
                    </div>
                  ) : null}
                </div>

                {error ? (
                  <div className={styles.message}>
                    <StatusBanner tone="error">{error}</StatusBanner>
                    <Button variant="secondary" onClick={() => void load()}>تلاش مجدد</Button>
                  </div>
                ) : !kept || (waiting && kept.items.length === 0) ? null : list?.items.length === 0 ? (
                  <div className={styles.message}>
                    {list.total > 0 ? (
                      <>
                        <p>این صفحه از فهرست دیگر موردی ندارد.</p>
                        <Button variant="secondary" onClick={() => show({})}>رفتن به صفحهٔ اول</Button>
                      </>
                    ) : <p>{narrowed ? "موردی با این جست‌وجو و فیلترها نیست. یکی از انتخاب‌های بالا را بردارید." : words.none}</p>}
                  </div>
                ) : (
                  <div className={styles.wrap} data-stale={waiting || undefined} inert={waiting} role="region" aria-label={words.table} tabIndex={0}>
                    <table className={styles.table} role="table">
                      <thead role="rowgroup">
                        <tr role="row">{words.columns.map((title) => <th role="columnheader" scope="col" key={title}>{title}</th>)}</tr>
                      </thead>
                      <tbody role="rowgroup">
                        {kept.tab === "users"
                          ? kept.items.map((row) => <tr role="row" key={row.userAccountId} className={styles.row}><UserCells row={row} /></tr>)
                          : kept.items.map((row) => <tr role="row" key={row.organizationId} className={styles.row}><OrgCells row={row} /></tr>)}
                      </tbody>
                    </table>
                  </div>
                )}

                {kept && kept.items.length > 0 && kept.total > PARTIES_ALLOWED_LIMITS[0] ? (
                  <div className={styles.foot}>
                    <span>{list ? `${fa(first + 1)} تا ${fa(first + list.items.length)} از ${fa(list.total)}` : "…"}</span>
                    <label>
                      تعداد در صفحه{" "}
                      <select value={view.size} onChange={(event) => show({ size: Number(event.target.value) })}>
                        {PARTIES_ALLOWED_LIMITS.map((size) => <option key={size} value={size}>{fa(size)}</option>)}
                      </select>
                    </label>
                    <div className={styles.pages}>
                      <Turn to={list && view.page > 1 ? () => show({ page: view.page - 1 }) : null}>قبلی</Turn>
                      <Turn to={list && first + view.size < list.total ? () => show({ page: view.page + 1 }) : null}>بعدی</Turn>
                    </div>
                  </div>
                ) : null}
              </section>
            </TabPanel>
          </div>
        )}
      </AdminShell>
    </>
  );
}

/** The way to another page of the list, or null when closed. It keeps the focus of the keyboard then, which `disabled` would not. */
function Turn(props: { to: (() => void) | null; children: ReactNode }) {
  return <Button variant="secondary" aria-disabled={!props.to} onClick={props.to ?? undefined}>{props.children}</Button>;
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
