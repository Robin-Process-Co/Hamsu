import Head from "next/head";
import { useRouter } from "next/router";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { AdminShell } from "../../components/AdminShell";
import styles from "../../components/audit/audit.module.css";
import collection from "../../components/ui/Collection.module.css";
import { Button } from "../../components/ui/Button";
import { SelectInput, TextInput } from "../../components/ui/Field";
import filters from "../../components/ui/FilterBar.module.css";
import records from "../../components/ui/Records.module.css";
import { Status } from "../../components/ui/Status";
import { StatusBanner } from "../../components/ui/StatusBanner";
import { leaveForSession } from "../../lib/admin-command";
import { formatAdminDateTime } from "../../lib/admin-date";
import { adminLabel } from "../../lib/admin-labels";
import { parseTabParam } from "../../lib/admin-tabs";
import {
  AUDIT_NOBODY_LABELS, AUDIT_RANGES, AUDIT_SECTIONS, AUDIT_STATUS_LABELS, AUDIT_STATUS_TONES, AUDIT_TARGET_LABELS, auditActionLabel, type AuditRange,
} from "../../lib/audit-labels";

type Item = { id: string; at: string; actorId: string; action: string; status: string; target: string | null };
type Page = { items: Item[]; nextCursor: string | null; actors: Record<string, string> };

const RANGES: readonly AuditRange[] = ["1", "7", "30", "all"];
const SECTIONS: readonly string[] = ["", ...Object.keys(AUDIT_SECTIONS)];
const STATUSES: readonly string[] = ["", ...Object.keys(AUDIT_STATUS_LABELS)];
const NO_FILTERS = { range: "7" as AuditRange, section: "", status: "" };
/** Ten records keep a phone page to a few screens. */
const PAGE_SIZE = "10";

/** Breaks only between the date and the time. */
function When({ at }: { at: string }) {
  const [date, ...time] = formatAdminDateTime(at, { seconds: true }).split(" ساعت ");
  return (
    <>
      <span className={styles.together}>{date}</span>
      {time.length ? <> <span className={styles.together}>ساعت {time.join(" ")}</span></> : null}
    </>
  );
}

