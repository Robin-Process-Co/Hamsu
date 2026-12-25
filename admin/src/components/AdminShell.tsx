import Link from "next/link";
import { useRouter } from "next/router";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { isElementDrawerFocusable, onDrawerKeydown } from "../lib/admin-a11y";
import {
  activeGroupId,
  ADMIN_COPY,
  accessContextFromSnapshot,
  buildBreadcrumbs,
  buildNavTree,
  headerContextLabel,
  destinationMatches,
  isDestinationActive,
  normalizePath,
  type AdminGroupId,
  type AdminIconId,
} from "../lib/admin-nav";
import {
  readCollapsedPreference,
  readOpenGroups,
  readSidebarScroll,
  writeCollapsedPreference,
  writeOpenGroups,
  writeSidebarScroll,
} from "../lib/admin-nav-prefs";
import { hasTypedText, leaveHeldPage, useCommandHold } from "../lib/admin-command";
import { announceSignOut, clearAdminAccess, useAdminAccess, type AdminAccessPhase } from "../lib/use-admin-access";
import { AdminNavIcon, DisclosureChevron } from "./AdminNavIcon";
import { CommandNotice } from "./CommandNotice";
import { Button } from "./ui/Button";
import { StatusBanner } from "./ui/StatusBanner";
import styles from "./AdminShell.module.css";

/** Keyboard-open drawers must show the ring. This DOM lib omits FocusOptions.focusVisible. */
function moveFocus(element: HTMLElement | null): void {
  if (!element) return;
  const focus = element.focus.bind(element) as (options?: { focusVisible?: boolean }) => void;
  focus({ focusVisible: true });
}

