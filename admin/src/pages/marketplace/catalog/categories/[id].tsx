import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import { useRef, useState } from "react";
import { AdminShell } from "../../../../components/AdminShell";
import { CheckField, SelectField, StatusTag } from "../../../../components/marketplace/CatalogControls";
import { MarketGate, canRun } from "../../../../components/marketplace/MarketGate";
import { MarketSectionLinks } from "../../../../components/marketplace/MarketSectionLinks";
import { TemplateEditor, TemplatePublisher, TemplateSummary } from "../../../../components/marketplace/TemplateEditor";
import styles from "../../../../components/marketplace/marketplace.module.css";
import { Button } from "../../../../components/ui/Button";
import { TextArea, TextInput } from "../../../../components/ui/Field";
import { Panel } from "../../../../components/ui/Panel";
import { StatusBanner } from "../../../../components/ui/StatusBanner";
import { useCommandHold, useKeepsTypedText } from "../../../../lib/admin-command";
import { TEMPLATE_STATUS_LABELS, labelOf, marketNumber, marketTs } from "../../../../lib/market-admin-labels";
import type { Catalog, CatalogCategory, CatalogProduct, CategoryDetail } from "../../../../lib/market-catalog-types";
import { marketFetch, useMarketCapabilities, useMarketLoad, type MarketCapabilities } from "../../../../lib/use-market-admin";

function CategoryForm(props: { category: CatalogCategory; catalog: Catalog; mayManage: boolean; onChanged: () => void }) {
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
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setDone(true);
    props.onChanged();
  }

  const disabled = !props.mayManage;
  return (
    <div>
      {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
      {done ? <StatusBanner tone="success">تغییرات دسته ذخیره شد.</StatusBanner> : null}
      <div className={styles.formGrid}>
        <TextInput label="نام فارسی" value={form.labelFa} maxLength={150} disabled={disabled} onChange={(e) => setForm({ ...form, labelFa: e.target.value })} />
        <TextInput label="نام انگلیسی" ltr value={form.labelEn} maxLength={150} disabled={disabled} onChange={(e) => setForm({ ...form, labelEn: e.target.value })} />
        <SelectField
          id="category-parent"
          label="دسته‌ی بالادست"
          value={form.parentCategoryId}
          disabled={disabled}
          onChange={(parentCategoryId) => setForm({ ...form, parentCategoryId })}
          options={[
            { value: "", label: "ندارد" },
            ...props.catalog.categories.filter((c) => c.categoryId !== category.categoryId).map((c) => ({ value: c.categoryId, label: c.labelFa })),
          ]}
        />
        <TextInput label="ترتیب نمایش" ltr inputMode="numeric" value={form.displayOrder} disabled={disabled} onChange={(e) => setForm({ ...form, displayOrder: e.target.value })} />
        <TextArea label="توضیح فارسی (اختیاری)" rows={2} maxLength={2000} value={form.descriptionFa} disabled={disabled} onChange={(e) => setForm({ ...form, descriptionFa: e.target.value })} />
        <TextArea label="توضیح انگلیسی (اختیاری)" rows={2} maxLength={2000} value={form.descriptionEn} disabled={disabled} onChange={(e) => setForm({ ...form, descriptionEn: e.target.value })} />
        <CheckField label="دسته فعال است و در فرصت‌های جدید قابل انتخاب است" checked={form.active} disabled={disabled} onChange={(active) => setForm({ ...form, active })} />
      </div>
      {props.mayManage ? (
        <div className={styles.actions}>
          <Button disabled={busy || !form.labelFa.trim() || !form.labelEn.trim()} onClick={() => void save()}>ذخیره‌ی دسته</Button>
        </div>
      ) : null}
    </div>
  );
}

const EMPTY_PRODUCT = { nameFa: "", nameEn: "", grade: "", standardReference: "" };

