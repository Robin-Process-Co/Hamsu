import { useEffect, useState } from "react";
import { Button } from "../ui/Button";
import { TextArea } from "../ui/Field";
import { StatusBanner } from "../ui/StatusBanner";
import {
  REVIEW_STATUS_LABELS, SCAN_STATUS_LABELS, labelOf, marketBytes, marketNumber, marketTs,
} from "../../lib/market-admin-labels";
import { useCommandHold, useKeepsTypedText } from "../../lib/admin-command";
import { marketFetch, useMarketLoad } from "../../lib/use-market-admin";
import { Fact, Facts, Openable } from "../ui/Record";
import { Status, type StatusTone } from "../ui/Status";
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
  return <Fact label={props.confidential ? `${props.label} (محرمانه)` : props.label}>{props.value}</Fact>;
}

/** The specification bound at submission and the delivery terms, as the reviewer must check them. */
export function SpecificationReview(props: { specification: Specification | null; terms: DeliveryTerms }) {
  const { specification: spec, terms } = props;
  const place = [terms.deliveryCountry, terms.deliveryProvince, terms.deliveryCity].filter(Boolean).join("، ");
  const window = terms.deliveryStart || terms.deliveryEnd ? `${day(terms.deliveryStart) ?? "…"} تا ${day(terms.deliveryEnd) ?? "…"}` : null;
  return (
    <div className={styles.stack}>
      {spec ? (
        <Facts>
          <Row label="دسته" value={[...spec.category.path.map((p) => p.labelFa), spec.category.labelFa].join("، ")} />
          <Row label="محصول" value={spec.product ? `${spec.product.nameFa}${spec.product.grade ? `، گرید ${spec.product.grade}` : ""}` : null} />
          <Row label="بسته‌بندی" value={spec.packaging?.labelFa} />
          <Row label="مرجع استاندارد" value={terms.standardReference} />
          <Row label="تولیدکننده" value={terms.producer} confidential />
          <Row label="نسخهٔ قالب مشخصات" value={marketNumber(spec.templateVersionNo)} />
        </Facts>
      ) : (
        <StatusBanner tone="info">این فرصت هنوز برای تأیید ثبت نشده و نسخهٔ قالب به آن متصل نیست.</StatusBanner>
      )}
      {spec && spec.attributes.length > 0 ? (
        <>
          <h2 className={styles.sectionTitle}>مشخصات فنی</h2>
          <Facts>
            {spec.attributes.map((a) => (
              <Fact key={a.key} label={a.visibility === "public" ? a.labelFa : `${a.labelFa} (محرمانه)`}>
                {specificationValue(a)}{a.unitLabel ? <> <bdi dir="ltr">{a.unitLabel}</bdi></> : null}
              </Fact>
            ))}
          </Facts>
        </>
      ) : null}
      {spec && spec.participantRequirements.length > 0 ? (
        <>
          <h2 className={styles.sectionTitle}>الزامات شرکت‌کننده</h2>
          <Facts>
            {spec.participantRequirements.map((q) => (
              <Fact key={q.key} label={q.labelFa}>{q.required ? "اجباری" : "اختیاری"}</Fact>
            ))}
          </Facts>
        </>
      ) : null}
      <h2 className={styles.sectionTitle}>شرایط تحویل و تجاری</h2>
      <Facts>
        <Row label="نوع تحویل" value={terms.deliveryScope === "domestic" ? "داخلی" : terms.deliveryScope === "international" ? "بین‌المللی" : null} />
        <Row label="مبنای تحویل" value={spec?.deliveryBasis?.labelFa} />
        <Row label="محل تحویل" value={place || null} />
        <Row label="نشانی دقیق تحویل" value={terms.deliveryLocation} confidential />
        <Row label="بازهٔ تحویل" value={window} />
        <Row label="تحویل بخشی" value={terms.partialDeliveryAllowed === null ? null : terms.partialDeliveryAllowed ? "مجاز" : "غیرمجاز"} />
        <Row label="الزامات بازرسی" value={terms.inspectionRequirements} />
        <Row label="گواهی‌های کیفیت" value={terms.qualityCertificates} />
        <Row label="شرایط پرداخت بهای کالا" value={terms.goodsPaymentTerms} />
      </Facts>
      <p className={styles.muted}>شرایط تحویل و تجاری جنبهٔ اطلاع‌رسانی دارد.</p>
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

  const scan = `پویش ضدویروس: ${labelOf(SCAN_STATUS_LABELS, item.scanStatus)}`;
  // An organizer document shows its review; evidence of a participant is not reviewed here, so it shows its scan.
  const tone: StatusTone = item.scanStatus === "infected" ? "bad" : item.kind === "offer" ? (clean ? "good" : "wait")
    : item.reviewStatus === "approved" ? "good" : item.reviewStatus === "rejected" ? "bad" : "wait";
  const state = <Status tone={tone}>{item.kind === "offer" || item.scanStatus === "infected" ? labelOf(SCAN_STATUS_LABELS, item.scanStatus) : labelOf(REVIEW_STATUS_LABELS, item.reviewStatus)}</Status>;
  return (
    <Openable name={item.title || item.filename} sub={scan} state={state}>
        {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        <Facts>
          <Fact label="نام فایل" code="long">{item.filename}</Fact>
          <Fact label="نوع" code="short">{item.contentType}</Fact>
          <Fact label="حجم">{marketBytes(item.sizeBytes)}</Fact>
          <Fact label="بارگذاری">{marketTs(item.uploadedAt)}</Fact>
          {item.requirementKey ? <Fact label="سند درخواستی" code="short">{item.requirementKey}</Fact> : null}
          {item.kind === "offer" ? <Fact label="شناسهٔ شرکت‌کننده" code="long">{item.ownerPartyId}</Fact> : null}
          {item.inherited ? <Fact label="منشأ">به‌ارث‌رسیده از فرصت مادر</Fact> : null}
          {item.reviewReason ? <Fact label="دلیل رد">{item.reviewReason}</Fact> : null}
        </Facts>
        <div className={styles.actions}>
          {clean ? (
            <a className={styles.download} href={`/api/marketplace/documents/${item.documentId}/content`}>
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
    </Openable>
  );
}

/**
 * Document review for one opportunity. Organizer documents are approved or rejected one by
 * one before publication; participant evidence is listed for supervision only.
 */
export function DocumentReview(props: { opportunityId: string; pending: boolean; onOpenCount: (count: number) => void }) {
  const { data, loading, error, reload } = useMarketLoad<{ items: AdminDocument[] }>(`/documents?opportunityId=${props.opportunityId}`);
  const signedOut = useCommandHold().phase === "signed_out";
  const { onOpenCount } = props;
  const waiting = props.pending && data ? data.items.filter((d) => d.kind === "opportunity" && d.reviewStatus !== "approved").length : 0;
  useEffect(() => onOpenCount(waiting), [onOpenCount, waiting]);
  if (error) return <StatusBanner tone="error">{error}</StatusBanner>;
  if (loading && !data) return <p className={styles.muted} role="status">در حال بارگذاری…</p>;
  if (!data) return null;
  const organizer = data.items.filter((d) => d.kind === "opportunity");
  const participant = data.items.filter((d) => d.kind === "offer");
  const open = organizer.filter((d) => d.reviewStatus !== "approved").length;
  return (
    <>
    {signedOut ? <p className={styles.muted}>اسناد و دلیلی که نوشته‌اید پس از ورود دوباره نمایش داده می‌شوند.</p> : null}
    {/* Hidden, not removed: an open card and the reason typed in it come back as they were. */}
    <div hidden={signedOut}>
    <div className={styles.stack}>
      {organizer.length === 0 ? (
        <p className={styles.muted}>برگزارکننده سندی پیوست نکرده است.</p>
      ) : (
        <>
          {props.pending && open > 0 ? (
            <StatusBanner tone="warning">
              {marketNumber(open)} سند هنوز تأیید نشده است. تا تأیید همهٔ اسناد، انتشار فرصت قابل تأیید نیست.
            </StatusBanner>
          ) : null}
          <div>
            {organizer.map((item) => (
              <DocumentCard key={`${item.documentId}-${item.reviewStatus}`} item={item} pending={props.pending} onChanged={reload} />
            ))}
          </div>
        </>
      )}
      {participant.length > 0 ? (
        <div>
          <h2 className={styles.sectionTitle}>مدارک شرکت‌کنندگان ({marketNumber(participant.length)})</h2>
          <p className={styles.muted}>این مدارک به برگزارکننده و سایر شرکت‌کنندگان نمایش داده نمی‌شود.</p>
          {participant.map((item) => (
            <DocumentCard key={item.documentId} item={item} pending={false} onChanged={reload} />
          ))}
        </div>
      ) : null}
    </div>
    </div>
    </>
  );
}
