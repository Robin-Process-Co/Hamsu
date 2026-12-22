import { useTranslation } from "next-i18next/pages";
import type { Opportunity } from "@/lib/market/types";
import { Amount, Instant, Term } from "./MarketParts";
import styles from "./market.module.css";

/**
 * Published terms of an opportunity (competition-rules.md §3). Only fields the documents
 * define are shown; a value that was not set is left out instead of shown as an empty row.
 */
export function OpportunityTerms({ item }: { item: Opportunity }) {
  const { t } = useTranslation("market");
  const yes = t("market:yes");
  const no = t("market:no");
  return (
    <dl className={styles.terms}>
      <Term label={t("market:fields.mode")}>{item.mode ? t(`market:mode.${item.mode}`) : "—"}</Term>
      <Term label={t("market:fields.divisible")}>{t(item.divisible ? "market:divisible.yes" : "market:divisible.no")}</Term>
      <Term label={t("market:fields.transactionCurrency")}><span className="ltr-isolate">{item.transactionCurrency}</span></Term>
      <Term label={t("market:fields.quantityCap")}><Amount value={item.quantityCap} unit={item.quantityUnit} /></Term>
      <Term label={t("market:fields.minimumQuantity")}><Amount value={item.minimumQuantity} unit={item.quantityUnit} /></Term>
      <Term label={t("market:fields.quantityStep")}><Amount value={item.quantityStep} unit={item.quantityUnit} /></Term>
      <Term label={t("market:fields.basePrice")}><Amount value={item.basePrice} unit={item.priceUnit ?? item.transactionCurrency} /></Term>
      <Term label={t("market:fields.priceStep")}><Amount value={item.priceStep} unit={item.transactionCurrency} /></Term>
      {item.maxPriceStep ? (
        <Term label={t("market:fields.maxPriceStep")}><Amount value={item.maxPriceStep} unit={item.transactionCurrency} /></Term>
      ) : null}
      <Term label={t("market:fields.weights")}>
        <span>{t("market:fields.priceWeight")}: <Amount value={item.priceWeight} /></span>
        {" · "}
        <span>{t("market:fields.quantityWeight")}: <Amount value={item.quantityWeight} /></span>
      </Term>
      {item.minAllocationQuantity ? (
        <Term label={t("market:fields.minAllocationQuantity")}><Amount value={item.minAllocationQuantity} unit={item.quantityUnit} /></Term>
      ) : null}
      {item.minTotalAllocation ? (
        <Term label={t("market:fields.minTotalAllocation")}><Amount value={item.minTotalAllocation} unit={item.quantityUnit} /></Term>
      ) : null}
      {item.maxWinnerCount ? (
        <Term label={t("market:fields.maxWinnerCount")}><Amount value={String(item.maxWinnerCount)} /></Term>
      ) : null}
      <Term label={t("market:fields.fullCompletionRequired")}>{item.fullCompletionRequired ? yes : no}</Term>
      <Term label={t("market:fields.automaticExtensionEnabled")}>{item.automaticExtensionEnabled ? yes : no}</Term>
      <Term label={t("market:fields.startTime")}><Instant iso={item.startTime} /></Term>
      <Term label={t("market:fields.endTime")}><Instant iso={item.endTime} /></Term>
      {item.withdrawalDeadline ? (
        <Term label={t("market:fields.withdrawalDeadline")}><Instant iso={item.withdrawalDeadline} /></Term>
      ) : null}
      {item.ruleVersion ? (
        <Term label={t("market:fields.ruleVersion")}><span className="ltr-isolate">{item.ruleVersion}</span></Term>
      ) : null}
    </dl>
  );
}
