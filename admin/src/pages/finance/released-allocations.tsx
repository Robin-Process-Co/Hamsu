import Head from "next/head";
import { useRouter } from "next/router";
import { useState } from "react";
import { AdminShell } from "../../components/AdminShell";
import { ReleaseCauseForm } from "../../components/finance/ReleaseCauseForm";
import { MarketFilterTabs, marketTabPanel } from "../../components/marketplace/MarketFilterTabs";
import styles from "../../components/marketplace/marketplace.module.css";
import { Button } from "../../components/ui/Button";
import { Entries, Fact, Facts, Openable, RecordSection } from "../../components/ui/Record";
import { Status, type StatusTone } from "../../components/ui/Status";
import { StatusBanner } from "../../components/ui/StatusBanner";
import { LIABLE_SIDE_LABELS, MARKET_REASON_LABELS, labelOf, marketNumber, marketTs, shortId } from "../../lib/market-admin-labels";
import {
  DISPOSITION_LABELS, RELEASE_CAUSE_EFFECTS, RELEASE_CAUSE_LABELS, canRecordCause, participantObligation,
  type ReleaseCause, type ReleasedAllocation, type ReleasedAllocationPage,
} from "../../lib/release-cause";
import { useAdminAccess } from "../../lib/use-admin-access";
import { useMarketLoad } from "../../lib/use-market-admin";

const VIEWS = [{ value: "waiting", label: "در انتظار" }, { value: "", label: "همه" }];
const TONES: Record<string, StatusTone> = {
  held_undetermined: "unsure", payable_pending_invoice: "wait", held_organizer_rule_open: "wait", closed_without_invoice: "good", invoiced: "good",
};

function Allocation(props: { item: ReleasedAllocation; onRecorded: (cause: string) => void; onChanged: () => void }) {
  const { item } = props;
  const own = participantObligation(item);
  return (
    <Openable
      name={<>آزادشده در {marketTs(item.releasedAt)}</>}
      sub={<>{labelOf(MARKET_REASON_LABELS, item.releaseReason)}، تخصیص <bdi dir="ltr" title={item.allocationId}>{shortId(item.allocationId)}</bdi></>}
      state={own ? <Status tone={TONES[own.disposition] ?? "unsure"}>{labelOf(DISPOSITION_LABELS, own.disposition)}</Status> : undefined}
    >
      <div className={styles.sections}>
        <Facts>
          <Fact label="علت ثبت‌شده">{item.causeInForce ? labelOf(RELEASE_CAUSE_LABELS, item.causeInForce.cause) : "ثبت نشده"}</Fact>
          <Fact label="شناسهٔ تخصیص" code="long">{item.allocationId}</Fact>
          <Fact label="شناسهٔ فرصت" code="long">{item.opportunityId}</Fact>
        </Facts>
        <RecordSection title="کارمزد دو طرف" note="مبلغ‌ها همان است که هنگام تخصیص ثبت شده است.">
          <Entries
            empty="کارمزدی ثبت نشده است."
            items={item.obligations.map((o) => ({
              key: o.obligationId,
              name: <>{labelOf(LIABLE_SIDE_LABELS, o.liableSide)} <bdi dir="ltr" title={o.liablePartyId}>{shortId(o.liablePartyId)}</bdi>، {marketNumber(o.feeAmountIrr)} ریال</>,
              state: labelOf(DISPOSITION_LABELS, o.disposition),
            }))}
          />
        </RecordSection>
        <RecordSection title="سابقهٔ تشخیص علت">
          <Entries
            empty="هنوز علتی ثبت نشده است."
            items={item.history.map((h) => ({
              key: h.causeId,
              name: (
                <>
                  <strong>{labelOf(RELEASE_CAUSE_LABELS, h.cause)}</strong>: <bdi>{h.reason}</bdi>
                  {h.evidenceReference ? <>، مدرک: <bdi>{h.evidenceReference}</bdi></> : null}
                </>
              ),
              state: <>{marketTs(h.recordedAt)}، <bdi dir="ltr" title={h.recordedBy}>{shortId(h.recordedBy)}</bdi></>,
            }))}
          />
        </RecordSection>
        {canRecordCause(item) ? (
          <RecordSection title="ثبت علت">
            <ReleaseCauseForm item={item} onRecorded={props.onRecorded} onChanged={props.onChanged} />
          </RecordSection>
        ) : null}
      </div>
    </Openable>
  );
}

