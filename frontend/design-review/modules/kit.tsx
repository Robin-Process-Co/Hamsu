/**
 * SYNTHETIC design-review page kit (main-menu.md §7). Not production code.
 *
 * Generic list, detail and form views for the Deferred M02–M10 destinations, built from the
 * production UI components (`Tabs`, `TextField`, `Button`, `Alert`, `StatusBadge`). Nothing here
 * calls an API or stores data; every record comes from `content.ts` and is invented.
 */
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Tabs, TabPanel } from "@/components/ui/Tabs";
import { CheckboxField, TextAreaField, TextField } from "@/components/ui/TextField";
import { EmptyState } from "@/components/dashboard/EmptyState";
import { LoadingState } from "@/components/dashboard/LoadingState";
import { StatusBadge } from "@/components/dashboard/StatusBadge";
import type { Tone } from "@/components/dashboard/dashboardModel";
import { IconArrowForward, IconChevronForward, IconDocument, IconSearch } from "@/components/icons/MaterialIcon";
import type { DataState, Lang } from "../scenarios";
import styles from "./modules.module.css";

export type Text = Record<Lang, string>;

/** Persian and Arabic-Indic digits to Latin, so search and validation accept either. */
export function toLatinDigits(value: string): string {
  return value
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}
export const L = (fa: string, en: string): Text => ({ fa, en });

/** A cell is either localized text, a number (formatted per locale) or an ISO date. */
export type Cell = Text | { num: number; unit?: Text } | { date: string } | { ltr: string };

export type Fact = { label: Text; value: Cell };

export type FieldSpec = {
  id: string;
  label: Text;
  kind: "text" | "number" | "select" | "textarea" | "date" | "file" | "checkbox";
  required?: boolean;
  ltr?: boolean;
  wide?: boolean;
  options?: Text[];
  help?: Text;
  min?: number;
  /** Validated after Persian and Arabic digits are normalized to Latin. */
  pattern?: RegExp;
  patternError?: Text;
};

export type FormSpec = { id: string; title: Text; intro?: Text; fields: FieldSpec[]; submit: Text; success: Text };

export type RowAction = { label: Text; form?: FormSpec; primary?: boolean };

export type Row = {
  id: string;
  tab: string;
  title: Text;
  cells: Record<string, Cell>;
  status: { tone: Tone; label: Text };
  facts: Fact[];
  timeline?: Array<{ date: string; text: Text }>;
  documents?: Text[];
  note?: Text;
  thread?: Array<{ own: boolean; author: Text; date: string; text: Text }>;
  actions?: RowAction[];
  unread?: boolean;
};

export type ColumnSpec = { id: string; label: Text; numeric?: boolean };

export type CollectionSpec = {
  id: string;
  title: Text;
  intro: Text;
  tabs: Array<{ id: string; label: Text }>;
  search: Text;
  /** Optional filter over one cell; the first option means "all". */
  filter?: { label: Text; column: string; options: Text[] };
  columns: ColumnSpec[];
  rows: Row[];
  create?: { label: Text; form: FormSpec };
  emptyTitle: Text;
  emptyBody: Text;
};

const UI = {
  fa: {
    back: "بازگشت به فهرست",
    open: "جزئیات",
    status: "وضعیت",
    timeline: "سابقه",
    documents: "مدارک",
    actions: "اقدام‌ها",
    loading: "در حال بارگذاری",
    errorTitle: "این بخش موقتاً در دسترس نیست",
    errorBody: "بارگذاری فهرست انجام نشد. اطلاعات حساب شما تغییری نکرده است.",
    retry: "تلاش دوباره",
    viewOnly: "فقط مشاهده",
    viewOnlyBody: "برای حساب شما این بخش فقط قابل مشاهده است. اقدام‌ها پس از برآورده شدن شرایط فعال می‌شوند.",
    noMatch: "موردی با این جستجو پیدا نشد",
    noMatchBody: "عبارت جستجو یا فیلتر را تغییر دهید.",
    required: "الزامی",
    optional: "اختیاری",
    fixErrors: "لطفاً موارد زیر را اصلاح کنید",
    fieldRequired: "این فیلد را تکمیل کنید.",
    numberMin: "مقدار باید بیشتر از صفر باشد.",
    cancel: "انصراف",
    all: "همه",
    thread: "گفتگو",
  },
  en: {
    back: "Back to list",
    open: "Details",
    status: "Status",
    timeline: "History",
    documents: "Documents",
    actions: "Actions",
    loading: "Loading",
    errorTitle: "This section is temporarily unavailable",
    errorBody: "The list could not be loaded. Nothing changed in your account.",
    retry: "Try again",
    viewOnly: "View only",
    viewOnlyBody: "This section is view-only for your account. Actions become available once the conditions are met.",
    noMatch: "Nothing matches this search",
    noMatchBody: "Change the search text or the filter.",
    required: "Required",
    optional: "Optional",
    fixErrors: "Please correct the following",
    fieldRequired: "Complete this field.",
    numberMin: "The value must be greater than zero.",
    cancel: "Cancel",
    all: "All",
    thread: "Conversation",
  },
} as const;

