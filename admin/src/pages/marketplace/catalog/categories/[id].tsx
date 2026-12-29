import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AdminShell } from "../../../../components/AdminShell";
import { CheckField, SelectField } from "../../../../components/marketplace/CatalogControls";
import { MarketGate, canRun } from "../../../../components/marketplace/MarketGate";
import { MarketSectionLinks } from "../../../../components/marketplace/MarketSectionLinks";
import { TemplateEditor, TemplatePublisher, TemplateSummary } from "../../../../components/marketplace/TemplateEditor";
import styles from "../../../../components/marketplace/marketplace.module.css";
import { Button } from "../../../../components/ui/Button";
import { TextArea, TextInput } from "../../../../components/ui/Field";
import { Fact, Facts, Openable, RecordSection, Settings, Split } from "../../../../components/ui/Record";
import { Status } from "../../../../components/ui/Status";
import { StatusBanner } from "../../../../components/ui/StatusBanner";
import { TabPanel, Tabs, type TabItem } from "../../../../components/ui/Tabs";
import { useCommandHold, useKeepsTypedText } from "../../../../lib/admin-command";
import { TEMPLATE_STATUS_LABELS, labelOf, marketNumber, marketTs } from "../../../../lib/market-admin-labels";
import type { Catalog, CatalogCategory, CatalogProduct, CategoryDetail } from "../../../../lib/market-catalog-types";
import { usePageTab } from "../../../../lib/use-page-tab";
import { marketFetch, useMarketCapabilities, useMarketLoad, type MarketCapabilities } from "../../../../lib/use-market-admin";

type TabId = "products" | "template" | "draft" | "details";
const TAB_BASE = "category";
/** Tells the page whether the named form holds unsaved text, for the mark on its tab. */
type OnEdited = (form: string, edited: boolean) => void;

function useReportsEdits(form: string, edited: boolean, onEdited: OnEdited): void {
  useEffect(() => {
    onEdited(form, edited);
    return () => onEdited(form, false);
  }, [form, edited, onEdited]);
}

