import Link from "next/link";
import { useRouter } from "next/router";
import { useEffect, useState } from "react";
import { useTranslation } from "next-i18next/pages";
import { Amount, EmptyBlock, ErrorBlock, Instant, LoadingBlock, Term, TimeLeft } from "@/components/market/MarketParts";
import { usePaged, useQueryChoice } from "@/components/market/MyLists";
import styles from "@/components/market/market.module.css";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { TabPanel, Tabs } from "@/components/ui/Tabs";
import { useSessionMe } from "@/lib/auth/useSessionMe";
import { financeApi } from "@/lib/finance/api";
import { confirmationWithdrawn, deadlineState, invoiceState, isTestInvoice } from "@/lib/finance/invoices";
import type { FeeAccount, OwnReceipts, PayerInvoice, PayerInvoiceDetail } from "@/lib/finance/types";
import { isMarketApiError } from "@/lib/market/api";
import { formatInteger } from "@/lib/market/decimal";
import { isRefusal, useLoad } from "@/lib/market/useLoad";
import { ReceiptPanel } from "./Receipts";

/** The state in the approved words (D-179), and the mark of a test invoice beside it (D-362). */
function InvoiceBadges({ invoice }: { invoice: PayerInvoice }) {
  const { t } = useTranslation("market");
  const { me } = useSessionMe();
  const state = invoiceState(invoice);
  return (
    <div className={styles.badges}>
      <span className={`${styles.badge} ${styles[`tone_${state.tone}`]}`}>{t(`market:finance.status.${state.key}`)}</span>
      {isTestInvoice(invoice, me) ? <span className={`${styles.badge} ${styles.tone_warning}`}>{t("market:finance.test")}</span> : null}
    </div>
  );
}

/** An invoice whose opportunity has no title is named by the opportunity's identifier, labelled as one (D-179, addition a). */
const subjectOf = (invoice: PayerInvoice) => (invoice.opportunityTitle
  ? { label: "market:finance.opportunity", text: <bdi>{invoice.opportunityTitle}</bdi> }
  : { label: "market:finance.opportunityId", text: <span className="ltr-isolate">{invoice.opportunityId}</span> });

/** Where to pay, in the words entered for it: plain text with its own lines, and a test text never without its mark. */
function AccountText({ account }: { account: FeeAccount }) {
  const { t } = useTranslation("market");
  return (
    <section className={styles.stack} aria-labelledby="fee-account">
      <div className={styles.badges}>
        <h3 id="fee-account" className={styles.panelTitle}>{t("market:finance.account")}</h3>
        {account.test ? <span className={`${styles.badge} ${styles.tone_warning}`}>{t("market:finance.test")}</span> : null}
      </div>
      <p className={styles.reviewReason} dir="auto">{account.text}</p>
    </section>
  );
}

/** The deadline of an unpaid invoice. Overdue is a state of its own beside the outstanding debt (D-289). */
export function PaymentDeadline({ read }: { read: OwnReceipts | null }) {
  const { t } = useTranslation("market");
  const offsetMs = read?.offsetMs ?? null;
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [read]);
  const state = deadlineState(read, now === null || offsetMs === null ? null : now + offsetMs);
  if (state === "paused" || state === "unknown") return <>{t(`market:finance.due.${state}`)}</>;
  return (
    <span className={styles.badges}>
      <Instant iso={read?.dueAt} />
      {state === "overdue" ? <span className={`${styles.badge} ${styles.tone_error}`}>{t("market:finance.due.overdue")}</span> : null}
      {state === "running" ? <TimeLeft targetIso={read?.dueAt} offsetMs={offsetMs ?? 0} label={t("market:finance.due.left")} /> : null}
    </span>
  );
}

/**
 * The approved explanation of a withdrawn confirmation (D-179, addition c) stands in place of the request to pay:
 * they may have paid. So does the word about a test invoice: nobody is to transfer money for one (D-362).
 * `account` is null where the service gives no account to pay to, undefined until it has answered, and "unread" where the
 * reading failed: that says nothing about whether there is one.
 */
