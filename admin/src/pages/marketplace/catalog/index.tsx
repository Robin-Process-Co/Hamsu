import Head from "next/head";
import Link from "next/link";
import { useState } from "react";
import { AdminShell } from "../../../components/AdminShell";
import { SelectField, StatusTag } from "../../../components/marketplace/CatalogControls";
import { MarketFilterTabs, marketTabPanel } from "../../../components/marketplace/MarketFilterTabs";
import { MarketGate, canRun } from "../../../components/marketplace/MarketGate";
import { MarketSectionLinks } from "../../../components/marketplace/MarketSectionLinks";
import styles from "../../../components/marketplace/marketplace.module.css";
import { Button } from "../../../components/ui/Button";
import { TextInput } from "../../../components/ui/Field";
import { Panel } from "../../../components/ui/Panel";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { useCommandHold, useKeepsTypedText } from "../../../lib/admin-command";
import { CATALOG_ACTION_LABELS, CATALOG_ENTITY_LABELS, labelOf, marketNumber, marketTs } from "../../../lib/market-admin-labels";
import type { Catalog, CatalogEntry } from "../../../lib/market-catalog-types";
import { marketFetch, useMarketCapabilities, useMarketLoad } from "../../../lib/use-market-admin";

const VIEWS = [
  { value: "categories", label: "دسته‌ها" },
  { value: "units", label: "واحدها" },
  { value: "packaging", label: "بسته‌بندی" },
  { value: "delivery-bases", label: "مبنای تحویل" },
  { value: "audit", label: "سوابق تغییر" },
] as const;
type View = (typeof VIEWS)[number]["value"];
type ListName = "units" | "packaging" | "delivery-bases";

const KIND_LABELS: Record<string, string> = { quantity: "واحد مقدار", price: "واحد قیمت", domestic: "داخلی", international: "بین‌المللی" };

