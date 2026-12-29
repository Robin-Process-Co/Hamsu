import Head from "next/head";
import Link from "next/link";
import { useState } from "react";
import { AdminShell } from "../../../components/AdminShell";
import { SelectField } from "../../../components/marketplace/CatalogControls";
import { MarketFilterTabs, marketTabPanel } from "../../../components/marketplace/MarketFilterTabs";
import { MarketGate, canRun } from "../../../components/marketplace/MarketGate";
import { MarketSectionLinks } from "../../../components/marketplace/MarketSectionLinks";
import styles from "../../../components/marketplace/marketplace.module.css";
import { Button } from "../../../components/ui/Button";
import { TextInput } from "../../../components/ui/Field";
import { Fact, Facts, Openable, RecordSection, Split } from "../../../components/ui/Record";
import records from "../../../components/ui/Records.module.css";
import { Status } from "../../../components/ui/Status";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { useCommandHold, useKeepsTypedText } from "../../../lib/admin-command";
import { CATALOG_ACTION_LABELS, CATALOG_ENTITY_LABELS, labelOf, marketNumber, marketTs, shortId } from "../../../lib/market-admin-labels";
import type { Catalog, CatalogEntry, CatalogProduct } from "../../../lib/market-catalog-types";
import { marketFetch, useMarketCapabilities, useMarketLoad } from "../../../lib/use-market-admin";