function ReleasedAllocations() {
  const router = useRouter();
  // The view lives in the address, so a reload or the back button keeps it.
  const view = router.query.view === "all" ? "" : "waiting";
  const [pages, setPages] = useState<string[]>([]);
  const [recorded, setRecorded] = useState<string | null>(null);
  const after = pages[pages.length - 1];
  const params = new URLSearchParams();
  if (view === "") params.set("includeSettled", "true");
  if (after) params.set("after", after);
  const query = params.toString();
  const { data, loading, error, reload } = useMarketLoad<ReleasedAllocationPage>(`/api/finance/released-allocations${query ? `?${query}` : ""}`);

  function choose(next: string) {
    setPages([]);
    setRecorded(null);
    void router.replace({ pathname: router.pathname, query: next === "" ? { view: "all" } : {} }, undefined, { shallow: true });
  }
  function turn(next: string[]) {
    setRecorded(null);
    setPages(next);
  }

  return (
    <>
      <div className={styles.toolbar}>
        <MarketFilterTabs label="نمای فهرست" options={VIEWS} value={view} onChange={choose} idPrefix="released" />
      </div>
      <div {...marketTabPanel("released", VIEWS, view)} className={`${styles.tabPanel} ${styles.stack}`}>
        {recorded ? <StatusBanner tone="success">علت ثبت شد: {labelOf(RELEASE_CAUSE_LABELS, recorded)}. {RELEASE_CAUSE_EFFECTS[recorded as ReleaseCause]}</StatusBanner> : null}
        {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        {loading && !data ? <p className={styles.muted} role="status">در حال بارگذاری…</p> : null}
        {!error && data?.items.length === 0 ? (
          <p className={styles.muted}>{view === "" ? "تخصیص آزادشده‌ای با کارمزد ثبت‌شده وجود ندارد." : "تخصیصی در انتظار نیست."}</p>
        ) : null}
        {data && data.items.length > 0 ? (
          <div>
            {data.items.map((item) => (
              <Allocation
                key={item.allocationId}
                item={item}
                onRecorded={(cause) => {
                  setRecorded(cause);
                  reload();
                }}
                onChanged={reload}
              />
            ))}
          </div>
        ) : null}
        {pages.length > 0 || data?.nextAfter ? (
          <div className={styles.actions}>
            <Button variant="secondary" disabled={pages.length === 0 || loading} onClick={() => turn(pages.slice(0, -1))}>قبلی</Button>
            <Button variant="secondary" disabled={!data?.nextAfter || loading} onClick={() => data?.nextAfter && turn([...pages, data.nextAfter])}>بعدی</Button>
          </div>
        ) : null}
      </div>
    </>
  );
}

/** Super Admin only (D-281). The gate explains; the service decides from the operator's own token. */
export default function ReleasedAllocationsPage() {
  const access = useAdminAccess();
  return (
    <>
      <Head>
        <title>تخصیص‌های آزادشده · همسو ادمین</title>
      </Head>
      <AdminShell title="تخصیص‌های آزادشده" support="علت آزادشدن هر تخصیص را ثبت کنید تا وضعیت کارمزد شرکت‌کننده روشن شود.">
        {access.phase === "ready" && !access.isSingletonSuperAdmin ? <StatusBanner tone="error">این بخش فقط برای مدیر ارشد است.</StatusBanner> : null}
        {access.phase === "ready" && access.isSingletonSuperAdmin ? <ReleasedAllocations /> : null}
      </AdminShell>
    </>
  );
}