export function ui(lang: Lang) {
  return UI[lang];
}

/** An invoice number: left to right in both languages, and never broken at its hyphens. */
function InvoiceNumber({ value }: { value: string }) {
  return <bdi dir="ltr" className={`${styles.ltr} ${styles.invoiceNumber}`}>{value}</bdi>;
}

/** A title whose invoice number, if any, is shown as one. */
function titleOf(text: string): ReactNode {
  return text.split(/\u2066?(INV-\d{4}-\d+)\u2069?/).map((part, i) => (i % 2 ? <InvoiceNumber key={i} value={part} /> : part));
}

export function formatCell(cell: Cell, lang: Lang): ReactNode {
  if ("num" in cell) {
    const n = new Intl.NumberFormat(lang === "fa" ? "fa-IR" : "en-US").format(cell.num);
    return cell.unit ? `${n} ${cell.unit[lang]}` : n;
  }
  if ("date" in cell) return formatDate(cell.date, lang);
  if ("ltr" in cell) return cell.ltr.startsWith("INV-") ? <InvoiceNumber value={cell.ltr} /> : <bdi dir="ltr" className={styles.ltr}>{cell.ltr}</bdi>;
  return cell[lang];
}

/** Timestamps show date and time; a calendar date (`YYYY-MM-DD`) shows the date only. */
export function formatDate(iso: string, lang: Lang): string {
  const dayOnly = /^\d{4}-\d{2}-\d{2}$/.test(iso);
  return new Intl.DateTimeFormat(lang === "fa" ? "fa-IR-u-ca-persian" : "en-GB", {
    dateStyle: "medium",
    ...(dayOnly ? { timeZone: "UTC" } : { timeStyle: "short", timeZone: "Asia/Tehran" }),
  }).format(new Date(dayOnly ? `${iso}T00:00:00Z` : iso));
}

function cellText(cell: Cell | undefined, lang: Lang): string {
  if (!cell) return "";
  if ("num" in cell) return String(cell.num);
  if ("date" in cell) return cell.date;
  if ("ltr" in cell) return cell.ltr;
  return cell[lang];
}

export function PageHeader({ title, intro, action }: { title: ReactNode; intro?: string; action?: ReactNode }) {
  return (
    <header className={styles.header}>
      <div className={styles.headerCopy}>
        <h2 className={styles.title}>{title}</h2>
        {intro ? <p className={styles.intro}>{intro}</p> : null}
      </div>
      {action}
    </header>
  );
}

/** Shared loading / failure / view-only framing for every review page. */
export function StateFrame({ lang, data, readOnly, onRetry, children }: { lang: Lang; data: DataState; readOnly: boolean; onRetry: () => void; children: ReactNode }) {
  const c = ui(lang);
  if (data === "loading") return <div className={styles.card}><LoadingState label={c.loading} lines={5} /></div>;
  if (data === "partial") {
    return (
      <Alert tone="error" title={c.errorTitle}>
        <p>{c.errorBody}</p>
        <Button type="button" variant="tertiary" onClick={onRetry}>{c.retry}</Button>
      </Alert>
    );
  }
  return (
    <>
      {readOnly ? <Alert tone="info" title={c.viewOnly}><p>{c.viewOnlyBody}</p></Alert> : null}
      {children}
    </>
  );
}