export default function AuditSearchPage() {
  const router = useRouter();
  // The three choices stand in the address, so a refresh keeps them. The text searched for never does.
  const range = parseTabParam(router.query.range, RANGES, NO_FILTERS.range);
  const section = parseTabParam(router.query.section, SECTIONS, NO_FILTERS.section);
  const status = parseTabParam(router.query.status, STATUSES, NO_FILTERS.status);
  const [text, setText] = useState("");
  const [typed, setTyped] = useState("");
  /** The pages passed so far belong to one search: another one starts from the newest record. */
  const search = JSON.stringify([range, section, status, text]);
  const [passed, setPassed] = useState<{ search: string; cursors: string[] }>({ search, cursors: [] });
  // Also when the address changes by Back or Forward: the pages of the search before are dropped, not kept.
  if (passed.search !== search) setPassed({ search, cursors: [] });
  const cursors = passed.search === search ? passed.cursors : [];
  const cursor = cursors[cursors.length - 1];
  const setCursors = (next: string[]) => setPassed({ search, cursors: next });
  const [page, setPage] = useState<Page | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  /** Only the newest request may fill the table. */
  const latest = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    latest.current?.abort();
    const request = new AbortController();
    latest.current = request;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/audit/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ limit: PAGE_SIZE, range, section, status, q: text, cursor }),
        signal: request.signal,
      });
      const body = await res.json().catch(() => null);
      if (request.signal.aborted) return;
      if (res.status === 401) {
        leaveForSession();
        window.location.assign("/login");
        return;
      }
      if (res.status === 403) {
        setDenied(true);
        return;
      }
      if (!res.ok || !body) {
        setPage(null);
        setError("خواندن سوابق ممکن نشد. چند لحظه دیگر دوباره تلاش کنید.");
        return;
      }
      setPage(body as Page);
    } catch {
      if (request.signal.aborted) return;
      setPage(null);
      setError("ارتباط با سرور برقرار نشد. دوباره تلاش کنید.");
    } finally {
      if (latest.current === request) setLoading(false);
    }
  }, [range, section, status, text, cursor]);

  useEffect(() => {
    if (!router.isReady) return undefined;
    void load();
    return () => latest.current?.abort();
  }, [load, router.isReady]);

  function apply(change: Partial<typeof NO_FILTERS>) {
    setCursors([]);
    const next = { range, section, status, ...change };
    const query = Object.fromEntries((["range", "section", "status"] as const).filter((name) => next[name] !== NO_FILTERS[name]).map((name) => [name, next[name]]));
    void router.replace({ pathname: router.pathname, query }, undefined, { shallow: true, scroll: false });
  }
  function onSearch(event: FormEvent) {
    event.preventDefault();
    const next = typed.trim();
    if (next === text && cursors.length === 0) return void load();
    setCursors([]);
    setText(next);
    return undefined;
  }
  function clear() {
    setTyped("");
    setText("");
    apply(NO_FILTERS);
  }
  const filtered = Boolean(section || status || text || range !== NO_FILTERS.range);
  /** Nothing found with a filter: the way back to the usual list is the one action offered. */
  const emptyByFilter = filtered && !loading && !error && page?.items.length === 0;

  return (
    <>
      <Head>
        <title>سوابق ممیزی · همسو ادمین</title>
      </Head>
      <AdminShell
        title="سوابق ممیزی"
        support="کارهایی که در پنل مدیریت ثبت شده‌اند. سوابق برنامهٔ اصلی و سرویس‌ها، مانند ورود کاربران و رسیدگی به تیکت‌ها، هنوز در این صفحه نیست."
      >
        {denied ? <StatusBanner tone="error">مجوز دیدن سوابق ممیزی برای حساب شما ثبت نشده است.</StatusBanner> : (
          <div className={collection.tabPanel}>
            <div className={filters.bar}>
              <fieldset className={filters.choices}>
                <legend className="visually-hidden">بازهٔ زمانی</legend>
                {RANGES.map((id) => (
                  <label key={id} className={filters.choice}>
                    <input type="radio" name="audit-range" checked={range === id} onChange={() => apply({ range: id })} />
                    <span>{AUDIT_RANGES[id]}</span>
                  </label>
                ))}
              </fieldset>
              <form className={filters.search} onSubmit={onSearch} noValidate>
                <TextInput
                  label="نام کاربری مدیر یا شناسهٔ کامل"
                  hideLabel
                  placeholder="نام کاربری مدیر یا شناسهٔ کامل"
                  value={typed}
                  maxLength={200}
                  onChange={(event) => setTyped(event.target.value)}
                  dir="auto"
                />
                <Button type="submit" variant="secondary">پیدا کردن</Button>
              </form>
            </div>
            <div className={filters.selects}>
              <SelectInput label="نوع کار" value={section} onChange={(event) => apply({ section: event.target.value })}>
                <option value="">همه</option>
                {Object.entries(AUDIT_SECTIONS).map(([id, group]) => <option key={id} value={id}>{group.label}</option>)}
              </SelectInput>
              <SelectInput label="نتیجه" value={status} onChange={(event) => apply({ status: event.target.value })}>
                <option value="">همه</option>
                {Object.entries(AUDIT_STATUS_LABELS).map(([id, text]) => <option key={id} value={id}>{text}</option>)}
              </SelectInput>
            </div>
            {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
            {loading ? <p role="status">در حال بارگذاری…</p> : null}
            {!loading && page && page.items.length === 0 ? (
              <div className={filters.empty}>
                <p>در این بازه و با این فیلترها کاری در پنل مدیریت ثبت نشده است.</p>
                {filtered ? <Button variant="secondary" onClick={clear}>برگشت به ۷ روز گذشته، بدون فیلتر</Button> : null}
              </div>
            ) : null}
            {!loading && page && page.items.length > 0 ? (
              <div className={records.wrap} role="region" aria-label="جدول سوابق ممیزی" tabIndex={0}>
                <table className={records.table} role="table">
                  <thead role="rowgroup">
                    <tr role="row">
                      {["کار", "نتیجه", "مدیر", "مورد", "زمان"].map((title) => <th role="columnheader" scope="col" key={title}>{title}</th>)}
                    </tr>
                  </thead>
                  <tbody role="rowgroup">
                    {page.items.map((row) => {
                      const label = auditActionLabel(row.action);
                      const nobody = AUDIT_NOBODY_LABELS[row.actorId];
                      return (
                        <tr role="row" key={row.id} className={records.row}>
                          <td role="cell">
                            <span className={records.title}>{label ?? "کار بدون نام"}</span>
                            {label ? null : <span className={records.sub}><bdi dir="ltr" className={styles.code}>{row.action}</bdi></span>}
                          </td>
                          <td role="cell"><Status tone={AUDIT_STATUS_TONES[row.status] ?? "unsure"}>{adminLabel(AUDIT_STATUS_LABELS, row.status)}</Status></td>
                          <td role="cell">
                            <span className={records.phoneLabel}>مدیر: </span>
                            {nobody ?? <bdi dir="ltr" className={styles.code}>{page.actors[row.actorId] ?? row.actorId}</bdi>}
                          </td>
                          <td role="cell">
                            <span className={records.phoneLabel}>مورد: </span>
                            {row.target && AUDIT_TARGET_LABELS[row.target] ? AUDIT_TARGET_LABELS[row.target] : row.target ? <bdi dir="ltr" className={styles.code}>{row.target}</bdi> : "—"}
                          </td>
                          <td role="cell" className={styles.when}><span className={records.phoneLabel}>زمان: </span><When at={row.at} /></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : null}
            <div className={filters.foot}>
              {emptyByFilter ? null : (
                <Button variant="secondary" disabled={loading} onClick={() => (cursors.length ? setCursors([]) : void load())}>
                  {error ? "تلاش دوباره" : "تازه‌ترین سوابق"}
                </Button>
              )}
              {cursors.length > 0 || page?.nextCursor ? (
                <div className={filters.pages}>
                  <Button variant="secondary" disabled={cursors.length === 0 || loading} onClick={() => setCursors(cursors.slice(0, -1))}>قبلی</Button>
                  <Button
                    variant="secondary"
                    disabled={!page?.nextCursor || loading}
                    onClick={() => page?.nextCursor && setCursors([...cursors, page.nextCursor])}
                  >
                    بعدی
                  </Button>
                </div>
              ) : null}
            </div>
          </div>
        )}
      </AdminShell>
    </>
  );
}
