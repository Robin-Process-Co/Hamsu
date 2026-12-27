import { useEffect, useState } from "react";
import { Button } from "../ui/Button";
import { TextArea, TextInput } from "../ui/Field";
import { StatusBanner } from "../ui/StatusBanner";
import {
  APPLICABILITY_LABELS, DATA_TYPE_LABELS, PARTY_LABELS, VISIBILITY_LABELS, labelOf, marketNumber,
} from "../../lib/market-admin-labels";
import type { Catalog, CatalogAttribute, CatalogRequirement, CatalogTemplate } from "../../lib/market-catalog-types";
import { useKeepsTypedText } from "../../lib/admin-command";
import { marketFetch } from "../../lib/use-market-admin";
import { CheckField, CodeChecks, SelectField, StatusTag } from "./CatalogControls";
import { RowToggleCell, useRowDetails } from "./RowDetails";
import styles from "./marketplace.module.css";

const NUMERIC = ["integer", "decimal", "numeric_range"];
const TEXT = ["short_text", "long_text"];
const SELECT = ["single_select", "multi_select"];
const choices = (map: Record<string, string>) => Object.entries(map).map(([value, label]) => ({ value, label }));

/** One option per line as `value | Persian label | English label`. */
function optionsText(attribute: CatalogAttribute): string {
  return (attribute.options ?? []).map((o) => `${o.value} | ${o.labelFa} | ${o.labelEn}`).join("\n");
}

function parseOptions(text: string) {
  return text
    .split("\n")
    .map((line) => line.split("|").map((part) => part.trim()))
    .filter((parts) => parts[0])
    .map(([value, labelFa, labelEn]) => ({ value, labelFa: labelFa ?? "", labelEn: labelEn ?? "" }));
}

/** `added` marks a row created in this editing session: it stays open while its key is being typed. */
type AttributeDraft = CatalogAttribute & { optionsText: string; maxLengthText: string; uid: number; added?: boolean };
type RequirementDraft = CatalogRequirement & { uid: number; added?: boolean };

let nextUid = 1;
const attributeDraft = (a: CatalogAttribute): AttributeDraft => ({
  ...a, optionsText: optionsText(a), maxLengthText: a.maxLength === null ? "" : String(a.maxLength), uid: nextUid++,
});
const blankAttribute = (): AttributeDraft => ({ added: true, ...attributeDraft({
  key: "", dataType: "short_text", labelFa: "", labelEn: "", helpFa: null, helpEn: null, unitLabel: null, required: false,
  minValue: null, maxValue: null, maxLength: null, options: null, displayOrder: 0,
  applicability: "organizer_specification", visibility: "public",
}) });
const blankRequirement = (): RequirementDraft => ({
  key: "", labelFa: "", labelEn: "", helpFa: null, helpEn: null, party: "organizer", required: false, displayOrder: 0, uid: nextUid++, added: true,
});