/** Tabbed, filterable list with an in-place detail view and forms. */
export function CollectionPage({ spec, lang, data, readOnly, onRetry }: { spec: CollectionSpec; lang: Lang; data: DataState; readOnly: boolean; onRetry: () => void }) {
  const c = ui(lang);
  const [tab, setTab] = useState(spec.tabs[0]?.id ?? "");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const [form, setForm] = useState<FormSpec | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const rows = data === "empty" ? [] : spec.rows;
  const visible = useMemo(() => {
    const q = toLatinDigits(query.trim()).toLowerCase();
    return rows.filter((row) => {
      if (spec.tabs.length > 1 && row.tab !== tab && tab !== "all") return false;
      if (spec.filter && filter > 0 && cellText(row.cells[spec.filter.column], lang) !== spec.filter.options[filter][lang]) return false;
      if (!q) return true;
      return [row.id, row.title[lang], ...Object.values(row.cells).map((cell) => cellText(cell, lang))].some((v) => toLatinDigits(v).toLowerCase().includes(q));
    });
  }, [rows, tab, query, filter, spec, lang]);

  const open = openId ? spec.rows.find((r) => r.id === openId) ?? null : null;
  const count = (id: string) => new Intl.NumberFormat(lang === "fa" ? "fa-IR" : "en-US").format(rows.filter((r) => id === "all" || r.tab === id).length);

  if (form) {
    return (
      <div className={styles.page}>
        <ReviewForm
          spec={form}
          lang={lang}
          onCancel={() => setForm(null)}
          onDone={() => {
            setDone(form.success[lang]);
            setForm(null);
          }}
        />
      </div>
    );
  }

  if (open) {
    return (
      <div className={styles.page}>
        <button type="button" className={styles.back} onClick={() => setOpenId(null)}>
          <IconArrowForward decorative className={styles.backIcon} />
          <span>{c.back}</span>
        </button>
        {done ? <Alert tone="success"><p>{done}</p></Alert> : null}
        <DetailView row={open} lang={lang} readOnly={readOnly} onAction={(a) => a.form && setForm(a.form)} />
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <PageHeader
        title={spec.title[lang]}
        intro={spec.intro[lang]}
        action={spec.create && !readOnly && data !== "loading" ? (
          <Button type="button" onClick={() => { setDone(null); setForm(spec.create!.form); }}>{spec.create.label[lang]}</Button>
        ) : null}
      />
      {done ? <Alert tone="success"><p>{done}</p></Alert> : null}
      <StateFrame lang={lang} data={data} readOnly={readOnly} onRetry={onRetry}>
        <section className={styles.card} aria-label={spec.title[lang]}>
          {spec.tabs.length > 1 ? (
            <Tabs
              idBase={`${spec.id}-tabs`}
              label={spec.title[lang]}
              value={tab}
              onChange={(id) => setTab(id)}
              items={spec.tabs.map((t) => ({ id: t.id, label: t.label[lang], count: count(t.id) }))}
            />
          ) : null}
          <TabPanel idBase={`${spec.id}-tabs`} id={tab} active>
            <div className={styles.page}>
              <div className={styles.filters}>
                <TextField
                  id={`${spec.id}-search`}
                  type="search"
                  label={spec.search[lang]}
                  value={query}
                  dir="auto"
                  onChange={(e) => setQuery(e.target.value)}
                />
                {spec.filter ? (
                  <label className={styles.select}>
                    <span>{spec.filter.label[lang]}</span>
                    <select value={filter} onChange={(e) => setFilter(Number(e.target.value))}>
                      {spec.filter.options.map((o, i) => <option key={i} value={i}>{o[lang]}</option>)}
                    </select>
                  </label>
                ) : null}
              </div>
              {visible.length === 0 ? (
                rows.length === 0 ? (
                  <EmptyState title={spec.emptyTitle[lang]} body={spec.emptyBody[lang]} />
                ) : (
                  <EmptyState title={c.noMatch} body={c.noMatchBody} icon={<IconSearch decorative />} />
                )
              ) : (
                <RowList spec={spec} rows={visible} lang={lang} onOpen={(id) => { setDone(null); setOpenId(id); }} />
              )}
            </div>
          </TabPanel>
        </section>
      </StateFrame>
    </div>
  );
}

function RowList({ spec, rows, lang, onOpen }: { spec: CollectionSpec; rows: Row[]; lang: Lang; onOpen: (id: string) => void }) {
  const c = ui(lang);
  return (
    <>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              {spec.columns.map((col) => <th key={col.id} scope="col">{col.label[lang]}</th>)}
              <th scope="col">{c.status}</th>
              <th scope="col"><span className="visually-hidden">{c.open}</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className={row.unread ? styles.unread : undefined}>
                {spec.columns.map((col, i) => (
                  <td key={col.id} className={col.numeric ? styles.numeric : undefined}>
                    {i === 0 && row.unread ? <span className={styles.dot} aria-hidden="true" /> : null}
                    {formatCell(row.cells[col.id] ?? row.title, lang)}
                  </td>
                ))}
                <td><StatusBadge tone={row.status.tone} label={row.status.label[lang]} /></td>
                <td>
                  <button type="button" className={styles.rowButton} onClick={() => onOpen(row.id)} aria-label={`${c.open}: ${row.title[lang]}`}>
                    <span>{c.open}</span>
                    <IconChevronForward decorative className="hamsu-directional" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className={styles.cards}>
        {rows.map((row) => (
          <li key={row.id}>
            <div className={styles.cardHead}>
              <p className={`${styles.cardTitle} ${row.unread ? styles.unread : ""}`}>{titleOf(row.title[lang])}</p>
              <StatusBadge tone={row.status.tone} label={row.status.label[lang]} />
            </div>
            <dl className={styles.cardFacts}>
              {spec.columns.slice(1, 5).map((col) => (
                <div key={col.id}>
                  <dt>{col.label[lang]}</dt>
                  <dd>{row.cells[col.id] ? formatCell(row.cells[col.id], lang) : "—"}</dd>
                </div>
              ))}
            </dl>
            <button type="button" className={styles.rowButton} onClick={() => onOpen(row.id)} aria-label={`${c.open}: ${row.title[lang]}`}>
              <span>{c.open}</span>
              <IconChevronForward decorative className="hamsu-directional" />
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

export function DetailView({ row, lang, readOnly, onAction }: { row: Row; lang: Lang; readOnly: boolean; onAction: (a: RowAction) => void }) {
  const c = ui(lang);
  const actions = readOnly ? [] : row.actions ?? [];
  return (
    <div className={styles.page}>
      <PageHeader
        title={titleOf(row.title[lang])}
        intro={row.note?.[lang]}
        action={<StatusBadge tone={row.status.tone} label={row.status.label[lang]} />}
      />
      <div className={styles.detailGrid}>
        <div className={styles.page}>
          <section className={styles.card}>
            <dl className={styles.facts}>
              {row.facts.map((f, i) => (
                <div key={i}>
                  <dt>{f.label[lang]}</dt>
                  <dd>{formatCell(f.value, lang)}</dd>
                </div>
              ))}
            </dl>
            {actions.length > 0 ? (
              <div className={styles.actions} aria-label={c.actions}>
                {actions.map((a, i) => (
                  <Button key={i} type="button" variant={a.primary ? "primary" : "secondary"} onClick={() => onAction(a)}>{a.label[lang]}</Button>
                ))}
              </div>
            ) : null}
          </section>
          {row.thread ? (
            <section className={styles.card} aria-label={c.thread}>
              <h2 className={styles.sectionTitle}>{c.thread}</h2>
              <ol className={styles.thread}>
                {row.thread.map((m, i) => (
                  <li key={i} className={`${styles.message} ${m.own ? styles.messageOwn : ""}`}>
                    <span className={styles.messageMeta}>{m.author[lang]} · {formatDate(m.date, lang)}</span>
                    <span>{m.text[lang]}</span>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
        </div>
        <div className={styles.page}>
          {row.timeline ? (
            <section className={styles.card}>
              <h2 className={styles.sectionTitle}>{c.timeline}</h2>
              <ol className={styles.timeline}>
                {row.timeline.map((e, i) => (
                  <li key={i}>
                    <time dateTime={e.date}>{formatDate(e.date, lang)}</time>
                    <span>{e.text[lang]}</span>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
          {row.documents ? (
            <section className={styles.card}>
              <h2 className={styles.sectionTitle}>{c.documents}</h2>
              <ul className={styles.docs}>
                {row.documents.map((d, i) => (
                  <li key={i}><IconDocument decorative /><span>{d[lang]}</span></li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Form with client-side presence, number and pattern checks and an error summary. */
export function ReviewForm({ spec, lang, onCancel, onDone }: { spec: FormSpec; lang: Lang; onCancel: () => void; onDone: () => void }) {
  const c = ui(lang);
  const [values, setValues] = useState<Record<string, string>>({});
  const [checks, setChecks] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitted, setSubmitted] = useState(false);

  function validate(): Record<string, string> {
    const next: Record<string, string> = {};
    for (const f of spec.fields) {
      const raw = toLatinDigits((values[f.id] ?? "").trim());
      if (f.kind === "checkbox") {
        if (f.required && !checks[f.id]) next[f.id] = c.fieldRequired;
        continue;
      }
      if (f.required && !raw) next[f.id] = c.fieldRequired;
      else if (raw && f.kind === "number" && !(Number(raw) > (f.min ?? 0))) next[f.id] = c.numberMin;
      else if (raw && f.pattern && !f.pattern.test(raw)) next[f.id] = f.patternError?.[lang] ?? c.fieldRequired;
    }
    return next;
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const next = validate();
    setErrors(next);
    setSubmitted(true);
    if (Object.keys(next).length === 0) onDone();
    else document.getElementById(`${spec.id}-summary`)?.focus();
  }

  const failed = spec.fields.filter((f) => errors[f.id]);
  return (
    <form className={`${styles.card} ${styles.form}`} noValidate onSubmit={submit} aria-labelledby={`${spec.id}-title`}>
      <div className={styles.headerCopy}>
        <h2 id={`${spec.id}-title`} className={styles.title}>{spec.title[lang]}</h2>
        {spec.intro ? <p className={styles.intro}>{spec.intro[lang]}</p> : null}
      </div>
      {submitted && failed.length > 0 ? (
        <div id={`${spec.id}-summary`} tabIndex={-1}>
          <Alert tone="error" title={c.fixErrors}>
            <ul className={styles.errorSummary}>
              {failed.map((f) => <li key={f.id}><a href={`#${spec.id}-${f.id}`}>{f.label[lang]}: {errors[f.id]}</a></li>)}
            </ul>
          </Alert>
        </div>
      ) : null}
      <div className={styles.formGrid}>
        {spec.fields.map((f) => {
          const id = `${spec.id}-${f.id}`;
          const common = { id, label: f.label[lang], required: f.required, requiredLabel: c.required, optionalLabel: c.optional, helpText: f.help?.[lang], error: errors[f.id] };
          const wide = f.wide || f.kind === "textarea" || f.kind === "checkbox" ? styles.wide : undefined;
          if (f.kind === "checkbox") {
            return (
              <div key={f.id} className={wide}>
                <CheckboxField id={id} label={f.label[lang]} checked={!!checks[f.id]} required={f.required} error={errors[f.id]} onChange={(v) => setChecks({ ...checks, [f.id]: v })} />
              </div>
            );
          }
          if (f.kind === "textarea") {
            return <TextAreaField key={f.id} {...common} className={wide} rows={4} dir="auto" value={values[f.id] ?? ""} onChange={(e) => setValues({ ...values, [f.id]: e.target.value })} />;
          }
          if (f.kind === "select") {
            return (
              <label key={f.id} className={`${styles.select} ${wide ?? ""}`} htmlFor={id}>
                <span>{f.label[lang]}{f.required ? ` (${c.required})` : ""}</span>
                <select id={id} value={values[f.id] ?? ""} aria-invalid={errors[f.id] ? true : undefined} onChange={(e) => setValues({ ...values, [f.id]: e.target.value })}>
                  <option value="">—</option>
                  {f.options?.map((o, i) => <option key={i} value={o.en}>{o[lang]}</option>)}
                </select>
                {errors[f.id] ? <span role="alert" style={{ color: "var(--color-error-fg)", fontWeight: 400 }}>{errors[f.id]}</span> : null}
              </label>
            );
          }
          return (
            <TextField
              key={f.id}
              {...common}
              className={wide}
              type={f.kind === "number" ? "text" : f.kind === "date" ? "date" : f.kind === "file" ? "file" : "text"}
              inputMode={f.kind === "number" ? "decimal" : undefined}
              isolateLtr={f.ltr || f.kind === "number"}
              dir={f.ltr || f.kind === "number" ? "ltr" : "auto"}
              value={f.kind === "file" ? undefined : values[f.id] ?? ""}
              onChange={(e) => setValues({ ...values, [f.id]: e.target.value })}
            />
          );
        })}
      </div>
      <div className={styles.actions}>
        <Button type="submit">{spec.submit[lang]}</Button>
        <Button type="button" variant="tertiary" onClick={onCancel}>{c.cancel}</Button>
      </div>
    </form>
  );
}