const VIEWS = [
  { value: "categories", label: "دسته‌ها" },
  { value: "units", label: "واحدها" },
  { value: "packaging", label: "بسته‌بندی" },
  { value: "delivery-bases", label: "مبنای تحویل" },
  { value: "duplicates", label: "محصول‌های تکراری" },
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

  const list =
    catalog.categories.length === 0 ? (
      <p className={styles.muted}>دسته‌ای ثبت نشده است.</p>
    ) : (
      <div className={records.wrap} role="region" aria-label="دسته‌های محصول" tabIndex={0}>
        <table className={records.table} role="table">
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col">دسته</th>
              <th role="columnheader" scope="col">وضعیت</th>
              <th role="columnheader" scope="col">محصول</th>
              <th role="columnheader" scope="col">قالب مشخصات</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {catalog.categories.map((c) => {
              const parent = c.parentCategoryId ? byId.get(c.parentCategoryId)?.labelFa : null;
              return (
                <tr role="row" key={c.categoryId} className={records.row}>
                  <td role="cell">
                    <Link className={records.name} href={`/marketplace/catalog/categories/${c.categoryId}`}><bdi>{c.labelFa}</bdi></Link>
                    <span className={records.sub}>
                      <bdi dir="ltr">{c.labelEn}</bdi>، کد <bdi dir="ltr">{c.code}</bdi>{parent ? <>، زیرمجموعهٔ <bdi>{parent}</bdi></> : null}
                    </span>
                  </td>
                  <td role="cell"><Status tone={c.active ? "good" : "bad"}>{c.active ? "فعال" : "غیرفعال"}</Status></td>
                  <td role="cell"><span className={records.phoneLabel}>محصول: </span>{marketNumber(productCount(c.categoryId))}</td>
                  <td role="cell">
                    <span className={records.phoneLabel}>قالب مشخصات: </span>
                    {c.publishedTemplateVersion ? `نسخهٔ ${marketNumber(c.publishedTemplateVersion)}` : "منتشرنشده"}
                    {c.draftTemplateVersion ? <span className={records.sub}>پیش‌نویس نسخهٔ {marketNumber(c.draftTemplateVersion)}</span> : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  if (!props.mayManage) return list;
  return (
    <Split
      formTitle="افزودن دسته"
      form={
        <>
          {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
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
            label="دستهٔ بالادست"
            value={form.parentCategoryId}
            onChange={(value) => setForm({ ...form, parentCategoryId: value })}
            options={[{ value: "", label: "ندارد" }, ...catalog.categories.map((c) => ({ value: c.categoryId, label: c.labelFa }))]}
          />
          <div className={styles.actions}>
            <Button disabled={busy || !form.code.trim() || !form.labelFa.trim() || !form.labelEn.trim()} onClick={() => void create()}>
              ایجاد دسته
            </Button>
          </div>
        </>
      }
    >
      {list}
    </Split>
  );
}

function Entry(props: { list: ListName; entry: CatalogEntry; mayManage: boolean; onChanged: () => void }) {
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

  const kind = props.list === "packaging" ? null : labelOf(KIND_LABELS, entry.kind ?? entry.scope);
  const sub = <><bdi dir="ltr">{entry.labelEn}</bdi>، کد <bdi dir="ltr">{entry.code}</bdi>{kind ? `، ${kind}` : ""}</>;
  const state = <Status tone={entry.active ? "good" : "bad"}>{entry.active ? "فعال" : "غیرفعال"}</Status>;
  if (!props.mayManage) {
    return (
      <tr role="row" className={records.row}>
        <td role="cell"><span className={records.title}>{entry.labelFa}</span><span className={records.sub}>{sub}</span></td>
        <td role="cell">{state}</td>
      </tr>
    );
  }
  return (
    <Openable name={entry.labelFa} sub={sub} state={state}>
      {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
      <div className={styles.formGrid}>
        <TextInput id={`${props.list}-${entry.code}-fa`} label="نام فارسی" value={labels.labelFa} maxLength={100} onChange={(e) => setLabels({ ...labels, labelFa: e.target.value })} />
        <TextInput id={`${props.list}-${entry.code}-en`} label="نام انگلیسی" ltr value={labels.labelEn} maxLength={100} onChange={(e) => setLabels({ ...labels, labelEn: e.target.value })} />
      </div>
      <div className={styles.actions}>
        <Button disabled={busy || !labels.labelFa.trim() || !labels.labelEn.trim()} onClick={() => void save(labels)}>ذخیرهٔ نام‌ها</Button>
        <Button variant="secondary" disabled={busy} onClick={() => void save({ active: !entry.active })}>
          {entry.active ? "غیرفعال‌سازی" : "فعال‌سازی"}
        </Button>
      </div>
    </Openable>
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

  const rows = props.entries.map((entry) => (
    <Entry key={`${entry.code}-${entry.rowVersion}`} list={props.list} entry={entry} mayManage={props.mayManage} onChanged={props.onChanged} />
  ));
  const empty = props.entries.length === 0 ? <p className={styles.muted}>موردی ثبت نشده است.</p> : null;
  if (!props.mayManage) {
    return empty ?? (
      <div className={records.wrap} role="region" aria-label="فهرست" tabIndex={0}>
        <table className={records.table} role="table">
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col">نام</th>
              <th role="columnheader" scope="col">وضعیت</th>
            </tr>
          </thead>
          <tbody role="rowgroup">{rows}</tbody>
        </table>
      </div>
    );
  }
  return (
    <Split
      formTitle="افزودن مورد"
      form={
        <>
          {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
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
          <div className={styles.actions}>
            <Button disabled={busy || !form.code.trim() || !form.labelFa.trim() || !form.labelEn.trim()} onClick={() => void create()}>افزودن</Button>
          </div>
        </>
      }
    >
      <p className={styles.muted}>
        برای ویرایش، نام هر مورد را باز کنید. مورد غیرفعال در فرصت‌های جدید قابل انتخاب نیست؛ فرصت‌های ثبت‌شده همان مقدار قبلی را نگه می‌دارند.
      </p>
      {empty ?? <div>{rows}</div>}
    </Split>
  );
}

type DuplicateGroup = { categoryId: string; products: CatalogProduct[] };

/** Products recorded more than once before D-234 refused it. The service lists them and changes none. */
function Duplicates() {
  const { data, loading, error } = useMarketLoad<{ groups: DuplicateGroup[] }>("/catalog/products/duplicates");
  const catalog = useMarketLoad<Catalog>("/catalog").data;
  if (error) return <StatusBanner tone="error">{error}</StatusBanner>;
  if (loading && !data) return <p className={styles.muted} role="status">در حال بارگذاری…</p>;
  if (!data || data.groups.length === 0) return <p className={styles.muted}>محصول تکراری در کاتالوگ نیست.</p>;
  return (
    <div className={styles.sections}>
      <p className={styles.muted}>
        در هر گروه، محصول‌ها در یک دسته‌اند، گرید و مرجع استاندارد یکسان دارند و نام فارسی یا انگلیسی‌شان یکی است. اینجا چیزی حذف یا ادغام نمی‌شود. برای بررسی، محصول را در صفحهٔ دستهٔ آن ببینید.
      </p>
      {data.groups.map((group) => {
        const category = catalog?.categories.find((c) => c.categoryId === group.categoryId)?.labelFa;
        const title = group.products[0].nameFa;
        return (
          <RecordSection key={group.products[0].productId} title={title}>
            <Link href={`/marketplace/catalog/categories/${group.categoryId}`}>{category ? <>دستهٔ <bdi>{category}</bdi></> : "صفحهٔ دسته"}</Link>
            <div className={records.wrap} role="region" aria-label={`محصول‌های تکراری ${title}`} tabIndex={0}>
              <table className={records.table} role="table">
                <thead role="rowgroup">
                  <tr role="row">
                    <th role="columnheader" scope="col">محصول</th>
                    <th role="columnheader" scope="col">وضعیت</th>
                    <th role="columnheader" scope="col">گرید</th>
                    <th role="columnheader" scope="col">مرجع استاندارد</th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {group.products.map((p) => (
                    <tr role="row" key={p.productId} className={records.row}>
                      <td role="cell">
                        <span className={records.title}><bdi>{p.nameFa}</bdi></span>
                        <span className={records.sub}><bdi dir="ltr">{p.nameEn}</bdi>، شناسه <bdi dir="ltr" title={p.productId}>{shortId(p.productId)}</bdi></span>
                      </td>
                      <td role="cell"><Status tone={p.active ? "good" : "bad"}>{p.active ? "فعال" : "غیرفعال"}</Status></td>
                      <td role="cell"><span className={records.phoneLabel}>گرید: </span>{p.grade ? <bdi>{p.grade}</bdi> : "ثبت نشده"}</td>
                      <td role="cell"><span className={records.phoneLabel}>مرجع استاندارد: </span>{p.standardReference ? <bdi>{p.standardReference}</bdi> : "ثبت نشده"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </RecordSection>
        );
      })}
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
        <Openable key={item.auditId} name={`${labelOf(CATALOG_ACTION_LABELS, item.action)} ${labelOf(CATALOG_ENTITY_LABELS, item.entityType)}`} sub={marketTs(item.at)}>
          <Facts>
            <Fact label="شناسه" code="long">{item.entityId}</Fact>
            <Fact label="کاربر" code="long">{item.operatorId}</Fact>
          </Facts>
          <h3 className={styles.sectionTitle}>پیش از تغییر</h3>
          <pre className={styles.pre}>{item.before === null ? "—" : JSON.stringify(item.before, null, 2)}</pre>
          <h3 className={styles.sectionTitle}>پس از تغییر</h3>
          <pre className={styles.pre}>{item.after === null ? "—" : JSON.stringify(item.after, null, 2)}</pre>
        </Openable>
      ))}
    </div>
  );
}

function CatalogView(props: { mayManage: boolean }) {
  const [view, setView] = useState<View>("categories");
  const { data, loading, error, reload } = useMarketLoad<Catalog>("/catalog");
  return (
    <>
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
        ) : view === "duplicates" ? (
          <Duplicates />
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
    </>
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
      <AdminShell title="کاتالوگ محصول" support="آنچه برگزارکننده هنگام ثبت فرصت از میان آن انتخاب می‌کند.">
        <MarketSectionLinks current="catalog" />
        <MarketGate command="catalog.read" capabilities={capabilities} error={error}>
          <div hidden={signedOut}><CatalogView mayManage={canRun(capabilities, "catalog.manage")} /></div>
        </MarketGate>
      </AdminShell>
    </>
  );
}