function ProductEditor(props: { categoryId: string; product: CatalogProduct | null; onChanged: () => void }) {
  const { product } = props;
  const [form, setForm] = useState(
    product
      ? { nameFa: product.nameFa, nameEn: product.nameEn, grade: product.grade ?? "", standardReference: product.standardReference ?? "" }
      : EMPTY_PRODUCT,
  );
  const start = useRef(form);
  useKeepsTypedText(form !== start.current && form !== EMPTY_PRODUCT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const prefix = product ? `product-${product.productId}` : "product-new";

  async function send(extra: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    const fields = { nameFa: form.nameFa, nameEn: form.nameEn, grade: form.grade || null, standardReference: form.standardReference || null };
    const result = product
      ? await marketFetch(`/catalog/products/${product.productId}`, { method: "POST", body: { rowVersion: product.rowVersion, ...fields, ...extra } })
      : await marketFetch("/catalog/products", { method: "POST", body: { categoryId: props.categoryId, ...fields } });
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

function Products(props: { categoryId: string; products: CatalogProduct[]; mayManage: boolean; onChanged: () => void }) {
  return (
    <div className={styles.stack}>
      {props.products.length === 0 ? <p className={styles.muted}>برای این دسته محصولی ثبت نشده است.</p> : null}
      <div>
        {props.products.map((p) => (
          <details className={styles.disclosure} key={`${p.productId}-${p.rowVersion}`}>
            <summary>
              <span>{p.nameFa}{p.grade ? <> · <span dir="ltr">{p.grade}</span></> : null}</span>
              <StatusTag tone={p.active ? "ok" : undefined}>{p.active ? "فعال" : "غیرفعال"}</StatusTag>
            </summary>
            <div className={styles.disclosureBody}>
              {props.mayManage ? (
                <ProductEditor categoryId={props.categoryId} product={p} onChanged={props.onChanged} />
              ) : (
                <dl className={styles.terms}>
                  <div><dt>نام انگلیسی</dt><dd dir="ltr">{p.nameEn}</dd></div>
                  <div><dt>مرجع استاندارد</dt><dd dir="ltr">{p.standardReference ?? "—"}</dd></div>
                </dl>
              )}
            </div>
          </details>
        ))}
      </div>
      {props.mayManage ? (
        <details className={styles.disclosure}>
          <summary>افزودن محصول یا گرید</summary>
          <div className={styles.disclosureBody}>
            <ProductEditor categoryId={props.categoryId} product={null} onChanged={props.onChanged} />
          </div>
        </details>
      ) : null}
    </div>
  );
}

function CategoryView(props: { id: string; capabilities: MarketCapabilities | null }) {
  const detail = useMarketLoad<CategoryDetail>(`/catalog/categories/${props.id}`);
  const catalog = useMarketLoad<Catalog>("/catalog");
  const mayManage = canRun(props.capabilities, "catalog.manage");
  const mayPublish = canRun(props.capabilities, "catalog.publish_template");
  const error = detail.error ?? catalog.error;
  if (error) return <StatusBanner tone="error">{error}</StatusBanner>;
  if (!detail.data || !catalog.data) return <p className={styles.muted} role="status">در حال بارگذاری…</p>;
  const { category, products, templates } = detail.data;
  const published = templates.find((t) => t.status === "published") ?? null;
  const draft = templates.find((t) => t.status === "draft") ?? null;
  const retired = templates.filter((t) => t.status === "retired");
  const reload = () => {
    detail.reload();
    catalog.reload();
  };
  return (
    <div className={styles.stack}>
      <p><Link href="/marketplace/catalog">بازگشت به کاتالوگ</Link></p>
      <Panel title={category.labelFa}>
        <CategoryForm key={`${category.rowVersion}-${mayManage}`} category={category} catalog={catalog.data} mayManage={mayManage} onChanged={reload} />
      </Panel>
      <Panel title="محصولات و گریدها">
        <Products categoryId={category.categoryId} products={products} mayManage={mayManage} onChanged={reload} />
      </Panel>
      <Panel title="قالب مشخصات منتشرشده">
        {published ? (
          <>
            <p className={styles.muted}>
              نسخه‌ی {marketNumber(published.versionNo)} · انتشار {marketTs(published.publishedAt)}. این نسخه تغییرناپذیر است و فرصت‌هایی که با آن ثبت شده‌اند همین نسخه را نگه می‌دارند.
            </p>
            <TemplateSummary template={published} catalog={catalog.data} />
          </>
        ) : (
          <StatusBanner tone="warning">برای این دسته قالبی منتشر نشده است؛ فرصت‌های این دسته قابل ثبت برای تأیید نیستند.</StatusBanner>
        )}
      </Panel>
      {mayManage ? (
        <Panel title={draft ? `پیش‌نویس نسخه‌ی ${marketNumber(draft.versionNo)}` : "پیش‌نویس نسخه‌ی بعدی"}>
          <p className={styles.muted}>
            {draft
              ? "تغییرات این پیش‌نویس تا زمان انتشار روی هیچ فرصتی اثر ندارد."
              : "پیش‌نویسی باز نیست. با ذخیره، نسخه‌ی بعدی بر پایه‌ی نسخه‌ی منتشرشده ایجاد می‌شود."}
          </p>
          <TemplateEditor
            key={draft ? `draft-${draft.rowVersion}` : `from-${published?.templateVersionId ?? "empty"}`}
            categoryId={category.categoryId}
            catalog={catalog.data}
            source={draft ?? published}
            hasDraft={draft !== null}
            mayPublish={mayPublish}
            onChanged={reload}
          />
        </Panel>
      ) : draft ? (
        <Panel title={`پیش‌نویس نسخه‌ی ${marketNumber(draft.versionNo)}`}>
          <TemplateSummary template={draft} catalog={catalog.data} />
          {mayPublish ? <TemplatePublisher key={draft.rowVersion} categoryId={category.categoryId} draft={draft} onChanged={reload} /> : null}
        </Panel>
      ) : null}
      {retired.length > 0 ? (
        <Panel title="نسخه‌های پیشین">
          {retired.map((t) => (
            <details className={styles.disclosure} key={t.templateVersionId}>
              <summary>
                <span>نسخه‌ی {marketNumber(t.versionNo)}</span>
                <small>{labelOf(TEMPLATE_STATUS_LABELS, t.status)} · انتشار {marketTs(t.publishedAt)}</small>
              </summary>
              <div className={styles.disclosureBody}>
                <TemplateSummary template={t} catalog={catalog.data!} />
              </div>
            </details>
          ))}
        </Panel>
      ) : null}
    </div>
  );
}

export default function MarketCatalogCategoryPage() {
  const router = useRouter();
  const id = typeof router.query.id === "string" ? router.query.id : null;
  const { capabilities, error } = useMarketCapabilities();
  // Hidden, not removed, while there is no session: typed text comes back with the records.
  const signedOut = useCommandHold().phase === "signed_out";
  return (
    <>
      <Head>
        <title>دسته‌ی محصول · همسو ادمین</title>
      </Head>
      <AdminShell title="دسته‌ی محصول" support="مشخصات دسته، محصولات و نسخه‌های قالب مشخصات فنی.">
        <MarketSectionLinks current="catalog" />
        <MarketGate command="catalog.read" capabilities={capabilities} error={error}>
          <div hidden={signedOut}>{id ? <CategoryView id={id} capabilities={capabilities} /> : null}</div>
        </MarketGate>
      </AdminShell>
    </>
  );
}
