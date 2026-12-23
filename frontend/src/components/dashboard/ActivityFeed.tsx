import Link from "next/link";
import { useTranslation } from "next-i18next/pages";
import { useUiLocale } from "@/lib/i18n/useUiLocale";
import { DashboardSection, SectionContent } from "./DashboardSection";
import { formatShortDateTime, type ActivityItem, type SectionState } from "./dashboardModel";
import styles from "./dashboard.module.css";

/** Recent permitted notifications and activity. Unread state comes from the source, never the client. */
export function ActivityFeed({ state }: { state: SectionState<ActivityItem> }) {
  const { t } = useTranslation(["dashboard"]);
  const locale = useUiLocale();
  return (
    <DashboardSection id="activity" title={t("dashboard:activity.title")}>
      <SectionContent state={state} emptyTitle={t("dashboard:activity.emptyTitle")}>
        {(items) => (
          <ul className={styles.feed}>
            {items.map((item) => {
              const time = formatShortDateTime(locale, item.timeIso);
              const body = (
                <>
                  <span className={`${styles.feedDot} ${item.unread ? styles.feedDotUnread : ""}`} aria-hidden="true" />
                  <span className={styles.rowText}>
                    <span className={styles.feedText}>
                      {item.unread ? <span className="visually-hidden">{t("dashboard:activity.unread")} </span> : null}
                      {item.text}
                    </span>
                    {time ? <time className={styles.rowDetail} dateTime={item.timeIso}>{time}</time> : null}
                  </span>
                </>
              );
              return (
                <li key={item.id}>
                  {item.href ? <Link className={`${styles.feedItem} ${styles.rowLink}`} href={item.href}>{body}</Link> : <div className={styles.feedItem}>{body}</div>}
                </li>
              );
            })}
          </ul>
        )}
      </SectionContent>
    </DashboardSection>
  );
}
