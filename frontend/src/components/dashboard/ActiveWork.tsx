import Link from "next/link";
import { useTranslation } from "next-i18next/pages";
import { IconChevronForward } from "@/components/icons/MaterialIcon";
import { DashboardSection, SectionContent } from "./DashboardSection";
import { SECTION_ICONS } from "./dashboardIcons";
import { StatusBadge } from "./StatusBadge";
import type { ActiveWorkPanel, SectionState } from "./dashboardModel";
import styles from "./dashboard.module.css";

/** Ongoing work grouped by authoritative record type (offers, transactions, commitments). */
export function ActiveWork({ state }: { state: SectionState<ActiveWorkPanel> }) {
  const { t } = useTranslation(["dashboard"]);
  return (
    <DashboardSection id="active-work" title={t("dashboard:activeWork.title")}>
      <SectionContent state={state} emptyTitle={t("dashboard:activeWork.emptyTitle")}>
        {(panels) => (
          <div className={styles.workGrid}>
            {panels.map((panel) => {
              const Icon = SECTION_ICONS[panel.icon];
              return (
                <article key={panel.id} className={styles.workPanel} aria-labelledby={`work-${panel.id}`}>
                  <header className={styles.workHead}>
                    <span className={styles.rowIcon} aria-hidden="true"><Icon /></span>
                    <h3 id={`work-${panel.id}`} className={styles.workTitle}>{panel.title}</h3>
                    {panel.href ? (
                      <Link className={styles.iconLink} href={panel.href} aria-label={t("dashboard:activeWork.open", { title: panel.title })}>
                        <IconChevronForward decorative />
                      </Link>
                    ) : null}
                  </header>
                  <ul className={styles.workRows}>
                    {panel.rows.map((row) => (
                      <li key={row.id}>
                        <span className={styles.rowText}>
                          <span className={styles.rowTitle}>{row.label}</span>
                          <span className={styles.rowDetail}>{row.meta}</span>
                        </span>
                        <StatusBadge tone={row.status.tone} label={row.status.label} />
                      </li>
                    ))}
                  </ul>
                </article>
              );
            })}
          </div>
        )}
      </SectionContent>
    </DashboardSection>
  );
}