export function InvoiceNotice({ invoice, account }: { invoice: PayerInvoice; account?: FeeAccount | "unread" | null }) {
  const { t } = useTranslation("market");
  const { me, failed, offline } = useSessionMe();
  const withdrawn = confirmationWithdrawn(invoice);
  const test = invoice.outstanding && isTestInvoice(invoice, me);
  // Neither the invoice nor the account says whether this is a test: no request to pay, which would read as a real one.
  const unread = invoice.outstanding && invoice.syntheticTest === undefined && !me && Boolean(failed || offline);
  const toPay = invoice.outstanding && !withdrawn && !test && !unread;
  return (
    <>
      {withdrawn ? (
        <Alert tone="warning">
          {t("market:finance.withdrawnNotice")} <Link href="/auth/support">{t("market:confirmation.support")}</Link>
        </Alert>
      ) : null}
      {test ? <p className={styles.note}><strong>{t("market:finance.testNotice")}</strong></p> : null}
      {unread ? <Alert tone="warning">{t("market:finance.testUnread")}</Alert> : null}
      {toPay ? <p className={styles.note}>{t("market:finance.howToPay")}{account === null ? <> {t("market:finance.noAccount")}</> : account === "unread" ? <> {t("market:finance.accountUnread")}</> : null}</p> : null}
      {account && account !== "unread" && (toPay || (test && !withdrawn)) ? <AccountText account={account} /> : null}
    </>
  );
}

export function InvoiceCard({ invoice }: { invoice: PayerInvoice }) {
  const { t } = useTranslation("market");
  const subject = subjectOf(invoice);
  return (
    <article className={styles.card}>
      <div className={styles.cardHeader}>
        <InvoiceBadges invoice={invoice} />
        <h2 className={styles.cardTitle}>
          <Link href={`/finance/invoices/${invoice.invoiceId}`}><span className="ltr-isolate">{invoice.invoiceNumber}</span></Link>
        </h2>
        <p className={styles.note}>{invoice.opportunityTitle ? null : <>{t(subject.label)}{": "}</>}{subject.text}</p>
      </div>
      <dl className={styles.terms}>
        <Term label={t("market:finance.feeAmount")}><Amount value={invoice.feeAmount} unit={t("market:finance.irr")} /></Term>
        <Term label={t("market:finance.outstanding")}><Amount value={invoice.outstandingAmount} unit={t("market:finance.irr")} /></Term>
        <Term label={t("market:finance.issuedAt")}><Instant iso={invoice.issuedAt} /></Term>
      </dl>
    </article>
  );
}

function InvoiceRows({ outstanding }: { outstanding: boolean }) {
  const { t } = useTranslation("market");
  const list = usePaged<PayerInvoice>((cursor) => financeApi.listInvoices({ ...(outstanding ? { outstanding } : {}), cursor, limit: 12 }), String(outstanding));
  if (list.loading) return <LoadingBlock label={t("market:loading")} />;
  // A later page that fails leaves the invoices already shown in place.
  if (list.error && list.items.length === 0) return <ErrorBlock error={list.error} onRetry={() => void list.load(null)} />;
  if (list.items.length === 0) {
    return <EmptyBlock title={t(outstanding ? "market:finance.noneOutstanding" : "market:finance.emptyTitle")} body={t("market:finance.emptyBody")} />;
  }
  return (
    <div className={styles.stack}>
      <div className={styles.grid}>{list.items.map((invoice) => <InvoiceCard key={invoice.invoiceId} invoice={invoice} />)}</div>
      {list.error ? <ErrorBlock error={list.error} /> : null}
      {list.cursor ? (
        <div className={styles.center}>
          <Button variant="secondary" loading={list.loadingMore} onClick={() => void list.load(list.cursor)}>{t("market:actions.loadMore")}</Button>
        </div>
      ) : null}
    </div>
  );
}