function Categories(props: { catalog: Catalog; mayManage: boolean; onChanged: () => void }) {
  const { catalog } = props;
  const [form, setForm] = useState({ code: "", labelFa: "", labelEn: "", parentCategoryId: "" });
  useKeepsTypedText(Boolean(form.code || form.labelFa || form.labelEn));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const byId = new Map(catalog.categories.map((c) => [c.categoryId, c]));
  const productCount = (id: string) => catalog.products.filter((p) => p.categoryId === id).length;

  async function create() {
    setBusy(true);
    setError(null);
    const result = await marketFetch("/catalog/categories", {
      method: "POST",
      body: { code: form.code.trim(), labelFa: form.labelFa, labelEn: form.labelEn, parentCategoryId: form.parentCategoryId || null },
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setForm({ code: "", labelFa: "", labelEn: "", parentCategoryId: "" });
    props.onChanged();
  }

  return (
    <div className={styles.stack}>
      <div className={styles.tableWrap} role="region" aria-label="دسته‌های محصول" tabIndex={0}>
        <table className={`${styles.table} ${styles.cards}`} role="table">
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col">دسته</th>
              <th role="columnheader" scope="col">کد</th>
              <th role="columnheader" scope="col">دسته‌ی بالادست</th>
              <th role="columnheader" scope="col">محصول</th>
              <th role="columnheader" scope="col">قالب مشخصات</th>
              <th role="columnheader" scope="col">وضعیت</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {catalog.categories.map((c) => (
              <tr role="row" key={c.categoryId}>
                <td role="cell" className={styles.cardTitle}>
                  <Link href={`/marketplace/catalog/categories/${c.categoryId}`}>{c.labelFa}</Link>
                  <br />
                  <small className={styles.muted} dir="ltr">{c.labelEn}</small>
                </td>
                <td role="cell" data-label="کد" className={styles.mono}>{c.code}</td>
                <td role="cell" data-label="دسته‌ی بالادست">{c.parentCategoryId ? byId.get(c.parentCategoryId)?.labelFa ?? "—" : "—"}</td>
                <td role="cell" data-label="محصول">{marketNumber(productCount(c.categoryId))}</td>
                <td role="cell" data-label="قالب مشخصات">
                  {c.publishedTemplateVersion ? `نسخه‌ی ${marketNumber(c.publishedTemplateVersion)}` : "منتشرنشده"}
                  {c.draftTemplateVersion ? <> <StatusTag tone="warn">پیش‌نویس نسخه‌ی {marketNumber(c.draftTemplateVersion)}</StatusTag></> : null}
                </td>
                <td role="cell" data-label="وضعیت">
                  <StatusTag tone={c.active ? "ok" : undefined}>{c.active ? "فعال" : "غیرفعال"}</StatusTag>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {props.mayManage ? (
        <details className={styles.disclosure}>
          <summary>افزودن دسته</summary>
          <div className={styles.disclosureBody}>
            {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
            <div className={styles.formGrid}>
              <TextInput label="نام فارسی" value={form.labelFa} maxLength={150} onChange={(e) => setForm({ ...form, labelFa: e.target.value })} />
              <TextInput label="نام انگلیسی" ltr value={form.labelEn} maxLength={150} onChange={(e) => setForm({ ...form, labelEn: e.target.value })} />
              <TextInput
                label="کد"
                ltr
                hint="حروف کوچک انگلیسی، رقم، خط تیره یا زیرخط. پس از ایجاد تغییر نمی‌کند."
                value={form.code}
                maxLength={60}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
              />
              <SelectField
                id="new-category-parent"
                label="دسته‌ی بالادست"
                value={form.parentCategoryId}
                onChange={(value) => setForm({ ...form, parentCategoryId: value })}
                options={[{ value: "", label: "ندارد" }, ...catalog.categories.map((c) => ({ value: c.categoryId, label: c.labelFa }))]}
              />
            </div>
            <div className={styles.actions}>
              <Button disabled={busy || !form.code.trim() || !form.labelFa.trim() || !form.labelEn.trim()} onClick={() => void create()}>
                ایجاد دسته
              </Button>
            </div>
          </div>
        </details>
      ) : null}
    </div>
  );
}

function EntryRow(props: { list: ListName; entry: CatalogEntry; mayManage: boolean; onChanged: () => void }) {
  const { entry } = props;
  const [labels, setLabels] = useState({ labelFa: entry.labelFa, labelEn: entry.labelEn });
  useKeepsTypedText(labels.labelFa !== entry.labelFa || labels.labelEn !== entry.labelEn);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(change: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    const result = await marketFetch(`/catalog/lists/${props.list}`, {
      method: "POST",
      body: { code: entry.code, rowVersion: entry.rowVersion, ...change },
    });
    setBusy(false);
    if (!result.ok) setError(result.message);
    else props.onChanged();
  }

  return (
    <tr role="row">
      <td role="cell" className={styles.cardTitle}>{entry.labelFa}</td>
      <td role="cell" data-label="نام انگلیسی"><span dir="ltr">{entry.labelEn}</span></td>
      <td role="cell" data-label="کد" className={styles.mono}>{entry.code}</td>
      {props.list !== "packaging" ? <td role="cell" data-label="نوع">{labelOf(KIND_LABELS, entry.kind ?? entry.scope)}</td> : null}
      <td role="cell" data-label="وضعیت">
        <StatusTag tone={entry.active ? "ok" : undefined}>{entry.active ? "فعال" : "غیرفعال"}</StatusTag>
      </td>
      {props.mayManage ? (
        <td role="cell" data-label="ویرایش" className={styles.wrap}>
          <details className={styles.disclosure}>
            <summary>ویرایش</summary>
            <div className={styles.disclosureBody}>
              {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
              <div className={styles.formGrid}>
                <TextInput id={`${props.list}-${entry.code}-fa`} label="نام فارسی" value={labels.labelFa} maxLength={100} onChange={(e) => setLabels({ ...labels, labelFa: e.target.value })} />
                <TextInput id={`${props.list}-${entry.code}-en`} label="نام انگلیسی" ltr value={labels.labelEn} maxLength={100} onChange={(e) => setLabels({ ...labels, labelEn: e.target.value })} />
              </div>
              <div className={styles.actions}>
                <Button disabled={busy || !labels.labelFa.trim() || !labels.labelEn.trim()} onClick={() => void save(labels)}>ذخیره‌ی نام‌ها</Button>
                <Button variant="secondary" disabled={busy} onClick={() => void save({ active: !entry.active })}>
                  {entry.active ? "غیرفعال‌سازی" : "فعال‌سازی"}
                </Button>
              </div>
            </div>
          </details>
        </td>
      ) : null}
    </tr>
  );
}

function ReferenceList(props: { list: ListName; entries: CatalogEntry[]; mayManage: boolean; onChanged: () => void }) {
  const extraName = props.list === "units" ? "kind" : props.list === "delivery-bases" ? "scope" : null;
  const extraOptions = props.list === "units" ? ["quantity", "price"] : ["domestic", "international"];
  const [form, setForm] = useState({ code: "", labelFa: "", labelEn: "", extra: extraOptions[0] });
  useKeepsTypedText(Boolean(form.code || form.labelFa || form.labelEn));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    setBusy(true);
    setError(null);
    const result = await marketFetch(`/catalog/lists/${props.list}`, {
      method: "POST",
      body: { create: true, code: form.code.trim(), labelFa: form.labelFa, labelEn: form.labelEn, ...(extraName ? { [extraName]: form.extra } : {}) },
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setForm({ code: "", labelFa: "", labelEn: "", extra: extraOptions[0] });
    props.onChanged();
  }

  return (
    <div className={styles.stack}>
      <p className={styles.muted}>
        غیرفعال‌سازی یک مورد، آن را از انتخاب‌های فرصت‌های جدید حذف می‌کند. فرصت‌های ثبت‌شده و منتشرشده همان مقدار قبلی را نگه می‌دارند.
      </p>
      <div className={styles.tableWrap} role="region" aria-label="فهرست" tabIndex={0}>
        <table className={`${styles.table} ${styles.cards}`} role="table">
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col">نام</th>
              <th role="columnheader" scope="col">نام انگلیسی</th>
              <th role="columnheader" scope="col">کد</th>
              {props.list !== "packaging" ? <th role="columnheader" scope="col">نوع</th> : null}
              <th role="columnheader" scope="col">وضعیت</th>
              {props.mayManage ? <th role="columnheader" scope="col">ویرایش</th> : null}
            </tr>
          </thead>
          <tbody role="rowgroup">
            {props.entries.map((entry) => (
              <EntryRow key={`${entry.code}-${entry.rowVersion}`} list={props.list} entry={entry} mayManage={props.mayManage} onChanged={props.onChanged} />
            ))}
          </tbody>
        </table>
      </div>
      {props.mayManage ? (
        <details className={styles.disclosure}>
          <summary>افزودن مورد</summary>
          <div className={styles.disclosureBody}>
            {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
            <div className={styles.formGrid}>
              <TextInput id={`${props.list}-new-fa`} label="نام فارسی" value={form.labelFa} maxLength={100} onChange={(e) => setForm({ ...form, labelFa: e.target.value })} />
              <TextInput id={`${props.list}-new-en`} label="نام انگلیسی" ltr value={form.labelEn} maxLength={100} onChange={(e) => setForm({ ...form, labelEn: e.target.value })} />
              <TextInput id={`${props.list}-new-code`} label="کد" ltr hint="پس از ایجاد تغییر نمی‌کند." value={form.code} maxLength={40} onChange={(e) => setForm({ ...form, code: e.target.value })} />
              {extraName ? (
                <SelectField
                  id={`${props.list}-new-extra`}
                  label="نوع"
                  value={form.extra}
                  onChange={(value) => setForm({ ...form, extra: value })}
                  options={extraOptions.map((value) => ({ value, label: KIND_LABELS[value] }))}
                />
              ) : null}
            </div>
            <div className={styles.actions}>
              <Button disabled={busy || !form.code.trim() || !form.labelFa.trim() || !form.labelEn.trim()} onClick={() => void create()}>افزودن</Button>
            </div>
          </div>
        </details>
      ) : null}
    </div>
  );
}

type AuditItem = { auditId: string; entityType: string; entityId: string; action: string; operatorId: string; before: unknown; after: unknown; at: string };

function AuditTrail() {
  const { data, loading, error } = useMarketLoad<{ items: AuditItem[] }>("/catalog/audit");
  if (error) return <StatusBanner tone="error">{error}</StatusBanner>;
  if (loading && !data) return <p className={styles.muted} role="status">در حال بارگذاری…</p>;
  if (!data || data.items.length === 0) return <p className={styles.muted}>تغییری ثبت نشده است.</p>;
  return (
    <div>
      <p className={styles.muted}>صد تغییر اخیر. هر ردیف مقدار پیش و پس از تغییر را نگه می‌دارد و قابل ویرایش یا حذف نیست.</p>
      {data.items.map((item) => (
        <details className={styles.disclosure} key={item.auditId}>
          <summary>
            <span>{labelOf(CATALOG_ENTITY_LABELS, item.entityType)} · {labelOf(CATALOG_ACTION_LABELS, item.action)}</span>
            <small>{marketTs(item.at)}</small>
          </summary>
          <div className={styles.disclosureBody}>
            <dl className={styles.terms}>
              <div><dt>شناسه</dt><dd className={styles.mono}>{item.entityId}</dd></div>
              <div><dt>کاربر</dt><dd className={styles.mono}>{item.operatorId}</dd></div>
            </dl>
            <h3 className={styles.sectionTitle}>پیش از تغییر</h3>
            <pre className={styles.pre}>{item.before === null ? "—" : JSON.stringify(item.before, null, 2)}</pre>
            <h3 className={styles.sectionTitle}>پس از تغییر</h3>
            <pre className={styles.pre}>{item.after === null ? "—" : JSON.stringify(item.after, null, 2)}</pre>
          </div>
        </details>
      ))}
    </div>
  );
}

function CatalogView(props: { mayManage: boolean }) {
  const [view, setView] = useState<View>("categories");
  const { data, loading, error, reload } = useMarketLoad<Catalog>("/catalog");
  return (
    <Panel>
      <MarketFilterTabs
        label="بخش‌های کاتالوگ"
        options={VIEWS}
        value={view}
        onChange={(value) => setView(value as View)}
        idPrefix="catalog-tab"
      />
      <div {...marketTabPanel("catalog-tab", VIEWS, view)} className={styles.tabPanel} tabIndex={0}>
        {!props.mayManage ? (
          <StatusBanner tone="info">دسترسی شما فقط مشاهده است. برای ویرایش کاتالوگ مجوز جداگانه لازم است.</StatusBanner>
        ) : null}
        {view === "audit" ? (
          <AuditTrail />
        ) : error ? (
          <StatusBanner tone="error">{error}</StatusBanner>
        ) : loading && !data ? (
          <p className={styles.muted} role="status">در حال بارگذاری…</p>
        ) : !data ? null : view === "categories" ? (
          <Categories catalog={data} mayManage={props.mayManage} onChanged={reload} />
        ) : (
          <ReferenceList
            key={view}
            list={view}
            entries={view === "units" ? data.units : view === "packaging" ? data.packaging : data.deliveryBases}
            mayManage={props.mayManage}
            onChanged={reload}
          />
        )}
      </div>
    </Panel>
  );
}

export default function MarketCatalogPage() {
  const { capabilities, error } = useMarketCapabilities();
  // Hidden, not removed, while there is no session: typed text comes back with the records.
  const signedOut = useCommandHold().phase === "signed_out";
  return (
    <>
      <Head>
        <title>کاتالوگ محصول · همسو ادمین</title>
      </Head>
      <AdminShell title="کاتالوگ محصول" support="دسته‌ها، محصولات، واحدها، بسته‌بندی، مبنای تحویل و قالب مشخصات فنی.">
        <MarketSectionLinks current="catalog" />
        <MarketGate command="catalog.read" capabilities={capabilities} error={error}>
          <div hidden={signedOut}><CatalogView mayManage={canRun(capabilities, "catalog.manage")} /></div>
        </MarketGate>
      </AdminShell>
    </>
  );
}
