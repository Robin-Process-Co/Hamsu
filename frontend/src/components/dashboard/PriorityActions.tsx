import Link from "next/link";
import { useTranslation } from "next-i18next/pages";
import { IconChevronForward, IconSchedule } from "@/components/icons/MaterialIcon";
import { useUiLocale } from "@/lib/i18n/useUiLocale";
import { DashboardSection, SectionContent } from "./DashboardSection";
import { SECTION_ICONS } from "./dashboardIcons";
import { PRIORITY_LIMIT, deadlinePresentation, formatNumber, type PriorityItem, type SectionState } from "./dashboardModel";
import styles from "./dashboard.module.css";

/**
 * «اقدامات من»: tasks the user can do now and official deadlines, within the compact limit.
 * A deadline shows the server instant; a local countdown never closes or changes anything.
 */
export function PriorityActions({ state }: { state: SectionState<PriorityItem> }) {
  const { t } = useTranslation(["dashboard"]);
  const locale = useUiLocale();
  const count = state.status === "ready" ? state.items.length : null;
  return (
    <DashboardSection
      id="priorities"
      title={t("dashboard:priorities.title")}
      description={count !== null && count > 0 ? t("dashboard:priorities.count", { count, value: formatNumber(locale, count) }) : undefined}
    >
      <SectionContent state={state} emptyTitle={t("dashboard:priorities.emptyTitle")} emptyBody={t("dashboard:priorities.emptyBody")}>
        {(items) => (
          <ul className={styles.rows}>
            {items.slice(0, PRIORITY_LIMIT).map((item) => (
              <li key={item.id}>
                <PriorityRow item={item} locale={locale} />
              </li>
            ))}
          </ul>
        )}
      </SectionContent>
    </DashboardSection>
  );
}

function PriorityRow({ item, locale }: { item: PriorityItem; locale: string }) {
  const { t } = useTranslation(["dashboard"]);
  const Icon = SECTION_ICONS[item.icon];
  const deadline = item.deadlineIso ? deadlinePresentation(item.deadlineIso, new Date(), locale) : null;
  const content = (
    <>
      <span className={`${styles.rowIcon} ${styles[`tone_${item.tone}`]}`} aria-hidden="true"><Icon /></span>
      <span className={styles.rowText}>
        <span className={styles.rowTitle}>{item.title}</span>
        {item.detail ? <span className={styles.rowDetail}>{item.detail}</span> : null}
        {deadline ? (
          <span className={styles.rowDeadline}>
            <IconSchedule decorative />
            <span>{t("dashboard:priorities.deadline")}</span>{" "}
            <time dateTime={item.deadlineIso ?? undefined}>{deadline.absolute}</time>
          </span>
        ) : null}
      </span>
      {item.href ? <IconChevronForward decorative className={styles.rowChevron} /> : null}
    </>
  );
  return item.href ? <Link className={`${styles.row} ${styles.rowLink}`} href={item.href}>{content}</Link> : <div className={styles.row}>{content}</div>;
}
