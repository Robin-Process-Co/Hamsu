import Head from "next/head";
import { useRouter } from "next/router";
import { FormEvent, useEffect, useState } from "react";
import { AdminShell } from "../../../components/AdminShell";
import { MarketGate, canRun } from "../../../components/marketplace/MarketGate";
import { MarketSectionLinks } from "../../../components/marketplace/MarketSectionLinks";
import {
  DocumentReview, SpecificationReview, type DeliveryTerms, type Specification,
} from "../../../components/marketplace/OpportunitySpecification";
import styles from "../../../components/marketplace/marketplace.module.css";
import { Button } from "../../../components/ui/Button";
import { TextArea } from "../../../components/ui/Field";
import { Panel } from "../../../components/ui/Panel";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { MARKET_REASON_LABELS, MODE_LABELS, OPPORTUNITY_STATE_LABELS, labelOf, marketTs, marketNumber } from "../../../lib/market-admin-labels";
import { useCommandHold, useKeepsTypedText } from "../../../lib/admin-command";
import { marketFetch, useMarketCapabilities, useMarketLoad, type MarketCapabilities } from "../../../lib/use-market-admin";

type Detail = DeliveryTerms & {
  specification: Specification | null;
  opportunityId: string;
  title: string | null;
  state: string;
  mode: string;
  divisible: boolean;
  transactionCurrency: string | null;
  priceUnit: string | null;
  quantityUnit: string | null;
  quantityCap: string | null;
  minimumQuantity: string | null;
  quantityStep: string | null;
  basePrice: string | null;
  priceStep: string | null;
  maxPriceStep: string | null;
  priceWeight: string | null;
  quantityWeight: string | null;
  minAllocationQuantity: string | null;
  minTotalAllocation: string | null;
  maxWinnerCount: number | null;
  fullCompletionRequired: boolean;
  startTime: string | null;
  endTime: string | null;
  withdrawalDeadline: string | null;
  ruleVersion: string | null;
  parametersLockedAt: string | null;
  publishedAt: string | null;
  isRemainder: boolean;
  parentOpportunityId: string | null;
  organizerPartyId: string;
  boundConfigVersionId: string | null;
  history: { from: string | null; to: string; actorType: string; at: string; reason: string | null }[];
  approvals: { approver: string; decision: string; reason: string | null; decidedAt: string }[];
  cancellation: { by: string | null; reason: string | null; at: string } | null;
};

const CANCELLABLE = ["Pending approval", "Published", "Active"];

function Term(props: { label: string; value: string | number | null | undefined; ltr?: boolean }) {
  if (props.value === null || props.value === undefined || props.value === "") return null;
  return (
    <div>
      <dt>{props.label}</dt>
      <dd className={props.ltr ? styles.mono : undefined}>{props.value}</dd>
    </div>
  );
}