function CategoryForm(props: { category: CatalogCategory; catalog: Catalog; onEdited: OnEdited; onChanged: () => void }) {
  const { category } = props;
  const [form, setForm] = useState({
    labelFa: category.labelFa,
    labelEn: category.labelEn,
    descriptionFa: category.descriptionFa ?? "",
    descriptionEn: category.descriptionEn ?? "",
    parentCategoryId: category.parentCategoryId ?? "",
    displayOrder: String(category.displayOrder),
    active: category.active,
  });
  const start = useRef(form); // every edit makes a new object
  useKeepsTypedText(form !== start.current);
  useReportsEdits("details", form !== start.current, props.onEdited);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function save() {
    setBusy(true);
    setError(null);
    setDone(false);
    const result = await marketFetch(`/catalog/categories/${category.categoryId}`, {
      method: "POST",
      body: {
        rowVersion: category.rowVersion,
        labelFa: form.labelFa,
        labelEn: form.labelEn,
        descriptionFa: form.descriptionFa || null,
        descriptionEn: form.descriptionEn || null,
        parentCategoryId: form.parentCategoryId || null,
        displayOrder: Number(form.displayOrder) || 0,
        active: form.active,
      },
    });
    if (result.ok) start.current = form; // saved: no longer an edit, also before the page is read again
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setDone(true);
    props.onChanged();
  }

  return (
    <div>
      {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
      {done ? <StatusBanner tone="success">تغییرات دسته ذخیره شد.</StatusBanner> : null}
      <div className={styles.formGrid}>
        <TextInput label="نام فارسی" value={form.labelFa} maxLength={150} onChange={(e) => setForm({ ...form, labelFa: e.target.value })} />
        <TextInput label="نام انگلیسی" ltr value={form.labelEn} maxLength={150} onChange={(e) => setForm({ ...form, labelEn: e.target.value })} />
        <SelectField
          id="category-parent"
          label="دستهٔ بالادست"
          value={form.parentCategoryId}
         
          onChange={(parentCategoryId) => setForm({ ...form, parentCategoryId })}
          options={[
            { value: "", label: "ندارد" },
            ...props.catalog.categories.filter((c) => c.categoryId !== category.categoryId).map((c) => ({ value: c.categoryId, label: c.labelFa })),
          ]}
        />
        <TextInput label="ترتیب نمایش" ltr inputMode="numeric" value={form.displayOrder} onChange={(e) => setForm({ ...form, displayOrder: e.target.value })} />
        <TextArea label="توضیح فارسی (اختیاری)" rows={2} maxLength={2000} value={form.descriptionFa} onChange={(e) => setForm({ ...form, descriptionFa: e.target.value })} />
        <TextArea label="توضیح انگلیسی (اختیاری)" rows={2} maxLength={2000} value={form.descriptionEn} onChange={(e) => setForm({ ...form, descriptionEn: e.target.value })} />
        <CheckField label="دسته فعال است و در فرصت‌های جدید قابل انتخاب است" checked={form.active} onChange={(active) => setForm({ ...form, active })} />
      </div>
      <div className={styles.actions}>
        <Button disabled={busy || !form.labelFa.trim() || !form.labelEn.trim()} onClick={() => void save()}>ذخیرهٔ دسته</Button>
      </div>
    </div>
  );
}

const EMPTY_PRODUCT = { nameFa: "", nameEn: "", grade: "", standardReference: "" };

function ProductEditor(props: { categoryId: string; product: CatalogProduct | null; onEdited: OnEdited; onChanged: () => void }) {
  const { product } = props;
  const [form, setForm] = useState(
    product
      ? { nameFa: product.nameFa, nameEn: product.nameEn, grade: product.grade ?? "", standardReference: product.standardReference ?? "" }
      : EMPTY_PRODUCT,
  );
  const start = useRef(form);
  const edited = form !== start.current && form !== EMPTY_PRODUCT;
  useKeepsTypedText(edited);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const prefix = product ? `product-${product.productId}` : "product-new";
  useReportsEdits(prefix, edited, props.onEdited);

  async function send(extra: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    const fields = { nameFa: form.nameFa, nameEn: form.nameEn, grade: form.grade || null, standardReference: form.standardReference || null };
    const result = product
      ? await marketFetch(`/catalog/products/${product.productId}`, { method: "POST", body: { rowVersion: product.rowVersion, ...fields, ...extra } })
      : await marketFetch("/catalog/products", { method: "POST", body: { categoryId: props.categoryId, ...fields } });
    if (result.ok) start.current = form;
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    if (!product) setForm(EMPTY_PRODUCT);
    props.onChanged();
  }

  return (
    <>
      {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
      <div className={styles.formGrid}>
        <TextInput id={`${prefix}-fa`} label="نام فارسی" value={form.nameFa} maxLength={150} onChange={(e) => setForm({ ...form, nameFa: e.target.value })} />
        <TextInput id={`${prefix}-en`} label="نام انگلیسی" ltr value={form.nameEn} maxLength={150} onChange={(e) => setForm({ ...form, nameEn: e.target.value })} />
        <TextInput id={`${prefix}-grade`} label="گرید تجاری (اختیاری)" ltr value={form.grade} maxLength={100} onChange={(e) => setForm({ ...form, grade: e.target.value })} />
        <TextInput id={`${prefix}-std`} label="مرجع استاندارد یا مشخصات (اختیاری)" ltr value={form.standardReference} maxLength={300} onChange={(e) => setForm({ ...form, standardReference: e.target.value })} />
      </div>
      <div className={styles.actions}>
        <Button disabled={busy || !form.nameFa.trim() || !form.nameEn.trim()} onClick={() => void send({})}>{product ? "ذخیره" : "افزودن محصول"}</Button>
        {product ? (
          <Button variant="secondary" disabled={busy} onClick={() => void send({ active: !product.active })}>
            {product.active ? "غیرفعال‌سازی" : "فعال‌سازی"}
          </Button>
        ) : null}
      </div>
    </>
  );
}

function Products(props: { categoryId: string; products: CatalogProduct[]; mayManage: boolean; onEdited: OnEdited; onChanged: () => void }) {
  const list = props.products.length === 0 ? (
    <p className={styles.muted}>برای این دسته محصولی ثبت نشده است.</p>
  ) : (
    <div>
      {props.products.map((p) => (
        <Openable
          key={`${p.productId}-${p.rowVersion}`}
          name={p.nameFa}
          sub={<><bdi dir="ltr">{p.nameEn}</bdi>{p.grade ? <>، گرید <bdi dir="ltr">{p.grade}</bdi></> : null}</>}
          state={<Status tone={p.active ? "good" : "bad"}>{p.active ? "فعال" : "غیرفعال"}</Status>}
        >
          {props.mayManage ? (
            <ProductEditor categoryId={props.categoryId} product={p} onEdited={props.onEdited} onChanged={props.onChanged} />
          ) : (
            <Facts>
              <Fact label="گرید تجاری" code="short">{p.grade ?? "—"}</Fact>
              <Fact label="مرجع استاندارد" code="long">{p.standardReference ?? "—"}</Fact>
            </Facts>
          )}
        </Openable>
      ))}
    </div>
  );
  if (!props.mayManage) return list;
  return (
    <Split formTitle="افزودن محصول یا گرید" form={<ProductEditor categoryId={props.categoryId} product={null} onEdited={props.onEdited} onChanged={props.onChanged} />}>
      {list}
    </Split>
  );
}

function CategoryView(props: { id: string; capabilities: MarketCapabilities | null; onName: (name: string | null) => void }) {
  const detail = useMarketLoad<CategoryDetail>(`/catalog/categories/${props.id}`);
  const catalog = useMarketLoad<Catalog>("/catalog");
  const mayManage = canRun(props.capabilities, "catalog.manage");
  const mayPublish = canRun(props.capabilities, "catalog.publish_template");
  const [edited, setEdited] = useState<ReadonlySet<string>>(new Set());
  const onEdited = useCallback<OnEdited>((form, now) => {
    setEdited((forms) => {
      if (forms.has(form) === now) return forms;
      const next = new Set(forms);
      if (now) next.add(form);
      else next.delete(form);
      return next;
    });
  }, []);
  const templates = detail.data?.templates ?? [];
  const published = templates.find((t) => t.status === "published") ?? null;
  const draft = templates.find((t) => t.status === "draft") ?? null;
  const retired = templates.filter((t) => t.status === "retired");
  const described = Boolean(detail.data?.category.descriptionFa || detail.data?.category.descriptionEn);
  const tabs: TabItem<TabId>[] = [
    { id: "products", label: "محصولات و گریدها", count: detail.data?.products.length ?? null, edited: [...edited].some((form) => form.startsWith("product-")) },
    ...(published || retired.length > 0 ? [{ id: "template" as const, label: published ? "قالب منتشرشده" : "نسخه‌های پیشین" }] : []),
    ...(mayManage || draft ? [{ id: "draft" as const, label: "پیش‌نویس قالب", edited: edited.has("draft") }] : []),
    ...(mayManage || described ? [{ id: "details" as const, label: "مشخصات دسته", edited: edited.has("details") }] : []),
  ];
  const [tab, setTab] = usePageTab<TabId>(tabs.map((t) => t.id), "products");
  const error = detail.error ?? catalog.error;
  const { onName } = props;
  const name = detail.data?.category.labelFa ?? null;
  useEffect(() => onName(name), [onName, name]);
  if (error) return <StatusBanner tone="error">{error}</StatusBanner>;
  if (!detail.data || !catalog.data) return <p className={styles.muted} role="status">در حال بارگذاری…</p>;
  const { category, products } = detail.data;
  const parent = catalog.data.categories.find((c) => c.categoryId === category.parentCategoryId) ?? null;
  const reload = () => {
    detail.reload();
    catalog.reload();
  };
  return (
    <div className={styles.sections}>
      <Facts summary>
        <Fact label="وضعیت"><Status tone={category.active ? "good" : "bad"}>{category.active ? "فعال" : "غیرفعال"}</Status></Fact>
        <Fact label="نام انگلیسی" code="short">{category.labelEn}</Fact>
        <Fact label="کد" code="short">{category.code}</Fact>
        <Fact label="دستهٔ بالادست">{parent ? <Link href={`/marketplace/catalog/categories/${parent.categoryId}`}>{parent.labelFa}</Link> : "ندارد"}</Fact>
        <Fact label="قالب مشخصات">{published ? `نسخهٔ ${marketNumber(published.versionNo)}` : "منتشرنشده"}</Fact>
      </Facts>
      {published ? null : (
        <StatusBanner tone="warning">برای این دسته قالبی منتشر نشده است؛ فرصت‌های این دسته قابل ثبت برای تأیید نیستند.</StatusBanner>
      )}
      <div>
        <Tabs items={tabs} value={tab} onChange={setTab} label="بخش‌های این دسته" idBase={TAB_BASE} />
        <TabPanel idBase={TAB_BASE} id="products" active={tab === "products"} className={styles.tabPanel}>
          <Products categoryId={category.categoryId} products={products} mayManage={mayManage} onEdited={onEdited} onChanged={reload} />
        </TabPanel>
        <TabPanel idBase={TAB_BASE} id="template" active={tab === "template"} className={styles.tabPanel}>
          <div className={styles.sections}>
            {published ? (
              <RecordSection title={`نسخهٔ ${marketNumber(published.versionNo)}`}>
                <p className={styles.muted}>
                  انتشار {marketTs(published.publishedAt)}. این نسخه تغییرناپذیر است و فرصت‌هایی که با آن ثبت شده‌اند همین نسخه را نگه می‌دارند.
                </p>
                <TemplateSummary template={published} catalog={catalog.data} />
              </RecordSection>
            ) : null}
            {retired.length > 0 ? (
              <RecordSection title="نسخه‌های پیشین">
                <div>
                  {retired.map((t) => (
                    <Openable key={t.templateVersionId} name={`نسخهٔ ${marketNumber(t.versionNo)}`} sub={`${labelOf(TEMPLATE_STATUS_LABELS, t.status)}، انتشار ${marketTs(t.publishedAt)}`}>
                      <TemplateSummary template={t} catalog={catalog.data!} />
                    </Openable>
                  ))}
                </div>
              </RecordSection>
            ) : null}
          </div>
        </TabPanel>
        <TabPanel idBase={TAB_BASE} id="draft" active={tab === "draft"} className={styles.tabPanel}>
          {mayManage ? (
            <RecordSection title={draft ? `پیش‌نویس نسخهٔ ${marketNumber(draft.versionNo)}` : "پیش‌نویس نسخهٔ بعدی"}>
              <p className={styles.muted}>
                {draft
                  ? "تغییرات این پیش‌نویس تا زمان انتشار روی هیچ فرصتی اثر ندارد."
                  : "پیش‌نویسی باز نیست. با ذخیره، نسخهٔ بعدی بر پایهٔ نسخهٔ منتشرشده ایجاد می‌شود."}
              </p>
              <TemplateEditor
                key={draft ? `draft-${draft.rowVersion}` : `from-${published?.templateVersionId ?? "empty"}`}
                categoryId={category.categoryId}
                catalog={catalog.data}
                source={draft ?? published}
                hasDraft={draft !== null}
                mayPublish={mayPublish}
                onEdited={(now) => onEdited("draft", now)}
                onChanged={reload}
              />
            </RecordSection>
          ) : draft ? (
            <RecordSection title={`پیش‌نویس نسخهٔ ${marketNumber(draft.versionNo)}`}>
              <TemplateSummary template={draft} catalog={catalog.data} />
              {mayPublish ? <TemplatePublisher key={draft.rowVersion} categoryId={category.categoryId} draft={draft} onChanged={reload} /> : null}
            </RecordSection>
          ) : null}
        </TabPanel>
        <TabPanel idBase={TAB_BASE} id="details" active={tab === "details"} className={styles.tabPanel}>
          {mayManage ? (
            <Settings>
              <CategoryForm key={category.rowVersion} category={category} catalog={catalog.data} onEdited={onEdited} onChanged={reload} />
            </Settings>
          ) : category.descriptionFa || category.descriptionEn ? (
            <>
              {category.descriptionFa ? <p>{category.descriptionFa}</p> : null}
              {category.descriptionEn ? <p dir="ltr">{category.descriptionEn}</p> : null}
            </>
          ) : null}
        </TabPanel>
      </div>
      <p><Link href="/marketplace/catalog">بازگشت به کاتالوگ</Link></p>
    </div>
  );
}

export default function MarketCatalogCategoryPage() {
  const router = useRouter();
  const id = typeof router.query.id === "string" ? router.query.id : null;
  const { capabilities, error } = useMarketCapabilities();
  // Hidden, not removed, while there is no session: typed text comes back with the records.
  const signedOut = useCommandHold().phase === "signed_out";
  const [name, setName] = useState<string | null>(null);
  return (
    <>
      <Head>
        <title>دستهٔ محصول · همسو ادمین</title>
      </Head>
      <AdminShell title={(signedOut ? null : name) ?? "دستهٔ محصول"}>
        <MarketSectionLinks current="catalog" />
        <MarketGate command="catalog.read" capabilities={capabilities} error={error}>
          <div hidden={signedOut}>{id ? <CategoryView id={id} capabilities={capabilities} onName={setName} /> : null}</div>
        </MarketGate>
      </AdminShell>
    </>
  );
}
