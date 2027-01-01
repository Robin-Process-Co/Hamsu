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
import { Group, SheetBody, Term, Terms } from "../ui/Sheet";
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

/** The specification bound at submission and the delivery terms, as the reviewer must check them. */
export function SpecificationReview(props: { specification: Specification | null; terms: DeliveryTerms }) {
  const { specification: spec, terms } = props;
  const place = [terms.deliveryCountry, terms.deliveryProvince, terms.deliveryCity].filter(Boolean).join("، ");
  const window = terms.deliveryStart || terms.deliveryEnd ? `${day(terms.deliveryStart) ?? "…"} تا ${day(terms.deliveryEnd) ?? "…"}` : null;
  return (
    <>
      {spec ? (
        <Group title="کالا">
          <Terms>
            <Term label="دسته">{[...spec.category.path.map((p) => p.labelFa), spec.category.labelFa].join("، ")}</Term>
            <Term label="محصول">{spec.product ? `${spec.product.nameFa}${spec.product.grade ? `، گرید ${spec.product.grade}` : ""}` : null}</Term>
            <Term label="بسته‌بندی">{spec.packaging?.labelFa}</Term>
            <Term label="مرجع استاندارد">{terms.standardReference}</Term>
            <Term label="تولیدکننده" confidential>{terms.producer}</Term>
            <Term label="نسخهٔ قالب مشخصات">{marketNumber(spec.templateVersionNo)}</Term>
          </Terms>
        </Group>
      ) : (
        <SheetBody><StatusBanner tone="info">این فرصت هنوز برای تأیید ثبت نشده و نسخهٔ قالب به آن متصل نیست.</StatusBanner></SheetBody>
      )}
      {spec && spec.attributes.length > 0 ? (
        <Group title="مشخصات فنی">
          <Terms>
            {spec.attributes.map((a) => (
              <Term key={a.key} label={a.labelFa} confidential={a.visibility !== "public"}>
                {specificationValue(a)}{a.unitLabel ? <> <bdi dir="ltr">{a.unitLabel}</bdi></> : null}
              </Term>
            ))}
          </Terms>
        </Group>
      ) : null}
      {spec && spec.participantRequirements.length > 0 ? (
        <Group title="الزامات شرکت‌کننده">
          <Terms>
            {spec.participantRequirements.map((q) => (
              <Term key={q.key} label={q.labelFa}>{q.required ? "اجباری" : "اختیاری"}</Term>
            ))}
          </Terms>
        </Group>
      ) : null}
      <Group title="شرایط تحویل و تجاری" note="شرایط تحویل و تجاری جنبهٔ اطلاع‌رسانی دارد.">
        <Terms>
          <Term label="نوع تحویل">{terms.deliveryScope === "domestic" ? "داخلی" : terms.deliveryScope === "international" ? "بین‌المللی" : null}</Term>
          <Term label="مبنای تحویل">{spec?.deliveryBasis?.labelFa}</Term>
          <Term label="محل تحویل">{place}</Term>
          <Term label="بازهٔ تحویل">{window}</Term>
          <Term label="تحویل بخشی">{terms.partialDeliveryAllowed === null ? null : terms.partialDeliveryAllowed ? "مجاز" : "غیرمجاز"}</Term>
          <Term label="نشانی دقیق تحویل" confidential wide>{terms.deliveryLocation}</Term>
          <Term label="الزامات بازرسی" wide>{terms.inspectionRequirements}</Term>
          <Term label="گواهی‌های کیفیت" wide>{terms.qualityCertificates}</Term>
          <Term label="شرایط پرداخت بهای کالا" wide>{terms.goodsPaymentTerms}</Term>
        </Terms>
      </Group>
    </>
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
