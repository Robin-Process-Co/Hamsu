import Head from "next/head";
import { useRouter } from "next/router";
import { FormEvent, useEffect, useRef, useState } from "react";
import { AdminShell } from "../../../components/AdminShell";
import { MarketGate, canRun } from "../../../components/marketplace/MarketGate";
import {
  DocumentReview, SpecificationReview, type DeliveryTerms, type Specification,
} from "../../../components/marketplace/OpportunitySpecification";
import styles from "../../../components/marketplace/marketplace.module.css";
import page from "../../../components/marketplace/OpportunityRecord.module.css";
import { Button } from "../../../components/ui/Button";
import { TextArea } from "../../../components/ui/Field";
import records from "../../../components/ui/Records.module.css";
import { Beside, Folder, Group, Sheet, SheetBody, Strip, Term, Terms } from "../../../components/ui/Sheet";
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

const SIGNED_OUT = <SheetBody><p className={styles.muted}>این اطلاعات پس از ورود دوباره نمایش داده می‌شود.</p></SheetBody>;

/** Which decisions this operator may send on this opportunity now. */
function decisionsOf(item: Detail, capabilities: MarketCapabilities | null) {
  const pending = item.state === "Pending approval";
  const mayApprove = pending && canRun(capabilities, "opportunity.approve");
  const mayReject = pending && canRun(capabilities, "opportunity.reject");
  const mayCancel = CANCELLABLE.includes(item.state) && canRun(capabilities, "opportunity.cancel");
  return { mayApprove, mayReject, mayCancel, mayAct: mayApprove || mayReject || mayCancel };
}

