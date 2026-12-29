import Head from "next/head";
import { useRouter } from "next/router";
import { useEffect, useRef, useState } from "react";
import { AdminShell } from "../../../components/AdminShell";
import { MarketFilterTabs, marketTabPanel } from "../../../components/marketplace/MarketFilterTabs";
import { MarketGate, canRun } from "../../../components/marketplace/MarketGate";
import { MarketSectionLinks } from "../../../components/marketplace/MarketSectionLinks";
import { Pager, usePaged } from "../../../components/marketplace/RowDetails";
import styles from "../../../components/marketplace/marketplace.module.css";
import { Button } from "../../../components/ui/Button";
import { TextArea } from "../../../components/ui/Field";
import { Fact, Facts, Settings } from "../../../components/ui/Record";
import records from "../../../components/ui/Records.module.css";
import { Status, type StatusTone } from "../../../components/ui/Status";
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
import { useCommandHold, useKeepsTypedText } from "../../../lib/admin-command";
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

const ALLOCATION_TONES: Record<string, StatusTone> = { provisional: "wait", finalized: "good", released: "bad", superseded: "bad" };
const INVOICE_TONES: Record<string, StatusTone> = { issued: "wait", debt_posted: "wait", partially_paid: "wait", settled: "good", voided: "bad" };

function phaseTone(data: Detail): StatusTone {
  if (data.holdReason) return "unsure";
  if (data.phase === "cancelled" || data.outcome === "closed_no_winner") return "bad";
  return data.phase === "open" || data.outcome === "closed_allocated" ? "good" : "wait";
}

function Invalidate(props: { opportunityId: string; row: RankingRow; onCancel: () => void; onDone: () => void }) {
  // The form opens below the table: the focus goes to it, or a long list would hide that it opened.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [props.row.offerId]);
  const signedOut = useCommandHold().phase === "signed_out";
  const [reason, setReason] = useState("");
  const [impact, setImpact] = useState("");
  useKeepsTypedText(reason !== "" || impact !== "");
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
    <Settings>
      <section className={styles.stack} aria-labelledby="invalidate-title">
      <h2 id="invalidate-title" ref={heading} tabIndex={-1} className={styles.formTitle}>
        ابطال استثنایی پیشنهاد{signedOut ? null : <> <bdi dir="ltr">{props.row.alias}</bdi></>}
      </h2>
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
        <Button variant="secondary" disabled={busy} onClick={props.onCancel}>
          انصراف
        </Button>
      </div>
      </section>
    </Settings>
  );
}

