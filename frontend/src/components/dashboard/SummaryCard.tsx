import Link from "next/link";
import { useUiLocale } from "@/lib/i18n/useUiLocale";
import { SECTION_ICONS } from "./dashboardIcons";
import { formatNumber, type SummaryItem } from "./dashboardModel";
import styles from "./dashboard.module.css";

/**
 * One confirmed aggregate with its scope written out. Renders only for a server-confirmed value;
 * a zero appears only when the source confirmed zero. No trend lines or invented history.
 */
export function SummaryCard({ item }: { item: SummaryItem }) {
  const locale = useUiLocale();
  const Icon = SECTION_ICONS[item.icon];
  const body = (
    <>
      <span className={styles.summaryIcon} aria-hidden="true"><Icon /></span>
      <span className={styles.summaryText}>
        <span className={styles.summaryLabel}>{item.label}</span>
        <span className={styles.summaryValue}>{formatNumber(locale, item.value)}</span>
        <span className={styles.summaryScope}>{item.scope}</span>
      </span>
    </>
  );
  return item.href ? (
    <Link className={`${styles.summaryCard} ${styles.summaryLink}`} href={item.href}>{body}</Link>
  ) : (
    <div className={styles.summaryCard}>{body}</div>
  );
}
