import Head from "next/head";
import { useRouter } from "next/router";
import { useState } from "react";
import { AdminShell } from "../../../components/AdminShell";
import { MarketGate, canRun } from "../../../components/marketplace/MarketGate";
import { MarketSectionLinks } from "../../../components/marketplace/MarketSectionLinks";
import styles from "../../../components/marketplace/marketplace.module.css";
import { Button } from "../../../components/ui/Button";
import { TextArea } from "../../../components/ui/Field";
import { Panel } from "../../../components/ui/Panel";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import {
  ALLOCATION_STATUS_LABELS,
  INVOICE_STATUS_LABELS,
  LIABLE_SIDE_LABELS,
  COMPETITION_OUTCOME_LABELS,
  COMPETITION_PHASE_LABELS,
  MODE_LABELS,
  labelOf,
  marketTs, MARKET_REASON_LABELS, marketNumber, marketScore, shortId } from "../../../lib/market-admin-labels";
import { marketFetch, useMarketCapabilities, useMarketLoad, type MarketCapabilities } from "../../../lib/use-market-admin";

type RankingRow = {
  rank: number;
  alias: string;
  participantPartyId: string;
  offerId: string;
  score: string;
  unitPrice: string;
  quantity: string;
  submissionTime: string;
  registrationNumber: string;
  automatic: boolean;
};

type AllocationRow = {
  allocationId: string;
  alias: string;
  participantPartyId: string;
  quantity: string;
  unitPrice: string;
  rank: number;
  status: string;
  reserveInvitation: boolean;
  reservationExpiresAt: string | null;
  releaseReason: string | null;
};

type InvoiceRow = { invoiceId: string; allocationId: string; liableSide: string; feeAmount: string; status: string; issuedAt: string };

type Detail = {
  opportunityId: string;
  title: string | null;
  priceUnit: string | null;
  quantityUnit: string | null;
  quantityCap: string | null;
  basePrice: string | null;
  mode: string;
  transactionCurrency: string;
  startTime: string;
  endTime: string;
  phase: string;
  outcome: string | null;
  outcomeReason: string | null;
  holdReason: string | null;
  remainderRequestedQuantity: string | null;
  serverTime: string;
  ranking: RankingRow[];
  allocations: AllocationRow[];
  invoices: InvoiceRow[];
};

