import { useState } from "react";
import { Button } from "../ui/Button";
import { TextArea } from "../ui/Field";
import { StatusBanner } from "../ui/StatusBanner";
import {
  REVIEW_STATUS_LABELS, SCAN_STATUS_LABELS, labelOf, marketBytes, marketNumber, marketTs,
} from "../../lib/market-admin-labels";
import { useCommandHold, useKeepsTypedText } from "../../lib/admin-command";
import { marketFetch, useMarketLoad } from "../../lib/use-market-admin";
import { StatusTag } from "./CatalogControls";
import styles from "./marketplace.module.css";

type Label = { labelFa: string; labelEn: string };
type SnapshotAttribute = Label & {
  key: string;
  dataType: string;
  unitLabel: string | null;
  required: boolean;
  options: Array<Label & { value: string }> | null;
  visibility: string;
  value?: unknown;
};

export type Specification = {
  templateVersionNo: number;
  category: Label & { path: Label[] };
  product: { nameFa: string; nameEn: string; grade: string | null; standardReference: string | null } | null;
  packaging: Label | null;
  deliveryBasis: (Label & { scope: string }) | null;
  attributes: SnapshotAttribute[];
  participantRequirements: SnapshotAttribute[];
  documentRequirements: Array<Label & { key: string; party: string; required: boolean }>;
};

export type DeliveryTerms = {
  standardReference: string | null;
  producer: string | null;
  deliveryScope: string | null;
  deliveryCountry: string | null;
  deliveryProvince: string | null;
  deliveryCity: string | null;
  deliveryLocation: string | null;
  deliveryStart: string | null;
  deliveryEnd: string | null;
  partialDeliveryAllowed: boolean | null;
  inspectionRequirements: string | null;
  qualityCertificates: string | null;
  goodsPaymentTerms: string | null;
};

const DAY = new Intl.DateTimeFormat("fa-IR-u-ca-persian", { dateStyle: "medium", timeZone: "UTC" });
const day = (iso: string | null) => (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? DAY.format(new Date(`${iso}T00:00:00Z`)) : null);

/** A stored attribute value as text: option labels for selections, a range as "a تا b". */
export function specificationValue(attribute: SnapshotAttribute): string {
  const value = attribute.value;
  if (value === undefined || value === null || value === "") return "—";
  const option = (v: unknown) => attribute.options?.find((o) => o.value === v)?.labelFa ?? String(v);
  if (Array.isArray(value)) return value.map(option).join("، ");
  if (typeof value === "boolean") return value ? "بله" : "خیر";
  if (typeof value === "object") {
    const range = value as { min?: unknown; max?: unknown };
    return `${marketNumber(String(range.min ?? ""))} تا ${marketNumber(String(range.max ?? ""))}`;
  }
  if (attribute.dataType === "single_select") return option(value);
  if (attribute.dataType === "date") return day(String(value)) ?? String(value);
  if (attribute.dataType === "integer" || attribute.dataType === "decimal") return marketNumber(String(value));
  return String(value);
}

function Row(props: { label: string; value: string | null | undefined; confidential?: boolean }) {
  if (!props.value) return null;
  return (
    <div>
      <dt>
        {props.label}
        {props.confidential ? <> <StatusTag tone="warn">محرمانه</StatusTag></> : null}
      </dt>
      <dd>{props.value}</dd>
    </div>
  );
}

