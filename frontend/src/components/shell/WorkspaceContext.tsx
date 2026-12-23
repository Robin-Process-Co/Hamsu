import { useTranslation } from "next-i18next/pages";
import { IconBusiness, IconPerson } from "@/components/icons/MaterialIcon";
import type { WorkspaceInfo } from "@/lib/navigation/workspace";
import styles from "./shell.module.css";

/**
 * Current account context (personal or organization). Display only: Main has no
 * workspace-switching contract, so there is no switcher, and no Admin context ever appears.
 */
export function WorkspaceContext({ workspace, compact = false }: { workspace: WorkspaceInfo | null; compact?: boolean }) {
  const { t } = useTranslation(["navigation", "dashboard"]);
  if (!workspace) return <div className={`${styles.workspace} ${styles.workspacePending}`} aria-hidden="true" />;
  const Icon = workspace.kind === "organization" ? IconBusiness : IconPerson;
  const kindLabel = t(`navigation:workspace.${workspace.kind}`);
  const detail = workspace.organizationName
    ?? (workspace.category ? t(`dashboard:category.${workspace.category}`, { defaultValue: workspace.category }) : null);
  return (
    <section className={`${styles.workspace} ${compact ? styles.workspaceCompact : ""}`} aria-label={t("navigation:workspace.label")}>
      <span className={styles.workspaceIcon} aria-hidden="true"><Icon /></span>
      <span className={compact ? "visually-hidden" : styles.workspaceText}>
        <span className={styles.workspaceKind}>{kindLabel}</span>
        {detail ? <bdi className={styles.workspaceDetail}>{detail}</bdi> : null}
      </span>
    </section>
  );
}
