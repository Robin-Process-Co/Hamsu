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
import { Fact, Facts, RecordSection, Split } from "../../../components/ui/Record";
import records from "../../../components/ui/Records.module.css";
import { Status } from "../../../components/ui/Status";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { TabPanel, Tabs } from "../../../components/ui/Tabs";
import {
  CANCELLATION_CAUSE_LABELS, MARKET_REASON_LABELS, MODE_LABELS, OPPORTUNITY_STATE_LABELS, OPPORTUNITY_STATE_TONES, QUOTA_RESTORATION_LABELS, labelOf, marketNumber, marketTs,
} from "../../../lib/market-admin-labels";
import { useCommandHold, useKeepsTypedText } from "../../../lib/admin-command";
import { usePageTab } from "../../../lib/use-page-tab";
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
  cancellation: {
    by: string | null;
    reason: string | null;
    at: string;
    // Absent until the service records them; `platformFailureRecorded` is null for older records.
    cause?: string;
    quotaRestoration?: string;
    platformFailureRecorded?: boolean | null;
  } | null;
  needsAction?: string | null;
};

const TAB_IDS = ["goods", "terms", "documents", "records"] as const;
const TAB_BASE = "opportunity";

const CANCELLABLE = ["Pending approval", "Published", "Active"];

/** A fact that is left out when the record has no value for it. */
function Term(props: { label: string; value: string | number | null | undefined; code?: "short" | "long" }) {
  if (props.value === null || props.value === undefined || props.value === "") return null;
  return <Fact label={props.label} code={props.code}>{props.value}</Fact>;
}