/** The specification bound at submission and the delivery terms, as the reviewer must check them. */
export function SpecificationReview(props: { specification: Specification | null; terms: DeliveryTerms }) {
  const { specification: spec, terms } = props;
  const place = [terms.deliveryCountry, terms.deliveryProvince, terms.deliveryCity].filter(Boolean).join("، ");
  const window = terms.deliveryStart || terms.deliveryEnd ? `${day(terms.deliveryStart) ?? "…"} تا ${day(terms.deliveryEnd) ?? "…"}` : null;
  return (
    <div className={styles.stack}>
      {spec ? (
        <dl className={styles.terms}>
          <Row label="دسته" value={[...spec.category.path.map((p) => p.labelFa), spec.category.labelFa].join(" › ")} />
          <Row label="محصول" value={spec.product ? `${spec.product.nameFa}${spec.product.grade ? ` · ${spec.product.grade}` : ""}` : null} />
          <Row label="نسخه‌ی قالب مشخصات" value={marketNumber(spec.templateVersionNo)} />
          <Row label="بسته‌بندی" value={spec.packaging?.labelFa} />
          <Row label="مرجع استاندارد" value={terms.standardReference} />
          <Row label="تولیدکننده" value={terms.producer} confidential />
        </dl>
      ) : (
        <StatusBanner tone="info">این فرصت هنوز برای تأیید ثبت نشده و نسخه‌ی قالب به آن متصل نیست.</StatusBanner>
      )}
      {spec && spec.attributes.length > 0 ? (
        <div className={styles.tableWrap} role="region" aria-label="مشخصات فنی" tabIndex={0}>
          <table className={`${styles.table} ${styles.cards} ${styles.factRows}`} role="table">
            <caption>مشخصات فنی کالا</caption>
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader" scope="col">ویژگی</th>
                <th role="columnheader" scope="col">مقدار</th>
                <th role="columnheader" scope="col">واحد</th>
                <th role="columnheader" scope="col">نمایش</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {spec.attributes.map((a) => (
                <tr role="row" key={a.key}>
                  <td role="cell" className={styles.cardTitle}>{a.labelFa}</td>
                  <td role="cell" data-label="مقدار" className={styles.wrap}>{specificationValue(a)}</td>
                  <td role="cell" data-label="واحد" className={a.unitLabel ? undefined : styles.factEmpty}>{a.unitLabel ? <span dir="ltr">{a.unitLabel}</span> : "—"}</td>
                  <td role="cell" data-label="نمایش" className={a.visibility === "public" ? styles.factEmpty : undefined}>{a.visibility === "public" ? "عمومی" : <StatusTag tone="warn">محرمانه</StatusTag>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {spec && spec.participantRequirements.length > 0 ? (
        <div>
          <h3 className={styles.sectionTitle}>الزامات شرکت‌کننده</h3>
          <ul>
            {spec.participantRequirements.map((r) => (
              <li key={r.key}>{r.labelFa}{r.required ? " (اجباری)" : " (اختیاری)"}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <div>
        <h3 className={styles.sectionTitle}>شرایط تحویل و تجاری (اطلاعی)</h3>
        <dl className={styles.terms}>
          <Row label="نوع تحویل" value={terms.deliveryScope === "domestic" ? "داخلی" : terms.deliveryScope === "international" ? "بین‌المللی" : null} />
          <Row label="مبنای تحویل" value={spec?.deliveryBasis?.labelFa} />
          <Row label="محل تحویل" value={place || null} />
          <Row label="نشانی دقیق تحویل" value={terms.deliveryLocation} confidential />
          <Row label="بازه‌ی تحویل" value={window} />
          <Row label="تحویل بخشی" value={terms.partialDeliveryAllowed === null ? null : terms.partialDeliveryAllowed ? "مجاز" : "غیرمجاز"} />
          <Row label="الزامات بازرسی" value={terms.inspectionRequirements} />
          <Row label="گواهی‌های کیفیت" value={terms.qualityCertificates} />
          <Row label="شرایط پرداخت بهای کالا" value={terms.goodsPaymentTerms} />
        </dl>
      </div>
    </div>
  );
}

type AdminDocument = {
  documentId: string;
  kind: "opportunity" | "offer";
  requirementKey: string | null;
  title: string | null;
  contentType: string;
  sizeBytes: number;
  filename: string;
  scanStatus: string;
  reviewStatus: string;
  reviewReason: string | null;
  inherited: boolean;
  uploadedAt: string;
  ownerPartyId: string;
};

function DocumentCard(props: { item: AdminDocument; pending: boolean; onChanged: () => void }) {
  const { item } = props;
  const signedOut = useCommandHold().phase === "signed_out";
  const [reason, setReason] = useState("");
  useKeepsTypedText(reason !== "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clean = item.scanStatus === "clean";
  const reviewable = props.pending && item.kind === "opportunity" && clean;

  async function review(decision: "approved" | "rejected") {
    const text = reason.trim();
    if (decision === "rejected" && (text.length < 3 || text.length > 2000)) {
      setError("برای رد سند، ثبت دلیل (۳ تا ۲۰۰۰ نویسه) الزامی است.");
      return;
    }
    setBusy(true);
    setError(null);
    const result = await marketFetch(`/documents/${item.documentId}/decision`, {
      method: "POST",
      body: { decision, reason: decision === "rejected" ? text : undefined },
    });
    setBusy(false);
    if (!result.ok) setError(result.message);
    else props.onChanged();
  }

  // Without a session only a typed reason is shown, not the document it is about.
  if (signedOut) {
    return reason === "" ? null : (
      <TextArea label="دلیل رد (فقط برای رد)" rows={2} maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} />
    );
  }
  return (
    <details className={styles.disclosure}>
      <summary>
        <span>{item.title || item.filename}</span>
        <StatusTag tone={clean ? "ok" : item.scanStatus === "infected" ? "bad" : "warn"}>{labelOf(SCAN_STATUS_LABELS, item.scanStatus)}</StatusTag>
        {item.kind === "opportunity" ? (
          <StatusTag tone={item.reviewStatus === "approved" ? "ok" : item.reviewStatus === "rejected" ? "bad" : "warn"}>
            {labelOf(REVIEW_STATUS_LABELS, item.reviewStatus)}
          </StatusTag>
        ) : null}
      </summary>
      <div className={styles.disclosureBody}>
        {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        <dl className={styles.terms}>
          <div><dt>نام فایل</dt><dd dir="ltr" className={styles.mono}>{item.filename}</dd></div>
          <div><dt>نوع و حجم</dt><dd><span dir="ltr">{item.contentType}</span> · {marketBytes(item.sizeBytes)}</dd></div>
          <div><dt>بارگذاری</dt><dd>{marketTs(item.uploadedAt)}</dd></div>
          {item.requirementKey ? <div><dt>سند درخواستی</dt><dd className={styles.mono}>{item.requirementKey}</dd></div> : null}
          {item.kind === "offer" ? <div><dt>شناسه‌ی شرکت‌کننده</dt><dd className={styles.mono}>{item.ownerPartyId}</dd></div> : null}
          {item.inherited ? <div><dt>منشأ</dt><dd>به‌ارث‌رسیده از فرصت مادر</dd></div> : null}
          {item.reviewReason ? <div><dt>دلیل رد</dt><dd>{item.reviewReason}</dd></div> : null}
        </dl>
        <div className={styles.actions}>
          {clean ? (
            <a className={styles.textButton} style={{ display: "inline-flex", alignItems: "center", textDecoration: "none" }} href={`/api/marketplace/documents/${item.documentId}/content`}>
              دریافت فایل
            </a>
          ) : (
            <span className={styles.muted}>فایل تا پایان موفق پویش ضدویروس قابل دریافت نیست.</span>
          )}
        </div>
        {reviewable ? (
          <>
            <TextArea
              id={`doc-reason-${item.documentId}`}
              label="دلیل رد (فقط برای رد)"
              hint="بررسی کنید سند نام، نشان، مهر یا نشانی برگزارکننده را آشکار نکند."
              rows={2}
              maxLength={2000}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            <div className={styles.actions}>
              <Button disabled={busy || item.reviewStatus === "approved"} onClick={() => void review("approved")}>تأیید محتوای سند</Button>
              <Button variant="secondary" disabled={busy} onClick={() => void review("rejected")}>رد سند</Button>
            </div>
          </>
        ) : null}
      </div>
    </details>
  );
}

/**
 * Document review for one opportunity. Organizer documents are approved or rejected one by
 * one before publication; participant evidence is listed for supervision only.
 */
export function DocumentReview(props: { opportunityId: string; pending: boolean }) {
  const { data, loading, error, reload } = useMarketLoad<{ items: AdminDocument[] }>(`/documents?opportunityId=${props.opportunityId}`);
  const signedOut = useCommandHold().phase === "signed_out";
  if (error) return <StatusBanner tone="error">{error}</StatusBanner>;
  if (loading && !data) return <p className={styles.muted} role="status">در حال بارگذاری…</p>;
  if (!data) return null;
  const organizer = data.items.filter((d) => d.kind === "opportunity");
  const participant = data.items.filter((d) => d.kind === "offer");
  const open = organizer.filter((d) => d.reviewStatus !== "approved").length;
  return (
    <div className={styles.stack}>
      {signedOut ? <p className={styles.muted}>فهرست اسناد پس از ورود دوباره نمایش داده می‌شود.</p> : null}
      {organizer.length === 0 ? (signedOut ? null :
        <p className={styles.muted}>برگزارکننده سندی پیوست نکرده است.</p>
      ) : (
        <>
          {props.pending && open > 0 && !signedOut ? (
            <StatusBanner tone="warning">
              {marketNumber(open)} سند هنوز تأیید نشده است. تا تأیید همه‌ی اسناد، انتشار فرصت قابل تأیید نیست.
            </StatusBanner>
          ) : null}
          <div>
            {organizer.map((item) => (
              <DocumentCard key={`${item.documentId}-${item.reviewStatus}`} item={item} pending={props.pending} onChanged={reload} />
            ))}
          </div>
        </>
      )}
      {participant.length > 0 && !signedOut ? (
        <div>
          <h3 className={styles.sectionTitle}>مدارک شرکت‌کنندگان ({marketNumber(participant.length)})</h3>
          <p className={styles.muted}>این مدارک به برگزارکننده و سایر شرکت‌کنندگان نمایش داده نمی‌شود.</p>
          {participant.map((item) => (
            <DocumentCard key={item.documentId} item={item} pending={false} onChanged={reload} />
          ))}
        </div>
      ) : null}
    </div>
  );
}


