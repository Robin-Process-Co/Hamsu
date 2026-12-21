import Link from "next/link";
import { useTranslation } from "next-i18next/pages";
import { IconChevronForward } from "@/components/icons/MaterialIcon";
import { useUiLocale } from "@/lib/i18n/useUiLocale";
import { DashboardSection, SectionContent } from "./DashboardSection";
import { StatusBadge } from "./StatusBadge";
import { deadlinePresentation, formatNumber, type OpportunityRow, type SectionState } from "./dashboardModel";
import styles from "./dashboard.module.css";

/**
 * Recent permitted opportunities: disclosed fields only (title, side, product, quantity with
 * unit, deadline, status). No prices, scores or recommendations. A table on wide screens and
 * cards on narrow ones, so the page never scrolls sideways.
 */
export function OpportunityTable({ state, readOnly }: { state: SectionState<OpportunityRow>; readOnly: boolean }) {
  const { t } = useTranslation(["dashboard"]);
  const locale = useUiLocale();
  const deadline = (iso: string | null) => (iso ? deadlinePresentation(iso, new Date(), locale)?.absolute ?? null : null);
  return (
    <DashboardSection
      id="market"
      title={t("dashboard:market.title")}
      description={readOnly ? t("dashboard:market.readOnly") : t("dashboard:market.description")}
    >
      <SectionContent state={state} emptyTitle={t("dashboard:market.emptyTitle")} emptyBody={t("dashboard:market.emptyBody")}>
        {(rows) => (
          <>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">{t("dashboard:market.col.title")}</th>
                    <th scope="col">{t("dashboard:market.col.side")}</th>
                    <th scope="col" className={styles.numeric}>{t("dashboard:market.col.quantity")}</th>
                    <th scope="col">{t("dashboard:market.col.deadline")}</th>
                    <th scope="col">{t("dashboard:market.col.status")}</th>
                    <th scope="col"><span className="visually-hidden">{t("dashboard:market.col.open")}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <span className={styles.cellTitle}>{row.title}</span>
                        <span className={styles.cellSub}>{row.product}</span>
                      </td>
                      <td><span className={styles.sideTag}>{t(`dashboard:market.side.${row.side}`)}</span></td>
                      <td className={styles.numeric}>
                        {formatNumber(locale, row.quantity)} <span className={styles.unit}>{row.unit}</span>
                      </td>
                      <td>{deadline(row.deadlineIso) ? <time dateTime={row.deadlineIso ?? undefined}>{deadline(row.deadlineIso)}</time> : "—"}</td>
                      <td><StatusBadge tone={row.status.tone} label={row.status.label} /></td>
                      <td>
                        {row.href ? (
                          <Link className={styles.iconLink} href={row.href} aria-label={t("dashboard:market.openRow", { title: row.title })}>
                            <IconChevronForward decorative />
                          </Link>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className={styles.cardList}>
              {rows.map((row) => (
                <li key={row.id} className={styles.opCard}>
                  <div className={styles.opCardHead}>
                    <span className={styles.sideTag}>{t(`dashboard:market.side.${row.side}`)}</span>
                    <StatusBadge tone={row.status.tone} label={row.status.label} />
                  </div>
                  <p className={styles.cellTitle}>{row.title}</p>
                  <p className={styles.cellSub}>{row.product}</p>
                  <dl className={styles.opCardFacts}>
                    <div>
                      <dt>{t("dashboard:market.col.quantity")}</dt>
                      <dd>{formatNumber(locale, row.quantity)} {row.unit}</dd>
                    </div>
                    <div>
                      <dt>{t("dashboard:market.col.deadline")}</dt>
                      <dd>{deadline(row.deadlineIso) ?? "—"}</dd>
                    </div>
                  </dl>
                  {row.href ? (
                    <Link className={styles.textLink} href={row.href}>
                      <span>{t("dashboard:market.open")}</span>
                      <IconChevronForward decorative />
                    </Link>
                  ) : null}
                </li>
              ))}
            </ul>
          </>
        )}
      </SectionContent>
    </DashboardSection>
  );
}