function Actions(props: { item: Detail; openDocuments: number; capabilities: MarketCapabilities | null; onDone: () => void }) {
  const { item, capabilities } = props;
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const { mayApprove, mayReject, mayCancel, mayAct } = decisionsOf(item, capabilities);
  useEffect(() => {
    if (!mayAct) setReason(""); // the right or the state behind this text is gone
  }, [mayAct]);
  useKeepsTypedText(reason !== "");
  if (!mayAct) {
    return (
      <SheetBody>
        {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        {done ? <StatusBanner tone="success">{done}</StatusBanner> : null}
        <p className={styles.muted}>در این وضعیت و با مجوزهای شما، اقدامی در دسترس نیست.</p>
      </SheetBody>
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
    <form className={page.decision} onSubmit={(event: FormEvent) => event.preventDefault()}>
      {error || done ? (
        <div className={page.part}>
          {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
          {done ? <StatusBanner tone="success">{done}</StatusBanner> : null}
        </div>
      ) : null}
      {mayApprove ? (
        <div className={page.part}>
          {props.openDocuments > 0 ? (
            <p>برای تأیید انتشار، ابتدا {marketNumber(props.openDocuments)} سند باقی‌مانده را در زبانهٔ «اسناد پیوست» بررسی کنید.</p>
          ) : null}
          <Button block disabled={busy} onClick={() => void run("approve", "تأیید ثبت شد.")}>
            تأیید انتشار
          </Button>
        </div>
      ) : null}
      {mayReject || mayCancel ? (
        <div className={page.part}>
          <TextArea
            label={mayReject && mayCancel ? "دلیل رد یا لغو (الزامی)" : mayReject ? "دلیل رد (الزامی)" : "دلیل لغو (الزامی)"}
            hint="این متن در سوابق فرصت و گزارش ممیزی ثبت می‌شود."
            value={reason}
            maxLength={2000}
            rows={3}
            onChange={(event) => setReason(event.target.value)}
          />
          <div className={page.buttons}>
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
        </div>
      ) : null}
    </form>
  );
}

function DetailView(props: { id: string; capabilities: MarketCapabilities | null; onTitle: (title: string | null) => void }) {
  const { data, loading, error, reload } = useMarketLoad<Detail>(`/opportunities/${props.id}`);
  // Records are not shown without a session; typed reasons stay.
  const signedOut = useCommandHold().phase === "signed_out";
  const [tab, setTab] = usePageTab(TAB_IDS, "goods");
  const [openDocuments, setOpenDocuments] = useState(0);
  const decision = useRef<HTMLHeadingElement>(null);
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
  // A group is not shown for its title alone.
  const allocation = data.minAllocationQuantity || data.minTotalAllocation || data.maxWinnerCount || data.fullCompletionRequired || data.withdrawalDeadline;
  return (
    <div className={page.page}>
      {signedOut ? null : (
        <>
          {data.needsAction === "unactivated_past_end" ? (
            <StatusBanner tone="warning">زمان پایان این فرصت گذشته و رقابت آن هیچ‌گاه آغاز نشده است. تنها اقدام ممکن، لغو مدیریتی است.</StatusBanner>
          ) : null}
          <Strip>
            <Term label="وضعیت"><Status tone={OPPORTUNITY_STATE_TONES[data.state] ?? "wait"}>{labelOf(OPPORTUNITY_STATE_LABELS, data.state)}</Status></Term>
            <Term label="نوع رقابت">{labelOf(MODE_LABELS, data.mode)}</Term>
            <Term label="قیمت پایه">{number(data.basePrice, price)}</Term>
            <Term label="سقف مقدار">{number(data.quantityCap, unit)}</Term>
            <Term label="شروع">{marketTs(data.startTime)}</Term>
            <Term label="پایان">{marketTs(data.endTime)}</Term>
          </Strip>
          {cancellation ? (
            <Sheet title="لغو این فرصت">
              <SheetBody>
                <Terms>
                  <Term label="زمان">{marketTs(cancellation.at)}</Term>
                  <Term label="علت">{cancellation.cause ? labelOf(CANCELLATION_CAUSE_LABELS, cancellation.cause) : null}</Term>
                  <Term label="سهمیهٔ برگزارکننده">{cancellation.quotaRestoration ? labelOf(QUOTA_RESTORATION_LABELS, cancellation.quotaRestoration) : null}</Term>
                  <Term label="ناتوانی سامانه در آغاز رقابت">
                    {cancellation.platformFailureRecorded === undefined ? null : cancellation.platformFailureRecorded === null ? "ثبت نشده" : cancellation.platformFailureRecorded ? "ثبت شده است" : "نبوده است"}
                  </Term>
                  <Term label="دلیل" wide>{cancellation.reason}</Term>
                  <Term label="ثبت‌کننده" code wide>{cancellation.by}</Term>
                </Terms>
              </SheetBody>
            </Sheet>
          ) : null}
        </>
      )}
      <Beside jump={!signedOut && decisionsOf(data, props.capabilities).mayAct ? { label: "رفتن به تصمیم", to: decision } : null} aside={(
        <Sheet title="تصمیم دربارهٔ این فرصت" headingRef={decision}>
          <Actions item={data} openDocuments={openDocuments} capabilities={props.capabilities} onDone={reload} />
        </Sheet>
      )}>
        <Folder>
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
          <TabPanel idBase={TAB_BASE} id="goods" active={tab === "goods"}>
            {signedOut ? SIGNED_OUT : (
              <SpecificationReview specification={data.specification} terms={data} />
            )}
          </TabPanel>
          <TabPanel idBase={TAB_BASE} id="terms" active={tab === "terms"}>
            {signedOut ? SIGNED_OUT : (
              <>
                <Group title="قیمت و مقدار">
                  <Terms>
                    <Term label="ارز معامله" code>{data.transactionCurrency}</Term>
                    <Term label="تقسیم‌پذیری">{data.divisible ? "تقسیم‌پذیر" : "تقسیم‌ناپذیر"}</Term>
                    <Term label="گام قیمت">{number(data.priceStep)}</Term>
                    <Term label="حداکثر گام قیمت">{number(data.maxPriceStep)}</Term>
                    <Term label="حداقل مقدار">{number(data.minimumQuantity, unit)}</Term>
                    <Term label="گام مقدار">{number(data.quantityStep, unit)}</Term>
                    <Term label="وزن قیمت">{number(data.priceWeight)}</Term>
                    <Term label="وزن مقدار">{number(data.quantityWeight)}</Term>
                  </Terms>
                </Group>
                {allocation ? (
                  <Group title="تخصیص و انصراف">
                    <Terms>
                      <Term label="حداقل تخصیص هر برنده">{number(data.minAllocationQuantity, unit)}</Term>
                      <Term label="حداقل مجموع تخصیص">{number(data.minTotalAllocation, unit)}</Term>
                      <Term label="حداکثر تعداد برنده">{number(data.maxWinnerCount)}</Term>
                      <Term label="تکمیل کامل الزامی">{data.fullCompletionRequired ? "بله" : null}</Term>
                      <Term label="مهلت انصراف">{data.withdrawalDeadline ? marketTs(data.withdrawalDeadline) : null}</Term>
                    </Terms>
                  </Group>
                ) : null}
              </>
            )}
          </TabPanel>
          <TabPanel idBase={TAB_BASE} id="documents" active={tab === "documents"}>
            <SheetBody>
              <MarketGate command="document.review" capabilities={props.capabilities} error={null}>
                <DocumentReview opportunityId={data.opportunityId} pending={data.state === "Pending approval"} onOpenCount={setOpenDocuments} />
              </MarketGate>
            </SheetBody>
          </TabPanel>
          <TabPanel idBase={TAB_BASE} id="records" active={tab === "records"}>
            {signedOut ? SIGNED_OUT : (
              <>
                {data.approvals.length > 0 ? (
                  <Group title="تصمیم‌های ثبت‌شده">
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
                  </Group>
                ) : null}
                {data.history.length > 0 ? (
                  <Group title="تاریخچهٔ وضعیت">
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
                  </Group>
                ) : null}
                <Group title="شناسه‌ها و نسخه‌ها">
                  <Terms>
                    <Term label="انتشار">{data.publishedAt ? marketTs(data.publishedAt) : null}</Term>
                    <Term label="قفل پارامترها">{data.parametersLockedAt ? marketTs(data.parametersLockedAt) : null}</Term>
                    <Term label="نسخهٔ قواعد" code wide>{data.ruleVersion}</Term>
                    <Term label="نسخهٔ پیکربندی" code wide>{data.boundConfigVersionId}</Term>
                    <Term label="شناسهٔ برگزارکننده" code wide>{data.organizerPartyId}</Term>
                    <Term label="فرصت مادر (این فرصت باقی‌ماندهٔ آن است)" code wide>{data.parentOpportunityId}</Term>
                  </Terms>
                </Group>
              </>
            )}
          </TabPanel>
        </Folder>
      </Beside>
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
        <MarketGate command="opportunity.review" capabilities={capabilities} error={error}>
          {id ? <DetailView id={id} capabilities={capabilities} onTitle={setTitle} /> : null}
        </MarketGate>
      </AdminShell>
    </>
  );
}
