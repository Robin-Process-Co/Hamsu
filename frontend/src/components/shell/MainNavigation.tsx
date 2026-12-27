import Link from "next/link";
import { useEffect, useId, useState, type FocusEvent, type MouseEvent } from "react";
import { useTranslation } from "next-i18next/pages";
import { IconExpandMore } from "@/components/icons/MaterialIcon";
import { isActive, type NavGroupView, type NavItemView } from "@/lib/navigation/registry";
import { NAV_ICONS } from "./navIcons";
import styles from "./shell.module.css";

export type TooltipRequest = { label: string; anchor: DOMRect } | null;

type MainNavigationProps = {
  groups: NavGroupView[];
  pathname: string;
  /** Icon-only presentation; labels stay as accessible names and show as tooltips. */
  compact?: boolean;
  onTooltip?: (request: TooltipRequest) => void;
  /** Called after a destination is chosen, e.g. to close the drawer. */
  onNavigate?: () => void;
};

/**
 * Renders the filtered registry for the sidebar and the drawer. Only items the registry
 * returned appear: no disabled placeholders and no links to pages that do not exist.
 */
export function MainNavigation({ groups, pathname, compact = false, onTooltip, onNavigate }: MainNavigationProps) {
  const { t } = useTranslation(["navigation"]);
  return (
    <div className={styles.navGroups}>
      {groups.map((group) => (
        <div key={group.id} className={styles.navGroup} role="group" aria-labelledby={group.labelKey ? `nav-group-${group.id}` : undefined}>
          {group.labelKey ? (
            <p id={`nav-group-${group.id}`} className={compact ? "visually-hidden" : styles.navGroupTitle}>
              {t(`navigation:${group.labelKey}`)}
            </p>
          ) : null}
          <ul className={styles.navList}>
            {group.items.map((item) => (
              <li key={item.id}>
                {item.children.length > 0 ? (
                  <NavDisclosure item={item} pathname={pathname} compact={compact} onTooltip={onTooltip} onNavigate={onNavigate} />
                ) : (
                  <NavLink item={item} pathname={pathname} compact={compact} onTooltip={onTooltip} onNavigate={onNavigate} />
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

type ItemProps = {
  item: NavItemView;
  pathname: string;
  compact: boolean;
  onTooltip?: (request: TooltipRequest) => void;
  onNavigate?: () => void;
};

function tooltipHandlers(compact: boolean, label: string, onTooltip?: (request: TooltipRequest) => void) {
  if (!compact || !onTooltip) return {};
  const show = (event: MouseEvent<HTMLElement> | FocusEvent<HTMLElement>) => onTooltip({ label, anchor: event.currentTarget.getBoundingClientRect() });
  const hide = () => onTooltip(null);
  return { onMouseEnter: show, onMouseLeave: hide, onFocus: show, onBlur: hide };
}

function NavLink({ item, pathname, compact, onTooltip, onNavigate }: ItemProps) {
  const { t, i18n } = useTranslation(["navigation"]);
  const active = isActive(item, pathname);
  const Icon = NAV_ICONS[item.icon];
  const label = t(`navigation:${item.labelKey}`);
  if (!item.href) return null;
  return (
    <Link
      href={item.href}
      className={`${styles.navItem} ${active ? styles.navItemActive : ""}`}
      aria-current={active ? "page" : undefined}
      onClick={() => {
        onTooltip?.(null);
        onNavigate?.();
      }}
      {...tooltipHandlers(compact, label, onTooltip)}
    >
      <Icon decorative className={styles.navIcon} />
      <span className={compact ? "visually-hidden" : styles.navLabel}>{label}</span>
      {item.readOnly && !compact ? <span className={styles.navMeta}>{t("navigation:readOnly")}</span> : null}
      {item.readOnly && compact ? <span className="visually-hidden">{t("navigation:readOnly")}</span> : null}
      {item.badge !== null ? (
        <span className={styles.navBadge}>
          {item.badge.toLocaleString(i18n.language === "en" ? "en-US" : "fa-IR")}
          <span className="visually-hidden"> {t("navigation:unread")}</span>
        </span>
      ) : null}
    </Link>
  );
}

function NavDisclosure({ item, pathname, compact, onTooltip, onNavigate }: ItemProps) {
  const { t } = useTranslation(["navigation"]);
  const listId = useId();
  const containsActive = item.children.some((c) => isActive(c, pathname));
  const [open, setOpen] = useState(containsActive);
  const Icon = NAV_ICONS[item.icon];
  const label = t(`navigation:${item.labelKey}`);

  useEffect(() => {
    if (containsActive) setOpen(true);
  }, [containsActive]);

  if (compact) {
    // Icon-only rail: children appear directly so every destination stays one click away.
    return (
      <ul className={styles.navList} aria-label={label}>
        {item.children.map((child) => (
          <li key={child.id}>
            <NavLink item={child} pathname={pathname} compact onTooltip={onTooltip} onNavigate={onNavigate} />
          </li>
        ))}
      </ul>
    );
  }

  return (
    <>
      <button
        type="button"
        className={`${styles.navItem} ${containsActive ? styles.navItemWithin : ""}`}
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon decorative className={styles.navIcon} />
        <span className={styles.navLabel}>{label}</span>
        <IconExpandMore decorative className={`${styles.navChevron} ${open ? styles.navChevronOpen : ""}`} />
      </button>
      <ul id={listId} className={styles.navChildren} hidden={!open}>
        {item.children.map((child) => (
          <li key={child.id}>
            <NavLink item={child} pathname={pathname} compact={false} onNavigate={onNavigate} />
          </li>
        ))}
      </ul>
    </>
  );
}
