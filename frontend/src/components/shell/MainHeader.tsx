import Link from "next/link";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { useTranslation } from "next-i18next/pages";
import { IconChevronForward, IconExpandMore, IconLogout, IconMenu, IconPerson, IconSearch, IconVerified } from "@/components/icons/MaterialIcon";
import { useUiLocale } from "@/lib/i18n/useUiLocale";
import type { Crumb } from "@/lib/navigation/registry";
import { brandLogo } from "./MainSidebar";
import styles from "./shell.module.css";

export type HeaderAccount = {
  /** Sign-in email from the session. Shown as an identifier, never turned into a name. */
  email: string | null;
  /** Localized account-category label, when known. */
  contextLabel: string | null;
  /** The verification destination is in the filtered navigation. */
  showVerification: boolean;
};

type MainHeaderProps = {
  title: string;
  crumbs: Crumb[];
  account: HeaderAccount;
  navOpen: boolean;
  navToggleRef: RefObject<HTMLButtonElement | null>;
  onOpenNav: () => void;
  onOpenSearch: () => void;
  onSignOut: () => void;
  signOutPending?: boolean;
  navId: string;
};

/** Sticky light header: drawer toggle, breadcrumbs and title, destination search, account menu. */
export function MainHeader({ title, crumbs, account, navOpen, navToggleRef, onOpenNav, onOpenSearch, onSignOut, signOutPending = false, navId }: MainHeaderProps) {
  const { t } = useTranslation(["navigation", "common"]);
  const locale = useUiLocale();
  const [isMac, setIsMac] = useState(false);
  useEffect(() => {
    setIsMac(/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent));
  }, []);
  const shortcut = isMac ? "⌘ K" : "Ctrl K";
  return (
    <header className={styles.header}>
      <div className={styles.headerInner}>
        <button
          type="button"
          ref={navToggleRef}
          className={`${styles.iconButton} ${styles.menuButton}`}
          aria-expanded={navOpen}
          aria-controls={navId}
          onClick={onOpenNav}
        >
          <IconMenu title={t("navigation:shell.openNav")} decorative={false} />
        </button>
        <Link href="/dashboard" className={styles.headerBrand}>
          <img className={styles.headerLogo} src={brandLogo(locale)} alt={t("common:appName")} />
        </Link>
        <div className={styles.heading}>
          {crumbs.length > 1 ? (
            <nav aria-label={t("navigation:shell.breadcrumbs")} className={styles.crumbs}>
              <ol>
                {crumbs.slice(0, -1).map((crumb) => (
                  <li key={crumb.labelKey}>
                    {crumb.href ? <Link href={crumb.href}>{t(`navigation:${crumb.labelKey}`)}</Link> : <span>{t(`navigation:${crumb.labelKey}`)}</span>}
                    <IconChevronForward decorative className={styles.crumbSep} />
                  </li>
                ))}
              </ol>
            </nav>
          ) : null}
          <h1 className={styles.title}>{title}</h1>
        </div>
        <button type="button" className={styles.searchTrigger} onClick={onOpenSearch} aria-label={t("navigation:search.trigger")} aria-keyshortcuts="Control+K Meta+K">
          <IconSearch decorative />
          <span className={styles.searchTriggerLabel}>{t("navigation:search.trigger")}</span>
          <kbd className={styles.kbd} dir="ltr">{shortcut}</kbd>
        </button>
        <AccountMenu account={account} onSignOut={onSignOut} signOutPending={signOutPending} />
      </div>
    </header>
  );
}

/** Disclosure menu (button plus list of links and actions), closed by Escape or outside click. */
function AccountMenu({ account, onSignOut, signOutPending }: { account: HeaderAccount; onSignOut: () => void; signOutPending: boolean }) {
  const { t } = useTranslation(["navigation", "common"]);
  const id = useId();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    }
    function onPointer(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onPointer);
    };
  }, [open]);

  return (
    <div className={styles.account} ref={rootRef}>
      <button
        type="button"
        ref={buttonRef}
        className={styles.accountButton}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={styles.avatar} aria-hidden="true"><IconPerson /></span>
        <span className={styles.accountText}>
          <bdi className={`${styles.accountEmail} ltr-isolate`} dir="ltr">{account.email ?? t("common:loading")}</bdi>
          {account.contextLabel ? <span className={styles.accountHint}>{account.contextLabel}</span> : null}
        </span>
        <span className="visually-hidden">{t("navigation:shell.accountMenu")}</span>
        <IconExpandMore decorative className={styles.accountChevron} />
      </button>
      {open ? (
        <div className={styles.menu} id={id}>
          <p className={styles.menuEmail}><bdi dir="ltr">{account.email ?? ""}</bdi></p>
          <ul>
            {account.showVerification ? (
              <li>
                <Link href="/verification" className={styles.menuItem} onClick={() => setOpen(false)}>
                  <IconVerified decorative />
                  <span>{t("navigation:item.verification")}</span>
                </Link>
              </li>
            ) : null}
            <li>
              <button type="button" className={styles.menuItem} onClick={onSignOut} disabled={signOutPending} aria-busy={signOutPending || undefined}>
                <IconLogout decorative />
                <span>{t("navigation:shell.signOut")}</span>
              </button>
            </li>
          </ul>
        </div>
      ) : null}
    </div>
  );
}