function DetailView(props: { id: string; capabilities: MarketCapabilities | null; onTitle: (title: string | null) => void }) {
  const { data, loading, error, reload } = useMarketLoad<Detail>(`/competitions/${props.id}`);
  const [selected, setSelected] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [exact, setExact] = useState(false);
  // Records are not shown without a session; the typed reason stays.
  const signedOut = useCommandHold().phase === "signed_out";
  const [section, setSection] = useState("ranking");
  const ranking = usePaged(data?.ranking ?? [], 8);
  const allocations = usePaged(data?.allocations ?? [], 8);
  const invoices = usePaged(data?.invoices ?? [], 8);
  // The page is named after its record, and by no record without a session.
  const { onTitle } = props;
  const title = signedOut || !data ? null : data.title || "فرصت بدون عنوان";
  useEffect(() => onTitle(title), [onTitle, title]);
  if (error) return <StatusBanner tone="error">{error}</StatusBanner>;
  if (loading && !data) return <p className={styles.muted} role="status">در حال بارگذاری…</p>;
  if (!data) return null;
  const mayInvalidate = data.phase === "open" && canRun(props.capabilities, "offer.invalidate");
  const target = data.ranking.find((r) => r.offerId === selected) ?? null;
  const priceUnit = data.priceUnit ?? data.transactionCurrency;
  const priceLabel = `قیمت واحد (${priceUnit})`;
  const quantityLabel = data.quantityUnit ? `مقدار (${data.quantityUnit})` : "مقدار";
  const sections = [
    { value: "ranking", label: `رتبه‌بندی (${marketNumber(data.ranking.length)})` },
    { value: "allocations", label: `تخصیص‌ها (${marketNumber(data.allocations.length)})` },
    { value: "invoices", label: `صورت‌حساب‌ها (${marketNumber(data.invoices.length)})` },
  ];
  return (
    <div className={styles.stack}>
      {signedOut ? null : (
      <>
      {data.holdReason ? (
        <StatusBanner tone="warning">
          نهایی‌سازی متوقف است: {labelOf(MARKET_REASON_LABELS, data.holdReason)}.{" "}
          {/* These conditions cannot be bound later (opportunity-publishing.md), so nothing resumes by itself. */}
          {data.holdReason === "fee_conditions_not_bound"
            ? "تخصیص یا صورت‌حسابی ساخته نمی‌شود و این توقف خودکار برطرف نمی‌شود."
            : "تا رفع علت، تخصیص یا صورت‌حسابی ساخته نمی‌شود."}
        </StatusBanner>
      ) : null}
      <Facts summary>
        <Fact label="مرحله">
          <Status tone={phaseTone(data)}>{data.outcome ? labelOf(COMPETITION_OUTCOME_LABELS, data.outcome) : labelOf(COMPETITION_PHASE_LABELS, data.phase)}</Status>
        </Fact>
        {data.outcomeReason ? <Fact label="دلیل نتیجه">{labelOf(MARKET_REASON_LABELS, data.outcomeReason)}</Fact> : null}
        <Fact label="نوع">{labelOf(MODE_LABELS, data.mode)}</Fact>
        <Fact label="مقدار کل">{marketNumber(data.quantityCap)}{data.quantityUnit ? ` ${data.quantityUnit}` : ""}</Fact>
        {data.remainderRequestedQuantity ? <Fact label="مقدار باقی‌ماندهٔ درخواست‌شده">{marketNumber(data.remainderRequestedQuantity)}</Fact> : null}
        <Fact label="قیمت پایه">{marketNumber(data.basePrice)} <bdi>{priceUnit}</bdi></Fact>
        <Fact label="ارز معامله" code="short">{data.transactionCurrency}</Fact>
        <Fact label="شروع">{marketTs(data.startTime)}</Fact>
        <Fact label="پایان">{marketTs(data.endTime)}</Fact>
        <Fact label="ساعت سرور هنگام خواندن">{marketTs(data.serverTime)}</Fact>
      </Facts>

      <div>
        <MarketFilterTabs label="بخش‌های رقابت" options={sections} value={section} onChange={setSection} idPrefix="section" />
        <div {...marketTabPanel("section", sections, section)} className={styles.tabPanel}>
      {section === "ranking" ? (
        <>
        {data.ranking.length === 0 ? (
          <p className={styles.muted}>پیشنهاد معتبری ثبت نشده است.</p>
        ) : (
          <div className={records.wrap} role="region" aria-label="رتبه‌بندی پیشنهادها" tabIndex={0}>
            <table className={records.table} role="table">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">پیشنهاد</th>
                  <th role="columnheader" scope="col">{priceLabel}</th>
                  <th role="columnheader" scope="col">{quantityLabel}</th>
                  <th role="columnheader" scope="col">امتیاز</th>
                  <th role="columnheader" scope="col">زمان ثبت</th>
                  {mayInvalidate ? <th role="columnheader" scope="col">عملیات</th> : null}
                </tr>
              </thead>
              <tbody role="rowgroup">
                {ranking.page.map((r) => (
                  <tr role="row" key={r.offerId} className={records.row}>
                    <td role="cell">
                      <span className={records.title}>رتبهٔ {marketNumber(r.rank)}، <bdi dir="ltr">{r.alias}</bdi></span>
                      <span className={records.sub}>
                        شمارهٔ ثبت <bdi dir="ltr">{r.registrationNumber}</bdi>، شرکت‌کننده <bdi dir="ltr" title={r.participantPartyId}>{shortId(r.participantPartyId)}</bdi>{r.automatic ? "، پیشنهاد خودکار" : ""}
                      </span>
                    </td>
                    <td role="cell" className={styles.num}><span className={records.phoneLabel}>{priceLabel}: </span>{marketNumber(r.unitPrice)}</td>
                    <td role="cell" className={styles.num}><span className={records.phoneLabel}>{quantityLabel}: </span>{marketNumber(r.quantity)}</td>
                    <td role="cell" className={styles.num} title={marketNumber(r.score)}><span className={records.phoneLabel}>امتیاز: </span>{exact ? marketNumber(r.score) : marketScore(r.score)}</td>
                    <td role="cell"><span className={records.phoneLabel}>زمان ثبت: </span>{marketTs(r.submissionTime)}</td>
                    {mayInvalidate ? (
                      <td role="cell">
                        <Button variant="secondary" onClick={() => setSelected(r.offerId)}>ابطال</Button>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager index={ranking.index} pages={ranking.pages} total={data.ranking.length} go={ranking.go} label="صفحه‌های رتبه‌بندی" />
        {data.ranking.length > 0 ? (
          <div className={styles.actions}>
            <button type="button" className={styles.textButton} aria-pressed={exact} onClick={() => setExact((on) => !on)}>
              نمایش امتیاز دقیق
            </button>
            <span className={styles.muted}>
              امتیاز تا دو رقم اعشار نمایش داده می‌شود؛ رتبه‌بندی با امتیاز دقیق است.
            </span>
          </div>
        ) : null}
        </>
      ) : null}

      {section === "allocations" ? (
        <>
        {data.allocations.length === 0 ? (
          <p className={styles.muted}>تخصیصی ثبت نشده است.</p>
        ) : (
          <div className={records.wrap} role="region" aria-label="تخصیص‌ها" tabIndex={0}>
            <table className={records.table} role="table">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">تخصیص</th>
                  <th role="columnheader" scope="col">وضعیت</th>
                  <th role="columnheader" scope="col">{quantityLabel}</th>
                  <th role="columnheader" scope="col">{priceLabel}</th>
                  <th role="columnheader" scope="col">مهلت رزرو</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {allocations.page.map((a) => (
                  <tr role="row" key={a.allocationId} className={records.row}>
                    <td role="cell">
                      <span className={records.title}>رتبهٔ {marketNumber(a.rank)}، <bdi dir="ltr">{a.alias}</bdi></span>
                      {a.reserveInvitation ? <span className={records.sub}>با دعوت از فهرست ذخیره</span> : null}
                    </td>
                    <td role="cell">
                      <Status tone={ALLOCATION_TONES[a.status] ?? "unsure"}>{labelOf(ALLOCATION_STATUS_LABELS, a.status)}</Status>
                      {a.releaseReason ? <span className={records.sub}>دلیل آزادسازی: {labelOf(MARKET_REASON_LABELS, a.releaseReason)}</span> : null}
                    </td>
                    <td role="cell" className={styles.num}><span className={records.phoneLabel}>{quantityLabel}: </span>{marketNumber(a.quantity)}</td>
                    <td role="cell" className={styles.num}><span className={records.phoneLabel}>{priceLabel}: </span>{marketNumber(a.unitPrice)}</td>
                    <td role="cell"><span className={records.phoneLabel}>مهلت رزرو: </span>{marketTs(a.reservationExpiresAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager index={allocations.index} pages={allocations.pages} total={data.allocations.length} go={allocations.go} label="صفحه‌های تخصیص" />
        <p className={styles.muted}>«انتخاب مشروط» معاملهٔ برقرارشده نیست و تا قطعی‌شدن تخصیص می‌تواند آزاد شود.</p>
        </>
      ) : null}

      {section === "invoices" ? (
        <>
        {data.invoices.length === 0 ? (
          <p className={styles.muted}>صورت‌حسابی صادر نشده است.</p>
        ) : (
          <div className={records.wrap} role="region" aria-label="صورت‌حساب‌های کارمزد" tabIndex={0}>
            <table className={records.table} role="table">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">طرف بدهکار</th>
                  <th role="columnheader" scope="col">وضعیت</th>
                  <th role="columnheader" scope="col">مبلغ کارمزد (ریال)</th>
                  <th role="columnheader" scope="col">زمان صدور</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {invoices.page.map((i) => (
                  <tr role="row" key={i.invoiceId} className={records.row}>
                    <td role="cell">
                      <span className={records.title}>{labelOf(LIABLE_SIDE_LABELS, i.liableSide)}</span>
                      <span className={records.sub}>تخصیص <bdi dir="ltr" title={i.allocationId}>{shortId(i.allocationId)}</bdi></span>
                    </td>
                    <td role="cell"><Status tone={INVOICE_TONES[i.status] ?? "unsure"}>{labelOf(INVOICE_STATUS_LABELS, i.status)}</Status></td>
                    <td role="cell" className={styles.num}><span className={records.phoneLabel}>مبلغ کارمزد (ریال): </span>{marketNumber(i.feeAmount)}</td>
                    <td role="cell"><span className={records.phoneLabel}>زمان صدور: </span>{marketTs(i.issuedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager index={invoices.index} pages={invoices.pages} total={data.invoices.length} go={invoices.go} label="صفحه‌های صورت‌حساب" />
        </>
      ) : null}
        </div>
      </div>
      </>
      )}

      {notice && !signedOut ? <StatusBanner tone="success">{notice}</StatusBanner> : null}
      {mayInvalidate && target ? (
        <Invalidate
          opportunityId={data.opportunityId}
          row={target}
          onCancel={() => setSelected(null)}
          onDone={() => {
            setNotice(`پیشنهاد ${target.alias} باطل و رتبه‌بندی دوباره محاسبه شد.`);
            setSelected(null);
            reload();
          }}
        />
      ) : null}
    </div>
  );
}

export default function MarketCompetitionDetailPage() {
  const router = useRouter();
  const id = typeof router.query.id === "string" ? router.query.id : null;
  const { capabilities, error } = useMarketCapabilities();
  const [title, setTitle] = useState<string | null>(null);
  return (
    <>
      <Head>
        <title>جزئیات رقابت · همسو ادمین</title>
      </Head>
      <AdminShell title={title ?? "جزئیات رقابت"}>
        <MarketSectionLinks current="competitions" />
        <MarketGate command="competition.view" capabilities={capabilities} error={error}>
          {id ? <DetailView id={id} capabilities={capabilities} onTitle={setTitle} /> : null}
        </MarketGate>
      </AdminShell>
    </>
  );
}
