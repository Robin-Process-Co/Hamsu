import Head from "next/head";
import { useRouter } from "next/router";
import { useEffect, useState } from "react";
import { AdminShell } from "../../../components/AdminShell";
import { MarketGate } from "../../../components/marketplace/MarketGate";
import { MarketSectionLinks } from "../../../components/marketplace/MarketSectionLinks";
import styles from "../../../components/marketplace/marketplace.module.css";
import { Fact, Facts } from "../../../components/ui/Record";
import { Status } from "../../../components/ui/Status";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { useCommandHold } from "../../../lib/admin-command";
import { MODE_LABELS, competitionStatus, labelOf, marketNumber, marketTs } from "../../../lib/market-admin-labels";
import { useMarketCapabilities, useMarketLoad } from "../../../lib/use-market-admin";

type Detail = {
  opportunityId: string;
  title: string | null;
  mode: string;
  transactionCurrency: string;
  priceUnit: string | null;
  quantityUnit: string | null;
  quantityCap: string;
  basePrice: string;
  startTime: string;
  endTime: string;
  status: string;
  paused?: boolean;
  acceptsOffers: boolean;
  activeOfferCount: number;
  serverTime: string;
};

function DetailView(props: { id: string; onTitle: (title: string | null) => void }) {
  const { data, loading, error } = useMarketLoad<Detail>(`/competitions/${props.id}`);
  const signedOut = useCommandHold().phase === "signed_out";
  // The page is named after its record, and by no record without a session.
  const { onTitle } = props;
  const title = signedOut || !data ? null : data.title || "فرصت بدون عنوان";
  useEffect(() => onTitle(title), [onTitle, title]);
  if (error) return <StatusBanner tone="error">{error}</StatusBanner>;
  if (loading && !data) return <p className={styles.muted} role="status">در حال بارگذاری…</p>;
  if (!data || signedOut) return null;
  const status = competitionStatus(data);
  return (
    <div className={styles.stack}>
      {status.paused ? (
        <StatusBanner tone="warning">
          این رقابت موقتاً متوقف است و تا ازسرگیری، پیشنهادی ثبت نمی‌شود. زمان پایان تغییر نمی‌کند. اگر رقابت تا آن زمان از سر گرفته نشود، بدون برنده لغو می‌شود.
        </StatusBanner>
      ) : null}
      <Facts summary>
        <Fact label="وضعیت">
          <Status tone={status.tone}>{status.label}</Status>
        </Fact>
        <Fact label="ثبت پیشنهاد">{data.acceptsOffers && !status.paused ? "ممکن است" : "بسته است"}</Fact>
        <Fact label="پیشنهادهای فعال">{marketNumber(data.activeOfferCount)}</Fact>
        <Fact label="نوع">{labelOf(MODE_LABELS, data.mode)}</Fact>
        <Fact label="مقدار کل">{marketNumber(data.quantityCap)}{data.quantityUnit ? ` ${data.quantityUnit}` : ""}</Fact>
        <Fact label="قیمت پایه">{marketNumber(data.basePrice)} <bdi>{data.priceUnit ?? data.transactionCurrency}</bdi></Fact>
        <Fact label="ارز معامله" code="short">{data.transactionCurrency}</Fact>
        <Fact label="شروع">{marketTs(data.startTime)}</Fact>
        <Fact label="پایان">{marketTs(data.endTime)}</Fact>
        <Fact label="ساعت سرور هنگام خواندن">{marketTs(data.serverTime)}</Fact>
      </Facts>
      <p className={styles.muted}>هویت، قیمت و رتبهٔ شرکت‌کننده‌ها محرمانه است و در پنل نشان داده نمی‌شود.</p>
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
          {id ? <DetailView id={id} onTitle={setTitle} /> : null}
        </MarketGate>
      </AdminShell>
    </>
  );
}
