import type { ReactNode } from "react";
import { IconInfo } from "@/components/icons/MaterialIcon";
import styles from "./dashboard.module.css";

/** Confirmed empty result with an optional permitted next action. Not used for missing contracts. */
export function EmptyState({ title, body, action, icon }: { title: string; body?: string; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className={styles.empty}>
      <span className={styles.emptyIcon} aria-hidden="true">{icon ?? <IconInfo />}</span>
      <p className={styles.emptyTitle}>{title}</p>
      {body ? <p className={styles.emptyBody}>{body}</p> : null}
      {action ? <div>{action}</div> : null}
    </div>
  );
}