function Actions(props: { item: Detail; openDocuments: number; capabilities: MarketCapabilities | null; onDone: () => void }) {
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
        <p className={styles.muted}>در این وضعیت و با مجوزهای شما، اقدامی در دسترس نیست.</p>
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
      {mayApprove && props.openDocuments > 0 ? (
        <p className={styles.muted}>برای تأیید انتشار، ابتدا {marketNumber(props.openDocuments)} سند باقی‌مانده را در زبانهٔ «اسناد پیوست» بررسی کنید.</p>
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

function DetailView(props: { id: string; capabilities: MarketCapabilities | null; onTitle: (title: string | null) => void }) {
  const { data, loading, error, reload } = useMarketLoad<Detail>(`/opportunities/${props.id}`);
  // Records are not shown without a session; typed reasons stay.
  const signedOut = useCommandHold().phase === "signed_out";
  const [tab, setTab] = usePageTab(TAB_IDS, "goods");
  const [openDocuments, setOpenDocuments] = useState(0);
  // The page is named after its record, and by no record without a session.
  const { onTitle } = props;
  const title = signedOut || !data ? null : data.title || "فرصت بدون عنوان";
  useEffect(() => onTitle(title), [onTitle, title]);
  if (error) return <StatusBanner tone="error">{error}</StatusBanner>;
  if (loading && !data) return <p className={styles.muted} role="status">در حال بارگذاری…</p>;
  if (!data) return null;
  const unit = data.quantityUnit ? ` ${data.quantityUnit}` : "";
  const number = (value: string | number | null, suffix = "") => (value ? `${marketNumber(value)}${suffix}` : null);
  const price = data.priceUnit ? ` ${data.priceUnit}` : "";
  const { cancellation } = data;
  return (
    <div className={styles.sections}>
      {signedOut ? null : (
        <>
          {data.needsAction === "unactivated_past_end" ? (
            <StatusBanner tone="warning">زمان پایان این فرصت گذشته و رقابت آن هیچ‌گاه آغاز نشده است. تنها اقدام ممکن، لغو مدیریتی است.</StatusBanner>
          ) : null}
          <Facts summary>
            <Fact label="وضعیت"><Status tone={OPPORTUNITY_STATE_TONES[data.state] ?? "wait"}>{labelOf(OPPORTUNITY_STATE_LABELS, data.state)}</Status></Fact>
            <Term label="نوع رقابت" value={labelOf(MODE_LABELS, data.mode)} />
            <Term label="قیمت پایه" value={number(data.basePrice, price)} />
            <Term label="سقف مقدار" value={number(data.quantityCap, unit)} />
            <Term label="شروع" value={marketTs(data.startTime)} />
            <Term label="پایان" value={marketTs(data.endTime)} />
          </Facts>
          {cancellation ? (
            <RecordSection title="لغو این فرصت">
              <Facts>
                <Term label="زمان" value={marketTs(cancellation.at)} />
                <Term label="علت" value={cancellation.cause ? labelOf(CANCELLATION_CAUSE_LABELS, cancellation.cause) : null} />
                <Term label="سهمیهٔ برگزارکننده" value={cancellation.quotaRestoration ? labelOf(QUOTA_RESTORATION_LABELS, cancellation.quotaRestoration) : null} />
                <Term
                  label="ناتوانی سامانه در آغاز رقابت"
                  value={cancellation.platformFailureRecorded === undefined ? null : cancellation.platformFailureRecorded === null ? "ثبت نشده" : cancellation.platformFailureRecorded ? "ثبت شده است" : "نبوده است"}
                />
                <Term label="دلیل" value={cancellation.reason} />
                <Term label="ثبت‌کننده" value={cancellation.by} code="long" />
              </Facts>
            </RecordSection>
          ) : null}
        </>
      )}
      <Split formTitle="تصمیم دربارهٔ این فرصت" form={<Actions item={data} openDocuments={openDocuments} capabilities={props.capabilities} onDone={reload} />}>
        <div>
          <Tabs
            items={[
              { id: "goods", label: "کالا و تحویل" },
              { id: "terms", label: "شرایط رقابت" },
              {
                id: "documents",
                label: "اسناد پیوست",
                count: signedOut || openDocuments === 0 ? null : openDocuments,
                attention: signedOut || openDocuments === 0 ? undefined : "سند تأییدنشده",
              },
              { id: "records", label: "سوابق و شناسه‌ها" },
            ]}
            value={tab}
            onChange={setTab}
            label="بخش‌های این فرصت"
            idBase={TAB_BASE}
          />
          <TabPanel idBase={TAB_BASE} id="goods" active={tab === "goods"} className={styles.tabPanel}>
            {signedOut ? <p className={styles.muted}>این اطلاعات پس از ورود دوباره نمایش داده می‌شود.</p> : (
              <SpecificationReview specification={data.specification} terms={data} />
            )}
          </TabPanel>
          <TabPanel idBase={TAB_BASE} id="terms" active={tab === "terms"} className={styles.tabPanel}>
            {signedOut ? <p className={styles.muted}>این اطلاعات پس از ورود دوباره نمایش داده می‌شود.</p> : (
              <Facts>
                <Term label="تقسیم‌پذیری" value={data.divisible ? "تقسیم‌پذیر" : "تقسیم‌ناپذیر"} />
                <Term label="ارز معامله" value={data.transactionCurrency} code="short" />
                <Term label="گام قیمت" value={number(data.priceStep)} />
                <Term label="حداکثر گام قیمت" value={number(data.maxPriceStep)} />
                <Term label="حداقل مقدار" value={number(data.minimumQuantity, unit)} />
                <Term label="گام مقدار" value={number(data.quantityStep, unit)} />
                <Term label="وزن قیمت" value={number(data.priceWeight)} />
                <Term label="وزن مقدار" value={number(data.quantityWeight)} />
                <Term label="حداقل تخصیص هر برنده" value={number(data.minAllocationQuantity, unit)} />
                <Term label="حداقل مجموع تخصیص" value={number(data.minTotalAllocation, unit)} />
                <Term label="حداکثر تعداد برنده" value={number(data.maxWinnerCount)} />
                <Term label="تکمیل کامل الزامی" value={data.fullCompletionRequired ? "بله" : null} />
                <Term label="مهلت انصراف" value={data.withdrawalDeadline ? marketTs(data.withdrawalDeadline) : null} />
              </Facts>
            )}
          </TabPanel>
          <TabPanel idBase={TAB_BASE} id="documents" active={tab === "documents"} className={styles.tabPanel}>
            <MarketGate command="document.review" capabilities={props.capabilities} error={null}>
              <DocumentReview opportunityId={data.opportunityId} pending={data.state === "Pending approval"} onOpenCount={setOpenDocuments} />
            </MarketGate>
          </TabPanel>
          <TabPanel idBase={TAB_BASE} id="records" active={tab === "records"} className={styles.tabPanel}>
            {signedOut ? <p className={styles.muted}>این اطلاعات پس از ورود دوباره نمایش داده می‌شود.</p> : (
              <div className={styles.sections}>
                {data.approvals.length > 0 ? (
                  <RecordSection title="تصمیم‌های ثبت‌شده">
                    <div className={records.wrap} role="region" aria-label="تصمیم‌های ثبت‌شده" tabIndex={0}>
                      <table className={records.table} role="table">
                        <thead role="rowgroup">
                          <tr role="row">
                            <th role="columnheader" scope="col">تصمیم</th>
                            <th role="columnheader" scope="col">زمان</th>
                            <th role="columnheader" scope="col">دلیل</th>
                          </tr>
                        </thead>
                        <tbody role="rowgroup">
                          {data.approvals.map((a, index) => (
                            <tr role="row" className={records.row} key={`${a.decidedAt}-${index}`}>
                              <td role="cell">
                                {a.decision === "approved" || a.decision === "rejected" ? (
                                  <Status tone={a.decision === "approved" ? "good" : "bad"}>{a.decision === "approved" ? "تأیید" : "رد"}</Status>
                                ) : a.decision}
                                <span className={records.sub}>بررسی‌کننده <bdi dir="ltr">{a.approver}</bdi></span>
                              </td>
                              <td role="cell"><span className={records.phoneLabel}>زمان: </span>{marketTs(a.decidedAt)}</td>
                              <td role="cell"><span className={records.phoneLabel}>دلیل: </span>{a.reason ?? "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </RecordSection>
                ) : null}
                {data.history.length > 0 ? (
                  <RecordSection title="تاریخچهٔ وضعیت">
                    <div className={records.wrap} role="region" aria-label="تاریخچهٔ وضعیت" tabIndex={0}>
                      <table className={records.table} role="table">
                        <thead role="rowgroup">
                          <tr role="row">
                            <th role="columnheader" scope="col">وضعیت</th>
                            <th role="columnheader" scope="col">زمان</th>
                            <th role="columnheader" scope="col">دلیل</th>
                          </tr>
                        </thead>
                        <tbody role="rowgroup">
                          {data.history.map((h, index) => (
                            <tr role="row" className={records.row} key={`${h.at}-${index}`}>
                              <td role="cell">
                                <span className={records.title}>{labelOf(OPPORTUNITY_STATE_LABELS, h.to)}</span>
                                {h.from && h.from !== h.to ? <span className={records.sub}>پیش از آن: {labelOf(OPPORTUNITY_STATE_LABELS, h.from)}</span> : null}
                              </td>
                              <td role="cell"><span className={records.phoneLabel}>زمان: </span>{marketTs(h.at)}</td>
                              <td role="cell"><span className={records.phoneLabel}>دلیل: </span>{labelOf(MARKET_REASON_LABELS, h.reason)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </RecordSection>
                ) : null}
                <RecordSection title="شناسه‌ها و نسخه‌ها">
                  <Facts>
                    <Term label="انتشار" value={data.publishedAt ? marketTs(data.publishedAt) : null} />
                    <Term label="قفل پارامترها" value={data.parametersLockedAt ? marketTs(data.parametersLockedAt) : null} />
                    <Term label="نسخهٔ قواعد" value={data.ruleVersion} code="long" />
                    <Term label="نسخهٔ پیکربندی" value={data.boundConfigVersionId} code="long" />
                    <Term label="شناسهٔ برگزارکننده" value={data.organizerPartyId} code="long" />
                    <Term label="فرصت مادر (این فرصت باقی‌ماندهٔ آن است)" value={data.parentOpportunityId} code="long" />
                  </Facts>
                </RecordSection>
              </div>
            )}
          </TabPanel>
        </div>
      </Split>
    </div>
  );
}

export default function MarketOpportunityDetailPage() {
  const router = useRouter();
  const id = typeof router.query.id === "string" ? router.query.id : null;
  const { capabilities, error } = useMarketCapabilities();
  const [title, setTitle] = useState<string | null>(null);
  return (
    <>
      <Head>
        <title>جزئیات فرصت · همسو ادمین</title>
      </Head>
      <AdminShell title={title ?? "جزئیات فرصت"}>
        <MarketSectionLinks current="opportunities" />
        <MarketGate command="opportunity.review" capabilities={capabilities} error={error}>
          {id ? <DetailView id={id} capabilities={capabilities} onTitle={setTitle} /> : null}
        </MarketGate>
      </AdminShell>
    </>
  );
}
