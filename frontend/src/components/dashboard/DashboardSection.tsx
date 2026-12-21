import type { ReactNode } from "react";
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
 * Future sections such as Marketplace, My offers or Notifications compose through this
 * component once their route, data contract and access are approved. A section is rendered
 * only when it has real content; callers omit it entirely otherwise (main-menu.md §5.3).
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
