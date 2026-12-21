import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "next-i18next/pages";
import { breadcrumbsFor, type NavGroupView } from "@/lib/navigation/registry";
import type { WorkspaceInfo } from "@/lib/navigation/workspace";
import { CommandSearch } from "./CommandSearch";
import { MainHeader, type HeaderAccount } from "./MainHeader";
import { MainSidebar } from "./MainSidebar";
import type { TooltipRequest } from "./MainNavigation";
import { ResponsiveDrawer } from "./ResponsiveDrawer";
import { useLayoutPreference } from "./useLayoutPreference";
import styles from "./shell.module.css";

export type MainShellViewProps = {
  title: string;
  pathname: string;
  groups: NavGroupView[];
  workspace: WorkspaceInfo | null;
  account: HeaderAccount;
  onSignOut: () => void;
  /** True while a sign-out request is in flight; the action is disabled to prevent duplicates. */
  signOutPending?: boolean;
  /** Shown when sign-out could not be confirmed; the session is still open. */
  signOutError?: string | null;
  /** Opens a destination chosen in command search. */
  onNavigate: (href: string) => void;
  /** Persist the compact-sidebar preference. The design review keeps it in memory. */
  persistLayout?: boolean;
  /** Apply the narrow layout regardless of viewport (design review device frame only). */
  forceNarrow?: boolean;
  children: ReactNode;
};

const NAV_ID = "main-primary-nav";

/**
 * The one authenticated Main shell, as pure presentation: sidebar (expanded or compact) on
 * desktop, a modal drawer below 1024px, a sticky header and one content column. The live
 * container and the isolated design review both render this component.
 */
export function MainShellView({ title, pathname, groups, workspace, account, onSignOut, signOutPending = false, signOutError = null, onNavigate, persistLayout = true, forceNarrow = false, children }: MainShellViewProps) {
  const { t } = useTranslation(["navigation"]);
  const [pref, setPref] = useLayoutPreference(persistLayout);
  const [navOpen, setNavOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [tooltip, setTooltip] = useState<TooltipRequest>(null);
  const navToggleRef = useRef<HTMLButtonElement>(null);
  const crumbs = breadcrumbsFor(groups, pathname);

  const closeNav = useCallback(() => setNavOpen(false), []);
  const closeSearch = useCallback(() => setSearchOpen(false), []);

  useEffect(() => {
    setNavOpen(false);
    setSearchOpen(false);
  }, [pathname]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setNavOpen(false);
        setSearchOpen(true);
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className={`${styles.shell} ${pref.compactNav ? styles.shellCompact : ""} ${forceNarrow ? styles.forceNarrow : ""}`}>
      <a className={styles.skipLink} href="#main-content">{t("navigation:shell.skipToContent")}</a>
      <aside className={styles.rail}>
        <MainSidebar
          groups={groups}
          pathname={pathname}
          workspace={workspace}
          variant="rail"
          compact={pref.compactNav}
          onToggleCompact={() => {
            setTooltip(null);
            setPref({ compactNav: !pref.compactNav });
          }}
          onTooltip={setTooltip}
        />
      </aside>
      {tooltip ? (
        <span
          className={styles.tooltip}
          aria-hidden="true"
          style={{ top: tooltip.anchor.top + tooltip.anchor.height / 2 }}
        >
          {tooltip.label}
        </span>
      ) : null}
      <ResponsiveDrawer open={navOpen} onClose={closeNav} label={t("navigation:shell.navLabel")} id={NAV_ID}>
        <MainSidebar groups={groups} pathname={pathname} workspace={workspace} variant="drawer" onClose={closeNav} />
      </ResponsiveDrawer>
      <div className={styles.main}>
        <MainHeader
          title={title}
          crumbs={crumbs}
          account={account}
          navOpen={navOpen}
          navToggleRef={navToggleRef}
          onOpenNav={() => setNavOpen(true)}
          onOpenSearch={() => setSearchOpen(true)}
          onSignOut={onSignOut}
          signOutPending={signOutPending}
          navId={NAV_ID}
        />
        <div id="main-content" className={styles.content} tabIndex={-1}>
          {signOutError ? (
            <p className={styles.signOutError} role="alert">
              {signOutError}
            </p>
          ) : null}
          {children}
        </div>
      </div>
      <CommandSearch open={searchOpen} groups={groups} onClose={closeSearch} onSelect={onNavigate} />
    </div>
  );
}
