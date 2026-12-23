import { useRef, type ReactNode } from "react";
import { useTranslation } from "next-i18next/pages";
import { useFocusTrap } from "./useFocusTrap";
import styles from "./shell.module.css";

type ResponsiveDrawerProps = {
  open: boolean;
  onClose: () => void;
  label: string;
  id?: string;
  children: ReactNode;
};

/**
 * Off-canvas modal navigation for tablet and mobile widths. The backdrop blocks the page,
 * focus stays inside until it closes (Escape, backdrop or close button) and then returns to
 * the button that opened it.
 */
export function ResponsiveDrawer({ open, onClose, label, id, children }: ResponsiveDrawerProps) {
  const { t } = useTranslation(["navigation"]);
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, open, onClose);
  if (!open) return null;
  return (
    <div className={styles.drawerLayer}>
      <button type="button" className={styles.drawerBackdrop} tabIndex={-1} aria-label={t("navigation:shell.closeNav")} onClick={onClose} />
      <div ref={panelRef} id={id} className={styles.drawerPanel} role="dialog" aria-modal="true" aria-label={label}>
        {children}
      </div>
    </div>
  );
}