function Invalidate(props: { opportunityId: string; row: RankingRow; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [impact, setImpact] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (reason.trim().length < 3 || impact.trim().length < 3) {
      setError("ثبت دلیل و اثر بر محاسبات (هر کدام دست‌کم ۳ نویسه) الزامی است.");
      return;
    }
    setBusy(true);
    setError(null);
    const result = await marketFetch(`/competitions/${props.opportunityId}/offers/${props.row.offerId}/invalidate`, {
      method: "POST",
      body: { reason: reason.trim(), calculationImpact: impact.trim() },
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    props.onDone();
  }

  return (
    <Panel title={`ابطال استثنایی پیشنهاد ${props.row.alias}`}>
      {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
      <TextArea label="دلیل ابطال" value={reason} rows={2} maxLength={2000} onChange={(e) => setReason(e.target.value)} />
      <TextArea
        label="اثر بر محاسبات"
        hint="رتبه‌بندی پس از ابطال در همان تراکنش دوباره محاسبه می‌شود."
        value={impact}
        rows={2}
        maxLength={2000}
        onChange={(e) => setImpact(e.target.value)}
      />
      <div className={styles.actions}>
        <Button variant="danger" disabled={busy} onClick={() => void submit()}>
          ثبت ابطال
        </Button>
      </div>
    </Panel>
  );
}

function DetailView(props: { id: string; capabilities: MarketCapabilities | null }) {
  const { data, loading, error, reload } = useMarketLoad<Detail>(`/competitions/${props.id}`);
  const [selected, setSelected] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [exact, setExact] = useState(false);
  if (error) return <StatusBanner tone="error">{error}</StatusBanner>;
  if (loading && !data) return <p className={styles.muted} role="status">در حال بارگذاری…</p>;
  if (!data) return null;
  const mayInvalidate = data.phase === "open" && canRun(props.capabilities, "offer.invalidate");
  const target = data.ranking.find((r) => r.offerId === selected) ?? null;
  const priceUnit = data.priceUnit ?? data.transactionCurrency;
  const quantityUnit = data.quantityUnit ?? "";
  return (
    <div className={styles.stack}>
      <Panel title="وضعیت رقابت">
        <h2 className={styles.subject}><bdi>{data.title || "فرصت بدون عنوان"}</bdi></h2>
        <dl className={styles.terms}>
          <div><dt>مقدار کل</dt><dd className={styles.num}>{marketNumber(data.quantityCap)}{data.quantityUnit ? ` ${data.quantityUnit}` : ""}</dd></div>
          <div><dt>قیمت پایه</dt><dd className={styles.num}>{marketNumber(data.basePrice)} {priceUnit}</dd></div>
          <div><dt>مرحله</dt><dd>{labelOf(COMPETITION_PHASE_LABELS, data.phase)}</dd></div>
          <div><dt>نوع</dt><dd>{labelOf(MODE_LABELS, data.mode)}</dd></div>
          <div><dt>ارز معامله</dt><dd>{data.transactionCurrency}</dd></div>
          <div><dt>شروع</dt><dd>{marketTs(data.startTime)}</dd></div>
          <div><dt>پایان</dt><dd>{marketTs(data.endTime)}</dd></div>
          <div><dt>زمان سرور</dt><dd>{marketTs(data.serverTime)}</dd></div>
          {data.outcome ? <div><dt>نتیجه</dt><dd>{labelOf(COMPETITION_OUTCOME_LABELS, data.outcome)}</dd></div> : null}
          {data.outcomeReason ? <div><dt>دلیل نتیجه</dt><dd>{labelOf(MARKET_REASON_LABELS, data.outcomeReason)}</dd></div> : null}
          {data.remainderRequestedQuantity ? (
            <div><dt>مقدار باقی‌مانده‌ی درخواست‌شده</dt><dd className={styles.num}>{marketNumber(data.remainderRequestedQuantity)}</dd></div>
          ) : null}
        </dl>
        {data.holdReason ? (
          <StatusBanner tone="warning">
            نهایی‌سازی متوقف است: {labelOf(MARKET_REASON_LABELS, data.holdReason)}. تا رفع علت، تخصیص یا صورت‌حسابی ساخته نمی‌شود.
          </StatusBanner>
        ) : null}
      </Panel>

      <Panel title="رتبه‌بندی">
        {data.ranking.length === 0 ? (
          <p className={styles.muted}>پیشنهاد معتبری ثبت نشده است.</p>
        ) : (
          <div className={styles.tableWrap} role="region" aria-label="رتبه‌بندی پیشنهادها" tabIndex={0}>
            <table className={`${styles.table} ${styles.cards}`} role="table">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">رتبه</th>
                  <th role="columnheader" scope="col">نام مستعار</th>
                  <th role="columnheader" scope="col">قیمت واحد</th>
                  <th role="columnheader" scope="col">مقدار</th>
                  <th role="columnheader" scope="col">امتیاز</th>
                  <th role="columnheader" scope="col">زمان ثبت</th>
                  <th role="columnheader" scope="col">شماره‌ی ثبت</th>
                  <th role="columnheader" scope="col">خودکار</th>
                  <th role="columnheader" scope="col">شناسه‌ی شرکت‌کننده</th>
                  {mayInvalidate ? <th role="columnheader" scope="col">عملیات</th> : null}
                </tr>
              </thead>
              <tbody role="rowgroup">
                {data.ranking.map((r) => (
                  <tr role="row" key={r.offerId}>
                    <td role="cell" data-label="رتبه" className={styles.num}>{marketNumber(r.rank)}</td>
                    <td role="cell" data-label="نام مستعار" className={styles.mono}>{r.alias}</td>
                    <td role="cell" data-label="قیمت واحد" className={styles.num}>{marketNumber(r.unitPrice)}</td>
                    <td role="cell" data-label="مقدار" className={styles.num}>{marketNumber(r.quantity)}</td>
                    <td role="cell" data-label="امتیاز" className={styles.num} title={marketNumber(r.score)}>{exact ? marketNumber(r.score) : marketScore(r.score)}</td>
                    <td role="cell" data-label="زمان ثبت">{marketTs(r.submissionTime)}</td>
                    <td role="cell" data-label="شماره‌ی ثبت" className={styles.mono}>{r.registrationNumber}</td>
                    <td role="cell" data-label="خودکار">{r.automatic ? "بله" : "خیر"}</td>
                    <td role="cell" data-label="شناسه‌ی شرکت‌کننده" className={styles.mono} title={r.participantPartyId}>{shortId(r.participantPartyId)}</td>
                    {mayInvalidate ? (
                      <td role="cell" data-label="عملیات">
                        <Button variant="ghost" onClick={() => setSelected(r.offerId)}>
                          ابطال
                        </Button>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data.ranking.length > 0 ? (
          <div className={styles.actions}>
            <button type="button" className={styles.textButton} aria-pressed={exact} onClick={() => setExact((on) => !on)}>
              نمایش امتیاز دقیق
            </button>
            <span className={styles.muted}>
              قیمت‌ها به {priceUnit}{quantityUnit ? ` و مقدارها به ${data.quantityUnit}` : ""}. امتیاز تا دو رقم اعشار نمایش داده می‌شود؛ رتبه‌بندی با امتیاز دقیق است.
            </span>
          </div>
        ) : null}
      </Panel>

      {notice ? <StatusBanner tone="success">{notice}</StatusBanner> : null}
      {mayInvalidate && target ? (
        <Invalidate
          opportunityId={data.opportunityId}
          row={target}
          onDone={() => {
            setNotice(`پیشنهاد ${target.alias} باطل و رتبه‌بندی دوباره محاسبه شد.`);
            setSelected(null);
            reload();
          }}
        />
      ) : null}

      <Panel title="تخصیص‌ها">
        {data.allocations.length === 0 ? (
          <p className={styles.muted}>تخصیصی ثبت نشده است.</p>
        ) : (
          <div className={styles.tableWrap} role="region" aria-label="تخصیص‌ها" tabIndex={0}>
            <table className={`${styles.table} ${styles.cards}`} role="table">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">رتبه</th>
                  <th role="columnheader" scope="col">نام مستعار</th>
                  <th role="columnheader" scope="col">مقدار</th>
                  <th role="columnheader" scope="col">قیمت واحد</th>
                  <th role="columnheader" scope="col">وضعیت</th>
                  <th role="columnheader" scope="col">دعوت ذخیره</th>
                  <th role="columnheader" scope="col">مهلت رزرو</th>
                  <th role="columnheader" scope="col">دلیل آزادسازی</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {data.allocations.map((a) => (
                  <tr role="row" key={a.allocationId}>
                    <td role="cell" data-label="رتبه" className={styles.num}>{marketNumber(a.rank)}</td>
                    <td role="cell" data-label="نام مستعار" className={styles.mono}>{a.alias}</td>
                    <td role="cell" data-label="مقدار" className={styles.num}>{marketNumber(a.quantity)}</td>
                    <td role="cell" data-label="قیمت واحد" className={styles.num}>{marketNumber(a.unitPrice)}</td>
                    <td role="cell" data-label="وضعیت">{labelOf(ALLOCATION_STATUS_LABELS, a.status)}</td>
                    <td role="cell" data-label="دعوت ذخیره">{a.reserveInvitation ? "بله" : "خیر"}</td>
                    <td role="cell" data-label="مهلت رزرو">{marketTs(a.reservationExpiresAt)}</td>
                    <td role="cell" data-label="دلیل آزادسازی">{labelOf(MARKET_REASON_LABELS, a.releaseReason)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className={styles.muted}>«انتخاب مشروط» قرارداد نهایی نیست و تا تأیید و امضا می‌تواند آزاد شود.</p>
      </Panel>

      <Panel title="صورت‌حساب‌های کارمزد">
        {data.invoices.length === 0 ? (
          <p className={styles.muted}>صورت‌حسابی صادر نشده است.</p>
        ) : (
          <div className={styles.tableWrap} role="region" aria-label="صورت‌حساب‌های کارمزد" tabIndex={0}>
            <table className={`${styles.table} ${styles.cards}`} role="table">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">زمان صدور</th>
                  <th role="columnheader" scope="col">طرف بدهکار</th>
                  <th role="columnheader" scope="col">مبلغ کارمزد (ریال)</th>
                  <th role="columnheader" scope="col">وضعیت</th>
                  <th role="columnheader" scope="col">شناسه‌ی تخصیص</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {data.invoices.map((i) => (
                  <tr role="row" key={i.invoiceId}>
                    <td role="cell" data-label="زمان صدور">{marketTs(i.issuedAt)}</td>
                    <td role="cell" data-label="طرف بدهکار">{labelOf(LIABLE_SIDE_LABELS, i.liableSide)}</td>
                    <td role="cell" data-label="مبلغ کارمزد (ریال)" className={styles.num}>{marketNumber(i.feeAmount)}</td>
                    <td role="cell" data-label="وضعیت">{labelOf(INVOICE_STATUS_LABELS, i.status)}</td>
                    <td role="cell" data-label="شناسه‌ی تخصیص" className={styles.mono} title={i.allocationId}>{shortId(i.allocationId)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

export default function MarketCompetitionDetailPage() {
  const router = useRouter();
  const id = typeof router.query.id === "string" ? router.query.id : null;
  const { capabilities, error } = useMarketCapabilities();
  return (
    <>
      <Head>
        <title>جزئیات رقابت · همسو ادمین</title>
      </Head>
      <AdminShell title="جزئیات رقابت" support="رتبه‌بندی، تخصیص‌ها و صورت‌حساب‌های یک رقابت.">
        <MarketSectionLinks current="competitions" />
        <MarketGate command="competition.view" capabilities={capabilities} error={error}>
          {id ? <DetailView id={id} capabilities={capabilities} /> : null}
        </MarketGate>
      </AdminShell>
    </>
  );
}
