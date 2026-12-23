import type { ReactNode } from "react";
import { useTranslation } from "next-i18next/pages";
import { IconWarning } from "@/components/icons/MaterialIcon";
import { EmptyState } from "./EmptyState";
import { LoadingState } from "./LoadingState";
import type { SectionState } from "./dashboardModel";
import styles from "./dashboard.module.css";

type DashboardSectionProps = {
  id: string;
  title: string;
  /** Short line under the title, for example what the section counts. */
  description?: ReactNode;
  /** Optional header control, such as a link to the section's own destination. */
  action?: ReactNode;
  className?: string;
  children: ReactNode;
};

/**
 * Presentation boundary for one dashboard section (D-137 §5).
 *
 * A section is rendered only when it has an approved data source and the capability is
 * visible; callers omit it entirely otherwise (main-menu.md §5.3).
 */
export function DashboardSection({ id, title, description, action, className, children }: DashboardSectionProps) {
  const titleId = `${id}-title`;
  return (
    <section className={`${styles.section} ${className ?? ""}`} aria-labelledby={titleId}>
      <header className={styles.sectionHeader}>
        <div className={styles.sectionHeading}>
          <h2 id={titleId} className={styles.sectionTitle}>{title}</h2>
          {description ? <p className={styles.sectionDescription}>{description}</p> : null}
        </div>
        {action ? <div className={styles.sectionAction}>{action}</div> : null}
      </header>
      {children}
    </section>
  );
}

type SectionContentProps<T> = {
  state: SectionState<T>;
  emptyTitle: string;
  emptyBody?: string;
  children: (items: T[]) => ReactNode;
};

/**
 * Loading, failure, confirmed-empty and ready states for one section. A failure is described
 * as a temporary service problem, never as a restriction, and does not hide other sections.
 */
export function SectionContent<T>({ state, emptyTitle, emptyBody, children }: SectionContentProps<T>) {
  const { t } = useTranslation(["dashboard", "common"]);
  if (state.status === "loading") return <LoadingState label={t("common:loading")} />;
  if (state.status === "error") {
    return (
      <div className={styles.sectionError} role="status">
        <IconWarning decorative />
        <span>{t("dashboard:sectionError")}</span>
      </div>
    );
  }
  if (state.items.length === 0) return <EmptyState title={emptyTitle} body={emptyBody} />;
  return <>{children(state.items)}</>;
}