/** M07: the fee invoices of the signed-in payer. No wallet, no balance and no online payment. */
export function InvoiceList() {
  const { t } = useTranslation("market");
  const [choice, setChoice] = useQueryChoice("show", ["all"]);
  const value = choice || "outstanding";
  return (
    <div className={styles.stack}>
      <p className={styles.note}>{t("market:finance.intro")}</p>
      <Tabs
        idBase="invoices"
        label={t("market:finance.listTabs")}
        value={value}
        onChange={(id) => setChoice(id === "all" ? id : "")}
        items={[{ id: "outstanding", label: t("market:finance.tabOutstanding") }, { id: "all", label: t("market:finance.tabAll") }]}
      />
      <TabPanel idBase="invoices" id="outstanding" active={value === "outstanding"} lazy><InvoiceRows outstanding /></TabPanel>
      <TabPanel idBase="invoices" id="all" active={value === "all"} lazy><InvoiceRows outstanding={false} /></TabPanel>
    </div>
  );
}

export function InvoiceHistory({ invoice }: { invoice: PayerInvoiceDetail }) {
  const { t } = useTranslation("market");
  const { locale = "fa" } = useRouter();
  if (invoice.confirmations.length === 0 && invoice.history.length === 0) return <p className={styles.note}>{t("market:finance.noHistory")}</p>;
  return (
    <div className={styles.stack}>
      {invoice.confirmations.map((item) => (
        <section key={item.sequence} className={styles.stack} aria-labelledby={`confirmation-${item.sequence}`}>
          <div className={styles.panelHeader}>
            <h3 id={`confirmation-${item.sequence}`} className={styles.panelTitle}>{t("market:finance.confirmation", { n: formatInteger(item.sequence, locale) })}</h3>
            <span className={`${styles.badge} ${item.state === "standing" ? styles.tone_success : styles.tone_warning}`}>
              {t(item.state === "standing" ? "market:finance.standing" : "market:finance.withdrawn")}
            </span>
          </div>
          <dl className={styles.terms}>
            <Term label={t("market:finance.paidAt")}><Instant iso={item.paidAt} /></Term>
            <Term label={t("market:finance.confirmedAt")}><Instant iso={item.confirmedAt} /></Term>
            {item.withdrawnAt ? <Term label={t("market:finance.withdrawnAt")}><Instant iso={item.withdrawnAt} /></Term> : null}
          </dl>
        </section>
      ))}
      {invoice.history.length > 0 ? (
        <section className={styles.stack} aria-labelledby="invoice-changes">
          <h3 id="invoice-changes" className={styles.panelTitle}>{t("market:finance.changes")}</h3>
          <ul className={styles.documentList}>
            {invoice.history.map((change, index) => (
              <li key={index} className={styles.documentRow}>
                <span>
                  {t("market:finance.change", {
                    from: t(`market:finance.status.${invoiceState({ status: change.previousStatus }).key}`),
                    to: t(`market:finance.status.${invoiceState({ status: change.resultingStatus }).key}`),
                  })}
                </span>
                <Instant iso={change.recordedAt} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

const TABS = ["receipts", "details", "history"] as const;
type TabId = (typeof TABS)[number];

/** One invoice: what is owed stays above the tabs; receipts, details and history are in them. */
export function InvoiceDetail({ invoiceId }: { invoiceId: string }) {
  const { t } = useTranslation("market");
  const { locale = "fa" } = useRouter();
  const invoice = useLoad(() => financeApi.getInvoice(invoiceId), [invoiceId]);
  const receipts = useLoad(() => financeApi.listReceipts(invoiceId), [invoiceId]);
  const [choice, setChoice] = useQueryChoice("tab", TABS);
  const [edited, setEdited] = useState(false);
  const tab = (choice || "receipts") as TabId;
  const back = <div><Link className={styles.linkButtonSecondary} href="/finance/invoices">{t("market:finance.back")}</Link></div>;

  // A refusal takes the data away; a refresh that merely failed leaves it and says so.
  if (invoice.error && (!invoice.data || isRefusal(invoice.error))) {
    return <div className={styles.stack}><ErrorBlock error={invoice.error} onRetry={() => void invoice.reload()} />{back}</div>;
  }
  if (!invoice.data) return <LoadingBlock label={t("market:loading")} />;
  const item = invoice.data;
  const subject = subjectOf(item);
  const irr = t("market:finance.irr");
  const reload = async () => (await Promise.all([receipts.reload(), invoice.reload()])).every(Boolean);
  // What a refusal took away is gone; a read that failed otherwise leaves nothing to say about deadline or account.
  const payment = isRefusal(receipts.error) ? null : receipts.data;
  const answered = Boolean(receipts.data || receipts.error);
  const notOpened = isMarketApiError(receipts.error) && receipts.error.code === "RECEIPT_ROUTES_NOT_AVAILABLE";

  const account = !answered ? undefined : payment ? payment.feeAccount ?? null : notOpened ? null : "unread";

  return (
    <div className={styles.stack}>
      {back}
      <section className={styles.panel} aria-labelledby="invoice-number">
        <header className={styles.panelHeader}>
          <h2 id="invoice-number" className={styles.pageTitle}>{t("market:finance.invoice")} <span className="ltr-isolate">{item.invoiceNumber}</span></h2>
          <InvoiceBadges invoice={item} />
        </header>
        <dl className={styles.terms}>
          <Term label={t("market:finance.outstanding")}><Amount value={item.outstandingAmount} unit={irr} /></Term>
          {item.outstanding && answered ? <Term label={t("market:finance.due.label")}><PaymentDeadline read={payment} /></Term> : null}
          <Term label={t("market:finance.feeAmount")}><Amount value={item.feeAmount} unit={irr} /></Term>
          <Term label={t("market:finance.issuedAt")}><Instant iso={item.issuedAt} /></Term>
          {item.settledAt ? <Term label={t("market:finance.settledAt")}><Instant iso={item.settledAt} /></Term> : null}
        </dl>
        <InvoiceNotice invoice={item} account={account} />
      </section>
      {invoice.error ? <Alert tone="warning">{t("market:finance.stale")}</Alert> : null}
      <Tabs<TabId>
        idBase="invoice"
        label={t("market:finance.detailTabs")}
        value={tab}
        onChange={(id) => setChoice(id === "receipts" ? "" : id)}
        items={[
          {
            id: "receipts", label: t("market:finance.tabReceipts"), editedLabel: edited ? t("market:finance.unsent") : null,
            count: receipts.data && !receipts.error ? formatInteger(receipts.data.receipts.length, locale) : null,
          },
          { id: "details", label: t("market:finance.tabDetails") },
          { id: "history", label: t("market:finance.tabHistory") },
        ]}
      />
      <TabPanel idBase="invoice" id="receipts" active={tab === "receipts"}>
        {notOpened ? <Alert tone="info">{t("market:finance.closed.not_available")}</Alert> : null}
        {!notOpened && receipts.error && (!receipts.data || isRefusal(receipts.error)) ? <ErrorBlock error={receipts.error} onRetry={() => void receipts.reload()} /> : null}
        {!receipts.data && !receipts.error ? <LoadingBlock label={t("market:loading")} /> : null}
        {receipts.data && !notOpened && !isRefusal(receipts.error) ? (
          <div className={styles.stack}>
            {receipts.error ? <Alert tone="warning">{t("market:finance.stale")}</Alert> : null}
            <ReceiptPanel data={receipts.data} outstanding={item.outstanding} onReload={reload} onEdited={setEdited} />
          </div>
        ) : null}
      </TabPanel>
      <TabPanel idBase="invoice" id="details" active={tab === "details"}>
        <dl className={styles.terms}>
          <Term label={t(subject.label)}>{subject.text}</Term>
          <Term label={t("market:finance.side")}>{t(item.liableSide === "organizer" ? "market:finance.sideOrganizer" : "market:finance.sideWinner")}</Term>
          <Term label={t("market:finance.basis")}><Amount value={item.feeBasisAmount} unit={irr} /></Term>
          <Term label={t("market:finance.rate")}><Amount value={item.feeRatePercent} unit={t("market:finance.percent")} /></Term>
        </dl>
        <p className={styles.note}>{t("market:finance.numberNote")}</p>
      </TabPanel>
      <TabPanel idBase="invoice" id="history" active={tab === "history"}><InvoiceHistory invoice={item} /></TabPanel>
    </div>
  );
}
