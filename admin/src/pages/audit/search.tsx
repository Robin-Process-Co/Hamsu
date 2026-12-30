import Head from "next/head";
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
import {
  AUDIT_NOBODY_LABELS, AUDIT_RANGES, AUDIT_SECTIONS, AUDIT_STATUS_LABELS, AUDIT_STATUS_TONES, AUDIT_TARGET_LABELS, auditActionLabel, type AuditRange,
} from "../../lib/audit-labels";

type Item = { id: string; at: string; actorId: string; action: string; status: string; target: string | null };
type Page = { items: Item[]; nextCursor: string | null; actors: Record<string, string> };

const RANGES: readonly AuditRange[] = ["1", "7", "30", "all"];
const NO_FILTERS = { range: "7" as AuditRange, section: "", status: "", q: "" };
/** Ten records keep a phone page to a few screens. */
const PAGE_SIZE = "10";

export default function AuditSearchPage() {
  const [applied, setApplied] = useState(NO_FILTERS);
  const [typed, setTyped] = useState("");
  const [cursors, setCursors] = useState<string[]>([]);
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
    const params = new URLSearchParams({ limit: PAGE_SIZE, range: applied.range });
    for (const name of ["section", "status", "q"] as const) if (applied[name]) params.set(name, applied[name]);
    const cursor = cursors[cursors.length - 1];
    if (cursor) params.set("cursor", cursor);
    try {
      const res = await fetch(`/api/audit/search?${params}`, { signal: request.signal });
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
  }, [applied, cursors]);

  useEffect(() => {
    void load();
    return () => latest.current?.abort();
  }, [load]);

  /** Another filter starts from the newest record. */
  function apply(change: Partial<typeof NO_FILTERS>) {
    setCursors([]);
    setApplied((current) => ({ ...current, ...change }));
  }
  function onSearch(event: FormEvent) {
    event.preventDefault();
    apply({ q: typed.trim() });
  }
  function clear() {
    setTyped("");
    apply(NO_FILTERS);
  }
  const filtered = Boolean(applied.section || applied.status || applied.q || applied.range !== NO_FILTERS.range);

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
                    <input type="radio" name="audit-range" checked={applied.range === id} onChange={() => apply({ range: id })} />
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
              <SelectInput label="نوع کار" value={applied.section} onChange={(event) => apply({ section: event.target.value })}>
                <option value="">همه</option>
                {Object.entries(AUDIT_SECTIONS).map(([id, section]) => <option key={id} value={id}>{section.label}</option>)}
              </SelectInput>
              <SelectInput label="نتیجه" value={applied.status} onChange={(event) => apply({ status: event.target.value })}>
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
                          <td role="cell" className={styles.when}><span className={records.phoneLabel}>زمان: </span>{formatAdminDateTime(row.at, { seconds: true })}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : null}
            <div className={filters.foot}>
              <Button variant="secondary" disabled={loading} onClick={() => (cursors.length ? setCursors([]) : void load())}>
                {error ? "تلاش دوباره" : "تازه‌ترین سوابق"}
              </Button>
              {cursors.length > 0 || page?.nextCursor ? (
                <div className={filters.pages}>
                  <Button variant="secondary" disabled={cursors.length === 0 || loading} onClick={() => setCursors((all) => all.slice(0, -1))}>قبلی</Button>
                  <Button
                    variant="secondary"
                    disabled={!page?.nextCursor || loading}
                    onClick={() => page?.nextCursor && setCursors((all) => [...all, page.nextCursor as string])}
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