function MenuIcon() {
  return (
    <svg viewBox="0 0 20 20" width={20} height={20} aria-hidden="true" focusable="false">
      <path
        d="M3 5h14M3 10h14M3 15h14"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function AccountIcon() {
  return (
    <svg viewBox="0 0 20 20" width={20} height={20} aria-hidden="true" focusable="false">
      <circle cx="10" cy="7" r="3" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M4.5 16c.8-2.4 2.8-3.6 5.5-3.6s4.7 1.2 5.5 3.6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 20 20" width={20} height={20} aria-hidden="true" focusable="false">
      <path
        d="M5 5l10 10M15 5 5 15"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

type ShellAccess = {
  phase: AdminAccessPhase;
  username: string | null;
  permissions: readonly string[];
  isSingletonSuperAdmin: boolean;
  retrying: boolean;
  retry: () => void;
  recheck: () => void;
};

/**
 * Presentational shell. Production pages must use AdminShell, which loads
 * access from the server session. This view does not grant access.
 */
export function AdminShellView(props: {
  title: string;
  support?: string;
  pageAction?: ReactNode;
  landing?: boolean;
  children: ReactNode;
  access: ShellAccess;
  pathname: string;
}) {
  const hold = useCommandHold();
  const signedOut = hold.phase === "signed_out";
  // A held page stays open without a session, so nothing here may still look signed in.
  const access: ShellAccess = signedOut
    ? { ...props.access, username: null, permissions: [], isSingletonSuperAdmin: false }
    : props.access;
  const wasReady = useRef(false);
  if (props.access.phase === "ready") wasReady.current = true;
  const router = useRouter();
  const path = normalizePath(props.pathname);
  const tree = buildNavTree(accessContextFromSnapshot(access));
  const crumbs = buildBreadcrumbs(path, tree, props.title);
  useEffect(() => leaveHeldPage, []);
  const headerLabel = headerContextLabel(path, tree);
  const currentGroup = activeGroupId(path, tree);
  const groupKey = tree.groups.map((group) => group.id).join("|");
  const [navOpen, setNavOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [openGroups, setOpenGroups] = useState<string[]>([]);
  const [prefsReady, setPrefsReady] = useState(false);
  const [drawerLayout, setDrawerLayout] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [logoutState, setLogoutState] = useState<"idle" | "pending" | "failed">("idle");
  const iconRail = collapsed && !drawerLayout;
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef(false);
  const keyboardOpenRef = useRef(false);
  const keyboardReturnRef = useRef(false);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const pageTitleId = useId();
  const baseId = useId();

  useEffect(() => {
    const allowed = groupKey ? groupKey.split("|") : [];
    let stored: string[] = [];
    let collapsedPref = false;
    let scroll: number | null = null;
    try {
      stored = readOpenGroups(window.localStorage, allowed);
      collapsedPref = readCollapsedPreference(window.localStorage);
      scroll = readSidebarScroll(window.sessionStorage);
    } catch {
      stored = [];
      collapsedPref = false;
      scroll = null;
    }
    const next = currentGroup && !stored.includes(currentGroup) ? [...stored, currentGroup] : stored;
    setOpenGroups(next);
    setCollapsed(collapsedPref);
    const nav = navRef.current;
    if (nav && scroll != null) nav.scrollTop = scroll;
    setPrefsReady(true);
  }, [path, groupKey, currentGroup]);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 1023px)");
    const apply = () => setDrawerLayout(media.matches);
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, []);

  useEffect(() => {
    if (!drawerLayout) {
      setNavOpen(false);
      setAccountOpen(false);
    }
  }, [drawerLayout]);

  useEffect(() => {
    if (navOpen) setAccountOpen(false);
  }, [navOpen]);

  useEffect(() => {
    if (!accountOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setAccountOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [accountOpen]);

  useEffect(() => {
    const sidebar = sidebarRef.current;
    if (!sidebar) return;
    const hide = drawerLayout && !navOpen;
    if (hide) {
      sidebar.setAttribute("inert", "");
      sidebar.setAttribute("aria-hidden", "true");
    } else {
      sidebar.removeAttribute("inert");
      sidebar.removeAttribute("aria-hidden");
    }
    const workspace = workspaceRef.current;
    if (workspace) {
      if (drawerLayout && navOpen) workspace.setAttribute("inert", "");
      else workspace.removeAttribute("inert");
    }
    if (returnFocusRef.current && !navOpen) {
      returnFocusRef.current = false;
      const fromKeyboard = keyboardReturnRef.current;
      keyboardReturnRef.current = false;
      if (fromKeyboard) moveFocus(menuButtonRef.current);
      else menuButtonRef.current?.focus();
    }
  }, [drawerLayout, navOpen]);

  useEffect(() => {
    if (!navOpen) return;
    const root = document.documentElement;
    root.dataset.adminDrawer = "open";
    if (keyboardOpenRef.current) {
      keyboardOpenRef.current = false;
      moveFocus(closeButtonRef.current);
    } else {
      closeButtonRef.current?.focus();
    }
    const onKey = (event: KeyboardEvent) => {
      const drawer = sidebarRef.current;
      if (!drawer) return;
      const focusable = [...drawer.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )].filter(isElementDrawerFocusable);
      const action = onDrawerKeydown(event, document.activeElement as HTMLElement | null, focusable);
      if (action === "close") {
        returnFocusRef.current = true;
        keyboardReturnRef.current = true;
        setNavOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      delete root.dataset.adminDrawer;
    };
  }, [navOpen]);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const onScroll = () => {
      try {
        writeSidebarScroll(window.sessionStorage, nav.scrollTop);
      } catch {
        // Preference write is optional.
      }
    };
    nav.addEventListener("scroll", onScroll, { passive: true });
    return () => nav.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const current = navRef.current?.querySelector<HTMLElement>("[aria-current='page']");
    current?.scrollIntoView({ block: "nearest" });
  }, [path, collapsed]);

  useEffect(() => {
    const close = () => setNavOpen(false);
    router.events.on("routeChangeComplete", close);
    return () => router.events.off("routeChangeComplete", close);
  }, [router.events]);

  function toggleGroup(id: AdminGroupId) {
    setOpenGroups((current) => {
      const next = current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id];
      try {
        writeOpenGroups(window.localStorage, next);
      } catch {
        // Preference write is optional.
      }
      return next;
    });
  }

  function toggleCollapsed() {
    setCollapsed((current) => {
      const next = !current;
      try {
        writeCollapsedPreference(window.localStorage, next);
      } catch {
        // Preference write is optional.
      }
      return next;
    });
  }

  /** Leaves the panel only after the server confirms the session no longer works. */
  async function onLogout() {
    if (logoutState === "pending") return;
    setLogoutState("pending");
    let unconfirmed = false;
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok) throw new Error("logout_rejected");
      // The panel session is over either way; false means the identity provider did not confirm its own.
      unconfirmed = (await response.json().catch(() => null))?.identityProviderSignedOut === false;
      const check = await fetch("/api/auth/me", { cache: "no-store" });
      if (check.status !== 401) throw new Error("session_still_active");
    } catch {
      setLogoutState("failed");
      return;
    }
    announceSignOut();
    clearAdminAccess();
    void router.replace(unconfirmed ? "/login?identity_session=unconfirmed" : "/login");
  }

  function closeNav() {
    returnFocusRef.current = true;
    setNavOpen(false);
  }

  function openFromKeyboard(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "Enter" || event.key === " ") keyboardOpenRef.current = true;
  }

  return (
    <div
      className={styles.shell}
      data-sidebar={collapsed ? "collapsed" : "expanded"}
      data-permission-state={access.phase}
      data-nav-open={navOpen ? "true" : "false"}
    >
      {navOpen ? (
        <button
          type="button"
          className={styles.backdrop}
          aria-label="بستن منوی ناوبری"
          tabIndex={-1}
          onClick={closeNav}
        />
      ) : null}

      <aside
        ref={sidebarRef}
        className={styles.sidebar}
        id="admin-navigation"
        aria-label="ناوبری پنل ادمین"
      >
        <button
          type="button"
          ref={closeButtonRef}
          className={styles.drawerClose}
          aria-label="بستن منوی ناوبری"
          onClick={closeNav}
        >
          <CloseIcon />
        </button>
        <Link href="/" className={styles.brandLink} aria-label="داشبورد پنل مدیریت همسو">
          <span className={styles.brandArea}>
            <img
              className={styles.brandLogo}
              src="/brand/Hamsu-H-Logo-FA-480.png"
              alt=""
              width={168}
              height={58}
            />
            {/* The compact rail shows the supplied H mark; the wordmark is unreadable at rail width. */}
            <img className={styles.brandMark} src="/brand/Hamsu-H-Mark-48.png" alt="" width={32} height={32} />
          </span>
        </Link>
        <nav ref={navRef} className={styles.nav} aria-label="بخش‌های پنل">
          <NavAnchor
            href={tree.home.href}
            label={tree.home.label}
            icon={tree.home.icon}
            active={isDestinationActive(path, tree.home.href)}
            itemId={`${baseId}-home`}
          />
          {tree.groups.map((group) => {
            const open = prefsReady
              ? openGroups.includes(group.id)
              : group.id === currentGroup;
            const panelId = `${baseId}-${group.id}`;
            if (iconRail) {
              return (
                <div key={group.id} className={styles.navGroup}>
                  {group.items.map((item) => (
                    <NavAnchor
                      key={item.id}
                      href={item.href}
                      label={item.label}
                      icon={item.icon}
                      active={destinationMatches(path, item)}
                      itemId={`${baseId}-${item.id}`}
                    />
                  ))}
                </div>
              );
            }
            // A one-destination group is a labelled section, not an accordion: a toggle that
            // only hides a single link adds a click without adding structure.
            if (group.items.length === 1) {
              const [item] = group.items;
              return (
                <div key={group.id} className={styles.navGroup} role="group" aria-labelledby={`${panelId}-label`}>
                  <p id={`${panelId}-label`} className={styles.groupHeading}>
                    {group.label}
                  </p>
                  <NavAnchor
                    href={item.href}
                    label={item.label}
                    icon={item.icon}
                    active={destinationMatches(path, item)}
                    itemId={`${baseId}-${item.id}`}
                  />
                </div>
              );
            }
            return (
              <div key={group.id} className={styles.navGroup}>
                <button
                  type="button"
                  className={styles.groupToggle}
                  aria-expanded={open}
                  aria-controls={panelId}
                  onClick={() => toggleGroup(group.id)}
                >
                  <span className={styles.groupLabel}>{group.label}</span>
                  <span className={styles.tooltip} role="tooltip">
                    {group.label}
                  </span>
                  <DisclosureChevron open={open} />
                </button>
                <div id={panelId} className={styles.groupPanel} hidden={!open}>
                  {group.items.map((item) => (
                    <NavAnchor
                      key={item.id}
                      href={item.href}
                      label={item.label}
                      icon={item.icon}
                      active={destinationMatches(path, item)}
                      itemId={`${baseId}-${item.id}`}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </nav>
        <button
          type="button"
          className={styles.collapseButton}
          aria-pressed={collapsed}
          onClick={toggleCollapsed}
        >
          <DisclosureChevron open={!collapsed} />
          <span className={styles.collapseLabel}>
            {collapsed ? "باز کردن ناوبری" : "جمع کردن ناوبری"}
          </span>
        </button>
      </aside>

      <div className={styles.workspace} ref={workspaceRef}>
        <header className={styles.header}>
          <div className={styles.headerStart}>
            <button
              type="button"
              ref={menuButtonRef}
              className={styles.menuButton}
              aria-expanded={navOpen}
              aria-controls="admin-navigation"
              onKeyDown={openFromKeyboard}
              onClick={() => setNavOpen((open) => !open)}
            >
              <span className="visually-hidden">{navOpen ? "بستن منو" : "باز کردن منو"}</span>
              <MenuIcon />
            </button>
            <p className={styles.headerContext}>{headerLabel}</p>
          </div>
          <div className={styles.headerEnd}>
            {access.username ? (
              <div className={styles.accountWrap}>
                <p className={styles.account}>
                  حساب:{" "}
                  <span className={[styles.accountName, "ltr-isolate"].join(" ")} dir="ltr">
                    {access.username}
                  </span>
                </p>
                <button
                  type="button"
                  className={styles.accountButton}
                  aria-expanded={accountOpen}
                  aria-controls="admin-account-identity"
                  aria-label={`حساب: ${access.username}`}
                  onClick={() => setAccountOpen((open) => !open)}
                >
                  <AccountIcon />
                </button>
                {accountOpen ? (
                  <p id="admin-account-identity" className={styles.accountPanel} role="status">
                    حساب:{" "}
                    <span className={[styles.accountName, "ltr-isolate"].join(" ")} dir="ltr">
                      {access.username}
                    </span>
                  </p>
                ) : null}
              </div>
            ) : null}
            <Button
              type="button"
              variant="secondary"
              className={styles.logoutButton}
              onClick={() => void onLogout()}
              disabled={logoutState === "pending"}
            >
              خروج
            </Button>
          </div>
        </header>
        <main className={styles.main} aria-labelledby={pageTitleId} tabIndex={-1}>
          {logoutState === "failed" ? (
            <StatusBanner tone="error">خروج تأیید نشد و ممکن است نشست شما هنوز باز باشد. اتصال را بررسی کنید و دوباره تلاش کنید.</StatusBanner>
          ) : null}
          {crumbs ? (
            <nav className={styles.crumbs} aria-label="مسیر صفحه">
              <ol className={styles.crumbList}>
                {crumbs.map((crumb, index) => (
                  <li key={`${crumb.label}-${index}`} className={styles.crumb}>
                    {index > 0 ? (
                      <span className={styles.crumbSep} aria-hidden="true">
                        ‹
                      </span>
                    ) : null}
                    {crumb.href && !crumb.current ? (
                      <Link href={crumb.href}>{crumb.label}</Link>
                    ) : (
                      <span aria-current={crumb.current ? "page" : undefined}>{crumb.label}</span>
                    )}
                  </li>
                ))}
              </ol>
            </nav>
          ) : null}
          <div className={styles.pageHeading}>
            <div className={styles.pageHeadingCopy}>
              <h1 id={pageTitleId} className={styles.pageTitle}>
                {props.title}
              </h1>
              {props.support ? <p className={styles.pageSupport}>{props.support}</p> : null}
            </div>
            {props.pageAction ? <div className={styles.pageAction}>{props.pageAction}</div> : null}
          </div>
          <CommandNotice hold={hold} onRecheck={access.recheck} />
          {access.phase === "error" && !props.landing ? (
            <div className={styles.accessError}>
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
          {/* A failed re-check hides an opened page but keeps it mounted, so typed text survives. Without a
              session the page is hidden too, unless it shows typed text; such a page hides its records itself. */}
          <div className={styles.content} hidden={access.phase === "leaving" || (access.phase === "error" && !props.landing) || (signedOut && !hasTypedText())}>
            {access.phase === "error" && !props.landing && !wasReady.current ? null : props.children}
          </div>
        </main>
      </div>
    </div>
  );
}

/**
 * Production shell. Access comes only from the Admin session endpoint.
 * Middleware still withholds operational HTML until setup is complete.
 */
export function AdminShell(props: {
  title: string;
  support?: string;
  pageAction?: ReactNode;
  landing?: boolean;
  children: ReactNode;
}) {
  const access = useAdminAccess();
  const router = useRouter();
  return (
    <AdminShellView
      title={props.title}
      support={props.support}
      pageAction={props.pageAction}
      landing={props.landing}
      access={access}
      pathname={shellPath(router.asPath || "/", router.query.previewPath)}
    >
      {props.children}
    </AdminShellView>
  );
}

/**
 * Preview routes are not part of the production page tree. When a temporary
 * visual harness is mounted at /__visual__, it may pass previewPath so the
 * real shell highlights a destination. Production paths ignore that query.
 */
function shellPath(asPath: string, previewPath: string | string[] | undefined): string {
  const pathOnly = normalizePath(asPath.split("?")[0] || "/");
  const onHarness = pathOnly === "/__visual__" || pathOnly.startsWith("/__visual__/");
  if (!onHarness) return pathOnly;
  if (typeof previewPath === "string" && previewPath.startsWith("/")) {
    return normalizePath(previewPath);
  }
  if (typeof window !== "undefined") {
    const fromUrl = new URLSearchParams(window.location.search).get("previewPath");
    if (fromUrl && fromUrl.startsWith("/")) return normalizePath(fromUrl);
  }
  return "/";
}

function NavAnchor(props: {
  href: string;
  label: string;
  icon: AdminIconId;
  active: boolean;
  itemId: string;
}) {
  return (
    <Link
      id={props.itemId}
      href={props.href}
      className={[styles.navLink, props.active ? styles.navLinkActive : ""].filter(Boolean).join(" ")}
      aria-current={props.active ? "page" : undefined}
      aria-label={props.label}
    >
      <AdminNavIcon name={props.icon} />
      <span className={styles.navText}>{props.label}</span>
      <span className={styles.tooltip} role="tooltip">
        {props.label}
      </span>
    </Link>
  );
}

export { ADMIN_COPY };