function move<T>(list: T[], index: number, delta: number): T[] {
  const target = index + delta;
  if (target < 0 || target >= list.length) return list;
  const next = [...list];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/** Read-only view of one template version: units, packaging, attributes and document requirements. */
export function TemplateSummary(props: { template: CatalogTemplate; catalog: Catalog }) {
  const { template, catalog } = props;
  const rows = useRowDetails();
  // The attribute list starts folded on a phone, where each row is a card, and open on wider screens.
  const [listOpen, setListOpen] = useState(false);
  useEffect(() => setListOpen(window.matchMedia("(min-width: 721px)").matches), []);
  const names = (codes: string[], entries: { code: string; labelFa: string }[]) =>
    codes.length === 0 ? "همه‌ی موارد فعال" : codes.map((code) => entries.find((e) => e.code === code)?.labelFa ?? code).join("، ");
  return (
    <div className={styles.stack}>
      <dl className={styles.terms}>
        <div><dt>واحدهای مقدار</dt><dd>{names(template.quantityUnits, catalog.units)}</dd></div>
        <div><dt>واحدهای قیمت</dt><dd>{names(template.priceUnits, catalog.units)}</dd></div>
        <div><dt>بسته‌بندی‌ها</dt><dd>{names(template.packagingCodes, catalog.packaging)}</dd></div>
      </dl>
      {template.attributes.length === 0 ? (
        <p className={styles.muted}>این نسخه ویژگی فنی ندارد.</p>
      ) : (
        <details className={styles.disclosure} open={listOpen} onToggle={(event) => setListOpen(event.currentTarget.open)}>
          <summary>
            <span>ویژگی‌های فنی</span>
            <small>{marketNumber(template.attributes.length)} ویژگی</small>
          </summary>
        <div className={styles.tableWrap} role="region" aria-label="ویژگی‌های فنی" tabIndex={0}>
          <table className={`${styles.table} ${styles.cards}`} role="table">
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader" scope="col">ویژگی</th>
                <th role="columnheader" scope="col">نوع</th>
                <th role="columnheader" scope="col">واحد</th>
                <th role="columnheader" scope="col">محدوده</th>
                <th role="columnheader" scope="col">کاربرد</th>
                <th role="columnheader" scope="col">الزام</th>
                <th role="columnheader" scope="col" className={styles.toggleCell}>جزئیات</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {template.attributes.map((a) => (
                <tr role="row" key={a.key} data-open={rows.isOpen(a.key)}>
                  <td role="cell" className={styles.cardTitle}>
                    {a.labelFa}
                    <br />
                    <small className={styles.muted} dir="ltr">{a.labelEn}</small>
                  </td>
                  <td role="cell" data-label="نوع">{labelOf(DATA_TYPE_LABELS, a.dataType)}</td>
                  <td role="cell" data-label="واحد" className={styles.extra}>{a.unitLabel ? <span dir="ltr">{a.unitLabel}</span> : "—"}</td>
                  <td role="cell" data-label="محدوده" className={styles.extra}>
                    {a.minValue !== null || a.maxValue !== null
                      ? `${a.minValue !== null ? marketNumber(a.minValue) : "…"} تا ${a.maxValue !== null ? marketNumber(a.maxValue) : "…"}`
                      : a.options
                        ? `${marketNumber(a.options.length)} گزینه`
                        : "—"}
                  </td>
                  <td role="cell" data-label="کاربرد" className={a.visibility !== "public" ? undefined : styles.extra}>
                    {labelOf(APPLICABILITY_LABELS, a.applicability)}
                    {a.visibility !== "public" ? <> <StatusTag tone="warn">محرمانه</StatusTag></> : null}
                  </td>
                  <td role="cell" data-label="الزام" className={a.required ? undefined : styles.extra}>{a.required ? "اجباری" : "اختیاری"}</td>
                  <RowToggleCell open={rows.isOpen(a.key)} onToggle={() => rows.toggle(a.key)} subject={a.labelFa} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </details>
      )}
      {template.documentRequirements.length > 0 ? (
        <div className={styles.tableWrap} role="region" aria-label="اسناد مورد نیاز" tabIndex={0}>
          <table className={`${styles.table} ${styles.cards}`} role="table">
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader" scope="col">سند</th>
                <th role="columnheader" scope="col">ارائه‌دهنده</th>
                <th role="columnheader" scope="col">الزام</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {template.documentRequirements.map((d) => (
                <tr role="row" key={d.key}>
                  <td role="cell" className={styles.cardTitle}>{d.labelFa}</td>
                  <td role="cell" data-label="ارائه‌دهنده">{labelOf(PARTY_LABELS, d.party)}</td>
                  <td role="cell" data-label="الزام">{d.required ? "اجباری" : "اختیاری"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className={styles.muted}>این نسخه سند الزامی یا درخواستی ندارد.</p>
      )}
    </div>
  );
}

function AttributeForm(props: { value: AttributeDraft; index: number; onChange: (value: AttributeDraft) => void }) {
  const a = props.value;
  const set = (change: Partial<AttributeDraft>) => props.onChange({ ...a, ...change });
  const id = (name: string) => `attr-${a.uid}-${name}`;
  const participant = a.applicability === "participant_requirement";
  return (
    <div className={styles.formGrid}>
      <TextInput id={id("fa")} label="نام فارسی" value={a.labelFa} maxLength={150} onChange={(e) => set({ labelFa: e.target.value })} />
      <TextInput id={id("en")} label="نام انگلیسی" ltr value={a.labelEn} maxLength={150} onChange={(e) => set({ labelEn: e.target.value })} />
      <TextInput id={id("key")} label="کلید" ltr hint="حروف کوچک انگلیسی، رقم و زیرخط؛ در هر نسخه یکتا." value={a.key} maxLength={60} onChange={(e) => set({ key: e.target.value })} />
      <SelectField id={id("type")} label="نوع داده" value={a.dataType} onChange={(dataType) => set({ dataType })} options={choices(DATA_TYPE_LABELS)} />
      <SelectField
        id={id("applicability")}
        label="کاربرد"
        hint="مشخصات کالا را برگزارکننده پر می‌کند؛ الزام شرکت‌کننده را هر شرکت‌کننده پیش از پیشنهاد تأیید می‌کند."
        value={a.applicability}
        onChange={(applicability) => set({ applicability, ...(applicability === "participant_requirement" ? { visibility: "public" } : {}) })}
        options={choices(APPLICABILITY_LABELS)}
      />
      <SelectField
        id={id("visibility")}
        label="نمایش"
        value={a.visibility}
        disabled={participant}
        onChange={(visibility) => set({ visibility })}
        options={choices(VISIBILITY_LABELS)}
      />
      <TextInput id={id("unit")} label="واحد اندازه‌گیری (اختیاری)" ltr value={a.unitLabel ?? ""} maxLength={30} onChange={(e) => set({ unitLabel: e.target.value || null })} />
      {NUMERIC.includes(a.dataType) ? (
        <>
          <TextInput id={id("min")} label="حداقل (اختیاری)" ltr inputMode="decimal" value={a.minValue ?? ""} onChange={(e) => set({ minValue: e.target.value || null })} />
          <TextInput id={id("max")} label="حداکثر (اختیاری)" ltr inputMode="decimal" value={a.maxValue ?? ""} onChange={(e) => set({ maxValue: e.target.value || null })} />
        </>
      ) : null}
      {TEXT.includes(a.dataType) ? (
        <TextInput id={id("len")} label="حداکثر طول (اختیاری)" ltr inputMode="numeric" value={a.maxLengthText} onChange={(e) => set({ maxLengthText: e.target.value })} />
      ) : null}
      {SELECT.includes(a.dataType) ? (
        <div className={styles.wide}>
          <TextArea
            id={id("options")}
            label="گزینه‌ها"
            hint="هر گزینه در یک سطر: کد | نام فارسی | نام انگلیسی"
            rows={4}
            value={a.optionsText}
            onChange={(e) => set({ optionsText: e.target.value })}
          />
        </div>
      ) : null}
      <TextInput id={id("helpfa")} label="راهنمای فارسی (اختیاری)" value={a.helpFa ?? ""} maxLength={500} onChange={(e) => set({ helpFa: e.target.value || null })} />
      <TextInput id={id("helpen")} label="راهنمای انگلیسی (اختیاری)" ltr value={a.helpEn ?? ""} maxLength={500} onChange={(e) => set({ helpEn: e.target.value || null })} />
      <CheckField label="پر کردن این ویژگی اجباری است" checked={a.required} onChange={(required) => set({ required })} />
    </div>
  );
}

/**
 * Editor of a category's draft template. Saving never touches the published version; the
 * draft takes effect only when it is published, and only for opportunities submitted later.
 */
/**
 * Publication by the second operator (Decision D-150): the draft is shown read-only and can be
 * published by an operator who did not write it. The service decides; a refusal is shown here.
 */
export function TemplatePublisher(props: { categoryId: string; draft: CatalogTemplate; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function publish() {
    if (!window.confirm("این نسخه منتشر شود؟ پس از انتشار تغییرناپذیر است و فرصت‌های تازه با آن ثبت می‌شوند.")) return;
    setBusy(true);
    setError(null);
    const result = await marketFetch(`/catalog/categories/${props.categoryId}/publish`, { method: "POST", body: { rowVersion: props.draft.rowVersion } });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    props.onChanged();
  }
  return (
    <div className={styles.stack}>
      {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
      <div className={styles.actions}>
        <Button disabled={busy} onClick={() => void publish()}>انتشار این نسخه</Button>
      </div>
      <p className={styles.muted}>پیش از انتشار، ویژگی‌ها و سندهای بالا را بازبینی کنید. نویسنده یا ویرایشگر این نسخه نمی‌تواند آن را منتشر کند.</p>
    </div>
  );
}

export function TemplateEditor(props: {
  categoryId: string;
  catalog: Catalog;
  /** The current draft, or the published version used as the starting point of a new draft. */
  source: CatalogTemplate | null;
  hasDraft: boolean;
  mayPublish: boolean;
  onChanged: () => void;
}) {
  const { source } = props;
  const [quantityUnits, setQuantityUnits] = useState<string[]>(source?.quantityUnits ?? []);
  const [priceUnits, setPriceUnits] = useState<string[]>(source?.priceUnits ?? []);
  const [packagingCodes, setPackagingCodes] = useState<string[]>(source?.packagingCodes ?? []);
  const [attributes, setAttributes] = useState<AttributeDraft[]>(() => (source?.attributes ?? []).map(attributeDraft));
  const [requirements, setRequirements] = useState<RequirementDraft[]>(() =>
    (source?.documentRequirements ?? []).map((d) => ({ ...d, uid: nextUid++ })),
  );
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  useKeepsTypedText(dirty);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const touch = () => {
    setDirty(true);
    setDone(null);
  };
  const setAttribute = (index: number, value: AttributeDraft) => {
    setAttributes(attributes.map((a, i) => (i === index ? value : a)));
    touch();
  };
  const setRequirement = (index: number, change: Partial<RequirementDraft>) => {
    setRequirements(requirements.map((d, i) => (i === index ? { ...d, ...change } : d)));
    touch();
  };

  async function save() {
    setBusy(true);
    setError(null);
    setDone(null);
    const body = {
      ...(props.hasDraft && source ? { rowVersion: source.rowVersion } : {}),
      quantityUnits,
      priceUnits,
      packagingCodes,
      attributes: attributes.map(({ optionsText: text, maxLengthText, uid: _uid, added: _added, ...a }, index) => ({
        ...a,
        displayOrder: index * 10,
        minValue: NUMERIC.includes(a.dataType) ? a.minValue : null,
        maxValue: NUMERIC.includes(a.dataType) ? a.maxValue : null,
        maxLength: TEXT.includes(a.dataType) && maxLengthText.trim() ? Number(maxLengthText) : null,
        options: SELECT.includes(a.dataType) ? parseOptions(text) : null,
      })),
      documentRequirements: requirements.map(({ uid: _uid, added: _added, ...d }, index) => ({ ...d, displayOrder: index * 10 })),
    };
    const result = await marketFetch(`/catalog/categories/${props.categoryId}/template`, { method: "POST", body });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setDirty(false);
    setDone("پیش‌نویس ذخیره شد. تا زمان انتشار، نسخه‌ی منتشرشده بدون تغییر می‌ماند.");
    props.onChanged();
  }

  async function publish() {
    if (!source || !props.hasDraft) return;
    setBusy(true);
    setError(null);
    const result = await marketFetch(`/catalog/categories/${props.categoryId}/publish`, { method: "POST", body: { rowVersion: source.rowVersion } });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    props.onChanged();
  }

  const units = (kind: string) => props.catalog.units.filter((u) => u.kind === kind);
  return (
    <div className={styles.stack}>
      {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
      {done ? <StatusBanner tone="success">{done}</StatusBanner> : null}
      <CodeChecks legend="واحدهای مقدار مجاز" entries={units("quantity")} value={quantityUnits} onChange={(v) => { setQuantityUnits(v); touch(); }} hint="اگر هیچ موردی انتخاب نشود، همه‌ی واحدهای فعال مجازند." />
      <CodeChecks legend="واحدهای قیمت مجاز" entries={units("price")} value={priceUnits} onChange={(v) => { setPriceUnits(v); touch(); }} />
      <CodeChecks legend="بسته‌بندی‌های مجاز" entries={props.catalog.packaging} value={packagingCodes} onChange={(v) => { setPackagingCodes(v); touch(); }} />

      <div>
        <h3 className={styles.sectionTitle}>ویژگی‌های فنی</h3>
        {attributes.length === 0 ? <p className={styles.muted}>ویژگی‌ای تعریف نشده است.</p> : null}
        {attributes.map((a, index) => (
          <details className={styles.disclosure} key={a.uid} open={a.added === true}>
            <summary>
              <span>{a.labelFa || "ویژگی جدید"}</span>
              <small>{labelOf(DATA_TYPE_LABELS, a.dataType)} · {labelOf(APPLICABILITY_LABELS, a.applicability)}{a.required ? " · اجباری" : ""}</small>
            </summary>
            <div className={styles.disclosureBody}>
              <AttributeForm value={a} index={index} onChange={(value) => setAttribute(index, value)} />
              <div className={styles.actions}>
                <Button variant="secondary" disabled={index === 0} onClick={() => { setAttributes(move(attributes, index, -1)); touch(); }}>انتقال به بالا</Button>
                <Button variant="secondary" disabled={index === attributes.length - 1} onClick={() => { setAttributes(move(attributes, index, 1)); touch(); }}>انتقال به پایین</Button>
                <Button variant="danger" onClick={() => { setAttributes(attributes.filter((_, i) => i !== index)); touch(); }}>حذف از پیش‌نویس</Button>
              </div>
            </div>
          </details>
        ))}
        <div className={styles.actions}>
          <Button variant="secondary" onClick={() => { setAttributes([...attributes, blankAttribute()]); touch(); }}>افزودن ویژگی</Button>
        </div>
      </div>

      <div>
        <h3 className={styles.sectionTitle}>اسناد مورد نیاز</h3>
        {requirements.length === 0 ? <p className={styles.muted}>سندی تعریف نشده است.</p> : null}
        {requirements.map((d, index) => (
          <details className={styles.disclosure} key={d.uid} open={d.added === true}>
            <summary>
              <span>{d.labelFa || "سند جدید"}</span>
              <small>{labelOf(PARTY_LABELS, d.party)}{d.required ? " · اجباری" : " · اختیاری"}</small>
            </summary>
            <div className={styles.disclosureBody}>
              <div className={styles.formGrid}>
                <TextInput id={`req-${d.uid}-fa`} label="نام فارسی" value={d.labelFa} maxLength={150} onChange={(e) => setRequirement(index, { labelFa: e.target.value })} />
                <TextInput id={`req-${d.uid}-en`} label="نام انگلیسی" ltr value={d.labelEn} maxLength={150} onChange={(e) => setRequirement(index, { labelEn: e.target.value })} />
                <TextInput id={`req-${d.uid}-key`} label="کلید" ltr value={d.key} maxLength={60} onChange={(e) => setRequirement(index, { key: e.target.value })} />
                <SelectField id={`req-${d.uid}-party`} label="ارائه‌دهنده" value={d.party} onChange={(party) => setRequirement(index, { party })} options={choices(PARTY_LABELS)} />
                <CheckField label="ارائه‌ی این سند اجباری است" checked={d.required} onChange={(required) => setRequirement(index, { required })} />
              </div>
              <div className={styles.actions}>
                <Button variant="danger" onClick={() => { setRequirements(requirements.filter((_, i) => i !== index)); touch(); }}>حذف از پیش‌نویس</Button>
              </div>
            </div>
          </details>
        ))}
        <div className={styles.actions}>
          <Button variant="secondary" onClick={() => { setRequirements([...requirements, blankRequirement()]); touch(); }}>افزودن سند</Button>
        </div>
      </div>

      <div className={styles.actions}>
        <Button disabled={busy || (!dirty && props.hasDraft)} onClick={() => void save()}>ذخیره‌ی پیش‌نویس</Button>
        {props.mayPublish ? (
          <Button variant="secondary" disabled={busy || dirty || !props.hasDraft} onClick={() => void publish()}>
            انتشار این نسخه
          </Button>
        ) : null}
      </div>
      {props.mayPublish && props.hasDraft && dirty ? <p className={styles.muted}>برای انتشار، ابتدا تغییرات را ذخیره کنید.</p> : null}
      {!props.mayPublish ? <p className={styles.muted}>انتشار قالب به مجوز جداگانه نیاز دارد.</p> : null}
      <p className={styles.muted}>نویسنده یا ویرایشگر یک نسخه نمی‌تواند همان نسخه را منتشر کند؛ انتشار را کاربر دیگری انجام می‌دهد.</p>
    </div>
  );
}
