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
  marketTs, MARKET_REASON_LABELS, marketNumber, shortId } from "../../../lib/market-admin-labels";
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
  if (error) return <StatusBanner tone="error">{error}</StatusBanner>;
  if (loading && !data) return <p className={styles.muted} role="status">در حال بارگذاری…</p>;
  if (!data) return null;
  const mayInvalidate = data.phase === "open" && canRun(props.capabilities, "offer.invalidate");
  const target = data.ranking.find((r) => r.offerId === selected) ?? null;
  return (
    <div className={styles.stack}>
      <Panel title="وضعیت رقابت">
        <dl className={styles.terms}>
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
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">رتبه</th>
                  <th scope="col">نام مستعار</th>
                  <th scope="col">قیمت واحد</th>
                  <th scope="col">مقدار</th>
                  <th scope="col">امتیاز</th>
                  <th scope="col">زمان ثبت</th>
                  <th scope="col">شماره‌ی ثبت</th>
                  <th scope="col">خودکار</th>
                  <th scope="col">شناسه‌ی شرکت‌کننده</th>
                  {mayInvalidate ? <th scope="col">عملیات</th> : null}
                </tr>
              </thead>
              <tbody>
                {data.ranking.map((r) => (
                  <tr key={r.offerId}>
                    <td className={styles.num}>{marketNumber(r.rank)}</td>
                    <td className={styles.mono}>{r.alias}</td>
                    <td className={styles.num}>{marketNumber(r.unitPrice)}</td>
                    <td className={styles.num}>{marketNumber(r.quantity)}</td>
                    <td className={styles.num}>{marketNumber(r.score)}</td>
                    <td>{marketTs(r.submissionTime)}</td>
                    <td className={styles.mono}>{r.registrationNumber}</td>
                    <td>{r.automatic ? "بله" : "خیر"}</td>
                    <td className={styles.mono} title={r.participantPartyId}>{shortId(r.participantPartyId)}</td>
                    {mayInvalidate ? (
                      <td>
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
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">رتبه</th>
                  <th scope="col">نام مستعار</th>
                  <th scope="col">مقدار</th>
                  <th scope="col">قیمت واحد</th>
                  <th scope="col">وضعیت</th>
                  <th scope="col">دعوت ذخیره</th>
                  <th scope="col">مهلت رزرو</th>
                  <th scope="col">دلیل آزادسازی</th>
                </tr>
              </thead>
              <tbody>
                {data.allocations.map((a) => (
                  <tr key={a.allocationId}>
                    <td className={styles.num}>{marketNumber(a.rank)}</td>
                    <td className={styles.mono}>{a.alias}</td>
                    <td className={styles.num}>{marketNumber(a.quantity)}</td>
                    <td className={styles.num}>{marketNumber(a.unitPrice)}</td>
                    <td>{labelOf(ALLOCATION_STATUS_LABELS, a.status)}</td>
                    <td>{a.reserveInvitation ? "بله" : "خیر"}</td>
                    <td>{marketTs(a.reservationExpiresAt)}</td>
                    <td>{labelOf(MARKET_REASON_LABELS, a.releaseReason)}</td>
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
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">زمان صدور</th>
                  <th scope="col">طرف بدهکار</th>
                  <th scope="col">مبلغ کارمزد (ریال)</th>
                  <th scope="col">وضعیت</th>
                  <th scope="col">شناسه‌ی تخصیص</th>
                </tr>
              </thead>
              <tbody>
                {data.invoices.map((i) => (
                  <tr key={i.invoiceId}>
                    <td>{marketTs(i.issuedAt)}</td>
                    <td>{labelOf(LIABLE_SIDE_LABELS, i.liableSide)}</td>
                    <td className={styles.num}>{marketNumber(i.feeAmount)}</td>
                    <td>{labelOf(INVOICE_STATUS_LABELS, i.status)}</td>
                    <td className={styles.mono} title={i.allocationId}>{shortId(i.allocationId)}</td>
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