function Actions(props: { item: Detail; capabilities: MarketCapabilities | null; onDone: () => void }) {
  const { item, capabilities } = props;
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const pending = item.state === "Pending approval";
  const mayApprove = pending && canRun(capabilities, "opportunity.approve");
  const mayReject = pending && canRun(capabilities, "opportunity.reject");
  const mayCancel = CANCELLABLE.includes(item.state) && canRun(capabilities, "opportunity.cancel");
  const mayAct = mayApprove || mayReject || mayCancel;
  useEffect(() => {
    if (!mayAct) setReason(""); // the right or the state behind this text is gone
  }, [mayAct]);
  useKeepsTypedText(reason !== "");
  if (!mayAct) {
    return (
      <>
        {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        {done ? <StatusBanner tone="success">{done}</StatusBanner> : null}
        <p className={styles.muted}>در وضعیت فعلی و با مجوزهای شما، عملیاتی روی این فرصت در دسترس نیست.</p>
      </>
    );
  }

  async function run(action: "approve" | "reject" | "cancel", success: string) {
    const text = reason.trim();
    if (action !== "approve" && (text.length < 3 || text.length > 2000)) {
      setError("ثبت دلیل (۳ تا ۲۰۰۰ نویسه) الزامی است.");
      return;
    }
    setBusy(true);
    setError(null);
    setDone(null);
    const result = await marketFetch(`/opportunities/${item.opportunityId}/${action}`, {
      method: "POST",
      body: action === "approve" ? {} : { reason: text },
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setReason("");
    setDone(success);
    props.onDone();
  }

  return (
    <form className={styles.stack} onSubmit={(event: FormEvent) => event.preventDefault()}>
      {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
      {done ? <StatusBanner tone="success">{done}</StatusBanner> : null}
      {mayReject || mayCancel ? (
        <TextArea
          label="دلیل (برای رد یا لغو الزامی است)"
          hint="این متن در سوابق فرصت و گزارش ممیزی ثبت می‌شود."
          value={reason}
          maxLength={2000}
          rows={3}
          onChange={(event) => setReason(event.target.value)}
        />
      ) : null}
      <div className={styles.actions}>
        {mayApprove ? (
          <Button disabled={busy} onClick={() => void run("approve", "تأیید ثبت شد.")}>
            تأیید انتشار
          </Button>
        ) : null}
        {mayReject ? (
          <Button variant="secondary" disabled={busy} onClick={() => void run("reject", "درخواست رد شد.")}>
            رد درخواست
          </Button>
        ) : null}
        {mayCancel ? (
          <Button variant="danger" disabled={busy} onClick={() => void run("cancel", "فرصت لغو شد.")}>
            لغو مدیریتی فرصت
          </Button>
        ) : null}
      </div>
    </form>
  );
}

function DetailView(props: { id: string; capabilities: MarketCapabilities | null }) {
  const { data, loading, error, reload } = useMarketLoad<Detail>(`/opportunities/${props.id}`);
  // Records are not shown without a session; typed reasons stay.
  const signedOut = useCommandHold().phase === "signed_out";
  if (error) return <StatusBanner tone="error">{error}</StatusBanner>;
  if (loading && !data) return <p className={styles.muted} role="status">در حال بارگذاری…</p>;
  if (!data) return null;
  const unit = data.quantityUnit ? ` ${data.quantityUnit}` : "";
  return (
    <div className={styles.stack}>
      {signedOut ? null : (
      <>
      <Panel title={data.title || "بدون عنوان"}>
        <dl className={styles.terms}>
          <Term label="وضعیت" value={labelOf(OPPORTUNITY_STATE_LABELS, data.state)} />
          <Term label="نوع رقابت" value={labelOf(MODE_LABELS, data.mode)} />
          <Term label="تقسیم‌پذیری" value={data.divisible ? "تقسیم‌پذیر" : "تقسیم‌ناپذیر"} />
          <Term label="ارز معامله" value={data.transactionCurrency} />
          <Term label="قیمت پایه" value={data.basePrice ? marketNumber(data.basePrice) : null} />
          <Term label="گام قیمت" value={data.priceStep ? marketNumber(data.priceStep) : null} />
          <Term label="حداکثر گام قیمت" value={data.maxPriceStep ? marketNumber(data.maxPriceStep) : null} />
          <Term label="سقف مقدار" value={data.quantityCap ? `${marketNumber(data.quantityCap)}${unit}` : null} />
          <Term label="حداقل مقدار" value={data.minimumQuantity ? `${marketNumber(data.minimumQuantity)}${unit}` : null} />
          <Term label="گام مقدار" value={data.quantityStep ? marketNumber(data.quantityStep) : null} />
          <Term label="وزن قیمت" value={data.priceWeight ? marketNumber(data.priceWeight) : null} />
          <Term label="وزن مقدار" value={data.quantityWeight ? marketNumber(data.quantityWeight) : null} />
          <Term label="حداقل تخصیص هر برنده" value={data.minAllocationQuantity ? marketNumber(data.minAllocationQuantity) : null} />
          <Term label="حداقل مجموع تخصیص" value={data.minTotalAllocation ? marketNumber(data.minTotalAllocation) : null} />
          <Term label="حداکثر تعداد برنده" value={data.maxWinnerCount ? marketNumber(data.maxWinnerCount) : null} />
          <Term label="تکمیل کامل الزامی" value={data.fullCompletionRequired ? "بله" : null} />
          <Term label="شروع" value={marketTs(data.startTime)} />
          <Term label="پایان" value={marketTs(data.endTime)} />
          <Term label="مهلت انصراف" value={data.withdrawalDeadline ? marketTs(data.withdrawalDeadline) : null} />
          <Term label="انتشار" value={data.publishedAt ? marketTs(data.publishedAt) : null} />
          <Term label="قفل پارامترها" value={data.parametersLockedAt ? marketTs(data.parametersLockedAt) : null} />
          <Term label="نسخه‌ی قواعد" value={data.ruleVersion} ltr />
          <Term label="نسخه‌ی پیکربندی" value={data.boundConfigVersionId} ltr />
          <Term label="شناسه‌ی برگزارکننده" value={data.organizerPartyId} ltr />
          <Term label="فرصت مادر (باقی‌مانده)" value={data.parentOpportunityId} ltr />
        </dl>
      </Panel>
      <Panel title="محصول، مشخصات و شرایط تحویل">
        <SpecificationReview specification={data.specification} terms={data} />
      </Panel>
      </>
      )}
      <Panel title="اسناد پیوست">
        <MarketGate command="document.review" capabilities={props.capabilities} error={null}>
          <DocumentReview opportunityId={data.opportunityId} pending={data.state === "Pending approval"} />
        </MarketGate>
      </Panel>
      <Panel title="عملیات">
        <Actions item={data} capabilities={props.capabilities} onDone={reload} />
      </Panel>
      {data.cancellation && !signedOut ? (
        <Panel title="لغو">
          <dl className={styles.terms}>
            <Term label="زمان" value={marketTs(data.cancellation.at)} />
            <Term label="دلیل" value={data.cancellation.reason} />
            <Term label="ثبت‌کننده" value={data.cancellation.by} ltr />
          </dl>
        </Panel>
      ) : null}
      {data.approvals.length > 0 && !signedOut ? (
        <Panel title="تصمیم‌های بررسی">
          <div className={styles.tableWrap} role="region" aria-label="سوابق تأیید" tabIndex={0}>
            <table className={`${styles.table} ${styles.cards}`} role="table">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">زمان</th>
                  <th role="columnheader" scope="col">تصمیم</th>
                  <th role="columnheader" scope="col">دلیل</th>
                  <th role="columnheader" scope="col">بررسی‌کننده</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {data.approvals.map((a, index) => (
                  <tr role="row" key={`${a.decidedAt}-${index}`}>
                    <td role="cell" data-label="زمان">{marketTs(a.decidedAt)}</td>
                    <td role="cell" data-label="تصمیم">{a.decision === "approved" ? "تأیید" : a.decision === "rejected" ? "رد" : a.decision}</td>
                    <td role="cell" data-label="دلیل" className={styles.wrap}>{a.reason ?? "—"}</td>
                    <td role="cell" data-label="بررسی‌کننده" className={styles.mono}>{a.approver}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      ) : null}
      {data.history.length > 0 && !signedOut ? (
        <Panel title="تاریخچه‌ی وضعیت">
          <div className={styles.tableWrap} role="region" aria-label="تاریخچه‌ی وضعیت" tabIndex={0}>
            <table className={`${styles.table} ${styles.cards}`} role="table">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">زمان</th>
                  <th role="columnheader" scope="col">از</th>
                  <th role="columnheader" scope="col">به</th>
                  <th role="columnheader" scope="col">دلیل</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {data.history.map((h, index) => (
                  <tr role="row" key={`${h.at}-${index}`}>
                    <td role="cell" data-label="زمان">{marketTs(h.at)}</td>
                    <td role="cell" data-label="از">{labelOf(OPPORTUNITY_STATE_LABELS, h.from)}</td>
                    <td role="cell" data-label="به">{labelOf(OPPORTUNITY_STATE_LABELS, h.to)}</td>
                    <td role="cell" data-label="دلیل" className={styles.wrap}>{labelOf(MARKET_REASON_LABELS, h.reason)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      ) : null}
    </div>
  );
}

export default function MarketOpportunityDetailPage() {
  const router = useRouter();
  const id = typeof router.query.id === "string" ? router.query.id : null;
  const { capabilities, error } = useMarketCapabilities();
  return (
    <>
      <Head>
        <title>جزئیات فرصت · همسو ادمین</title>
      </Head>
      <AdminShell title="جزئیات فرصت" support="پارامترها، سوابق بررسی و تاریخچه‌ی وضعیت.">
        <MarketSectionLinks current="opportunities" />
        <MarketGate command="opportunity.review" capabilities={capabilities} error={error}>
          {id ? <DetailView id={id} capabilities={capabilities} /> : null}
        </MarketGate>
      </AdminShell>
    </>
  );
}
