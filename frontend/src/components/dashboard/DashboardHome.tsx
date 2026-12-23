import { useEffect, useState } from "react";
import { useTranslation } from "next-i18next/pages";
import { existingPolicySnapshot } from "@/lib/access/capabilities";
import { useSessionMe } from "@/lib/auth/useSessionMe";
import { useUiLocale } from "@/lib/i18n/useUiLocale";
import { workspaceFromCategory } from "@/lib/navigation/workspace";
import { Button } from "@/components/ui/Button";
import { IconWarning } from "@/components/icons/MaterialIcon";
import { DashboardView, liveDashboardContent } from "./DashboardView";
import { formatWorkspaceDate } from "./dashboardModel";
import styles from "./dashboard.module.css";

/**
 * Signed-in Main PWA dashboard (D-137, main-menu.md §§4–5), live container.
 *
 * Data: `GET /session/me` through the shell's shared reader. Only sections with an approved
 * source render; commercial sections stay omitted until their contracts exist.
 */
export function DashboardHome() {
  const { t } = useTranslation(["dashboard", "common"]);
  const locale = useUiLocale();
  const session = useSessionMe();
  const [dateLabel, setDateLabel] = useState<string | null>(null);

  useEffect(() => {
    setDateLabel(formatWorkspaceDate(locale, new Date()));
  }, [locale]);

  if (session.loading) {
    return (
      <div className={styles.page} aria-busy="true">
        <p className="visually-hidden" role="status">{t("common:loading")}</p>
        <div className={`${styles.skeleton} ${styles.skeletonHero}`} />
        <div className={styles.columns}>
          <div className={`${styles.skeleton} ${styles.skeletonCard}`} />
          <div className={`${styles.skeleton} ${styles.skeletonCard}`} />
        </div>
      </div>
    );
  }

  if (!session.me) {
    return (
      <div className={styles.page}>
        <section className={styles.stateCard} role="alert" aria-labelledby="dashboard-unavailable">
          <span className={styles.stateIcon} aria-hidden="true"><IconWarning /></span>
          <h2 id="dashboard-unavailable" className={styles.sectionTitle}>
            {session.offline ? t("dashboard:offlineTitle") : t("dashboard:errorTitle")}
          </h2>
          <p className={styles.muted}>{session.offline ? t("dashboard:offlineBody") : t("dashboard:errorBody")}</p>
          <Button type="button" variant="secondary" loading={session.refreshing} onClick={() => void session.reload()}>
            {t("common:tryAgain")}
          </Button>
        </section>
      </div>
    );
  }

  const me = session.me;
  return (
    <DashboardView
      content={liveDashboardContent(me, existingPolicySnapshot(), workspaceFromCategory(me.accountCategory))}
      dateLabel={dateLabel}
      stale={session.stale}
      refreshing={session.refreshing}
      onRetry={() => void session.reload()}
    />
  );
}
