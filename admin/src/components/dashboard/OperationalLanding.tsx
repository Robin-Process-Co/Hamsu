import Link from "next/link";
import { ADMIN_COPY, accessContextFromSnapshot, buildNavTree } from "../../lib/admin-nav";
import { useAdminAccess } from "../../lib/use-admin-access";
import { AdminNavIcon, DirectionalChevron } from "../AdminNavIcon";
import { Button } from "../ui/Button";
import { StatusBanner } from "../ui/StatusBanner";
import styles from "./OperationalLanding.module.css";

/**
 * Operational landing content. Approved dashboard sections are composed here
 * as siblings. This is not a widget framework and does not reserve space for
 * unapproved metrics.
 */
export function OperationalLanding() {
  const access = useAdminAccess();
  const tree = buildNavTree(accessContextFromSnapshot(access));
  const hasWorkspaces = tree.groups.length > 0;

  return (
    <section className={styles.section} aria-labelledby="admin-my-access" aria-busy={access.phase === "loading"}>
      <h2 id="admin-my-access" className={styles.heading}>
        {ADMIN_COPY.accessHeading}
      </h2>
      {access.phase === "error" ? (
        <div className={styles.error}>
          <StatusBanner tone="error">{ADMIN_COPY.accessError}</StatusBanner>
          <Button
            type="button"
            variant="secondary"
            onClick={access.retry}
            disabled={access.retrying}
            aria-busy={access.retrying}
          >
            {access.retrying ? "در حال تلاش مجدد…" : ADMIN_COPY.retry}
          </Button>
        </div>
      ) : null}
      {access.phase === "ready" && hasWorkspaces ? (
        <p className={styles.hint}>{ADMIN_COPY.accessHint}</p>
      ) : null}
      {access.phase === "loading" ? (
        <div role="status">
          <span className="visually-hidden">{ADMIN_COPY.loadingStatus}</span>
          <div className={styles.panel} aria-hidden="true">
            <div className={styles.skeleton} />
            <div className={styles.skeleton} />
            <div className={styles.skeleton} />
          </div>
        </div>
      ) : null}
      {access.phase === "ready" && !hasWorkspaces ? (
        <p className={styles.empty}>{ADMIN_COPY.accessEmpty}</p>
      ) : null}
      {access.phase === "ready" && hasWorkspaces ? (
        <div className={styles.panel}>
          {tree.groups.map((group) => (
            <div key={group.id} className={styles.group}>
              <h3 className={styles.groupLabel}>{group.label}</h3>
              {group.items.map((item) => (
                <Link key={item.id} className={styles.row} href={item.href}>
                  <span className={styles.icon}>
                    <AdminNavIcon name={item.icon} />
                  </span>
                  <span className={styles.copy}>
                    <span className={styles.title}>{item.label}</span>
                    <span className={styles.description}>{item.description}</span>
                  </span>
                  <span className={styles.chevron}>
                    <DirectionalChevron />
                  </span>
                </Link>
              ))}
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
