import Link from "next/link";
import { useTranslation } from "next-i18next/pages";
import { IconClose, IconSidebar } from "@/components/icons/MaterialIcon";
import { useUiLocale } from "@/lib/i18n/useUiLocale";
import type { NavGroupView } from "@/lib/navigation/registry";
import type { WorkspaceInfo } from "@/lib/navigation/workspace";
import { MainNavigation, type TooltipRequest } from "./MainNavigation";
import { WorkspaceContext } from "./WorkspaceContext";
import styles from "./shell.module.css";

export function brandLogo(locale: "fa" | "en"): string {
  return locale === "fa" ? "/brand/Hamsu-H-Logo-FA-480.png" : "/brand/Hamsu-H-Logo-EN-480.png";
}

type MainSidebarProps = {
  groups: NavGroupView[];
  pathname: string;
  workspace: WorkspaceInfo | null;
  variant: "rail" | "drawer";
  compact?: boolean;
  onToggleCompact?: () => void;
  onClose?: () => void;
  onTooltip?: (request: TooltipRequest) => void;
  navId?: string;
};

/**
 * Sidebar content shared by the desktop rail and the mobile drawer, so both always show the
 * same filtered destinations. The rail scrolls independently of the page.
 */
export function MainSidebar({ groups, pathname, workspace, variant, compact = false, onToggleCompact, onClose, onTooltip, navId }: MainSidebarProps) {
  const { t } = useTranslation(["navigation", "common"]);
  const locale = useUiLocale();
  const isRail = variant === "rail";
  const iconOnly = isRail && compact;
  return (
    <div className={`${styles.sidebar} ${iconOnly ? styles.sidebarCompact : ""}`}>
      <div className={styles.sidebarTop}>
        <Link href="/dashboard" className={styles.brand} onClick={onClose}>
          <img className={iconOnly ? styles.brandMark : styles.brandLogo} src={iconOnly ? "/favicon-48.png" : brandLogo(locale)} alt={t("common:appName")} />
        </Link>
        {variant === "drawer" ? (
          <button type="button" className={styles.iconButton} onClick={onClose}>
            <IconClose title={t("navigation:shell.closeNav")} decorative={false} />
          </button>
        ) : null}
      </div>
      <WorkspaceContext workspace={workspace} compact={iconOnly} />
      <nav id={navId} className={styles.sidebarNav} aria-label={t("navigation:shell.navLabel")}>
        <MainNavigation groups={groups} pathname={pathname} compact={iconOnly} onTooltip={onTooltip} onNavigate={onClose} />
      </nav>
      {isRail && onToggleCompact ? (
        <div className={styles.sidebarFoot}>
          <button
            type="button"
            className={styles.collapseButton}
            aria-pressed={compact}
            onClick={onToggleCompact}
            onMouseEnter={(e) => iconOnly && onTooltip?.({ label: t("navigation:shell.expandNav"), anchor: e.currentTarget.getBoundingClientRect() })}
            onMouseLeave={() => onTooltip?.(null)}
          >
            <IconSidebar decorative />
            <span className={iconOnly ? "visually-hidden" : undefined}>
              {compact ? t("navigation:shell.expandNav") : t("navigation:shell.collapseNav")}
            </span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
