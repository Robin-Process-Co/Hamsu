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
  ADMIN_COPY,
  accessContextFromSnapshot,
  buildNavTree,
  destinationMatches,
  isDestinationActive,
  normalizePath,
  parentDestination,
  type AdminIconId,
} from "../lib/admin-nav";
import {
  readCollapsedPreference,
  readSidebarScroll,
  writeCollapsedPreference,
  writeSidebarScroll,
} from "../lib/admin-nav-prefs";
import { helpFor } from "../lib/admin-help";
import { hasTypedText, leaveHeldPage, useCommandHold } from "../lib/admin-command";
import { useUnsavedChangesGuard } from "../lib/use-page-tab";
import { announceSignOut, clearAdminAccess, useAdminAccess, type AdminAccessPhase } from "../lib/use-admin-access";
import { AdminNavIcon, BackChevron } from "./AdminNavIcon";
import { CommandNotice } from "./CommandNotice";
import { HelpPanel } from "./HelpPanel";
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

function LogoutIcon() {
  return (
    <svg viewBox="0 0 20 20" width={20} height={20} aria-hidden="true" focusable="false">
      <path
        d="M11 4h4.5v12H11M12 10H4m0 0 3-3m-3 3 3 3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function RailIcon() {
  return (
    <svg viewBox="0 0 20 20" width={20} height={20} aria-hidden="true" focusable="false">
      <rect x="3" y="4" width="14" height="12" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M12.5 4v12" fill="none" stroke="currentColor" strokeWidth="1.5" />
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
  const parent = parentDestination(path, tree);
  /** The entries appear only after the permissions are read, so the open page is looked for again then. */
  const entries = tree.groups.reduce((sum, group) => sum + group.items.length, 0);
  const help = helpFor(path);
  useEffect(() => leaveHeldPage, []);
  useUnsavedChangesGuard(hasTypedText);
  const [navOpen, setNavOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [drawerLayout, setDrawerLayout] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [logoutState, setLogoutState] = useState<"idle" | "pending" | "failed">("idle");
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
    try {
      setCollapsed(readCollapsedPreference(window.localStorage));
      const scroll = readSidebarScroll(window.sessionStorage);
      if (navRef.current && scroll != null) navRef.current.scrollTop = scroll;
    } catch {
      // Blocked storage keeps the default layout.
    }
  }, []);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 1023px)");
    const apply = () => setDrawerLayout(media.matches);
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, []);

  useEffect(() => {
    if (!drawerLayout) setNavOpen(false);
  }, [drawerLayout]);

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
  }, [path, collapsed, entries]);

  useEffect(() => {
    const close = () => setNavOpen(false);
    router.events.on("routeChangeComplete", close);
    return () => router.events.off("routeChangeComplete", close);
  }, [router.events]);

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
          <img className={styles.brandLogo} src="/brand/Hamsu-H-Logo-FA-480.png" alt="" width={132} height={46} />
          {/* The compact rail shows the supplied H mark; the wordmark is unreadable at rail width. */}
          <img className={styles.brandMark} src="/brand/Hamsu-H-Mark-48.png" alt="" width={32} height={32} />
        </Link>
        <nav ref={navRef} className={styles.nav} aria-label="بخش‌های پنل">
          <NavAnchor
            href={tree.home.href}
            label={tree.home.label}
            icon={tree.home.icon}
            active={isDestinationActive(path, tree.home.href)}
            itemId={`${baseId}-home`}
          />
          {tree.groups.map((group) => (
            <div key={group.id} className={styles.navGroup} role="group" aria-labelledby={`${baseId}-${group.id}`}>
              <p id={`${baseId}-${group.id}`} className={styles.groupHeading}>
                {group.label}
              </p>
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
          ))}
        </nav>
        <div className={styles.sidebarFoot}>
          {access.username ? (
            <p className={styles.account}>
              <span className={styles.accountLabel}>حساب </span>
              <bdi className={styles.accountName} dir="ltr">{access.username}</bdi>
            </p>
          ) : null}
          <div className={styles.footActions}>
            <button
              type="button"
              className={styles.footButton}
              onClick={() => void onLogout()}
              disabled={logoutState === "pending"}
            >
              <LogoutIcon />
              <span>خروج</span>
            </button>
            <button type="button" className={styles.footButton} aria-pressed={collapsed} onClick={toggleCollapsed}>
              <RailIcon />
              <span>منوی فشرده</span>
            </button>
          </div>
        </div>
      </aside>

      <div className={styles.workspace} ref={workspaceRef}>
        <header className={styles.topBar}>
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
          <img src="/brand/Hamsu-H-Logo-FA-480.png" alt="همسو" width={104} height={36} />
          <Button
            type="button"
            variant="secondary"
            className={styles.topBarLogout}
            onClick={() => void onLogout()}
            disabled={logoutState === "pending"}
          >
            خروج
          </Button>
        </header>
        <div className={styles.body}>
        <main className={styles.main} aria-labelledby={pageTitleId} tabIndex={-1}>
          {logoutState === "failed" ? (
            <StatusBanner tone="error">خروج تأیید نشد و ممکن است نشست شما هنوز باز باشد. اتصال را بررسی کنید و دوباره تلاش کنید.</StatusBanner>
          ) : null}
          <div className={styles.pageHeading}>
            <div className={styles.pageHeadingCopy}>
              {parent ? (
                <nav aria-label="مسیر صفحه">
                  <Link href={parent.href} className={styles.parentLink}>
                    <BackChevron />
                    {parent.label}
                  </Link>
                </nav>
              ) : null}
              <h1 id={pageTitleId} className={styles.pageTitle}>
                {props.title}
              </h1>
              {props.support ? <p className={styles.pageSupport}>{props.support}</p> : null}
            </div>
            {props.pageAction || help ? (
              <div className={styles.pageAction}>
                {props.pageAction}
                {help ? (
                  <Button variant="secondary" aria-expanded={helpOpen} onClick={() => setHelpOpen((open) => !open)}>
                    راهنمای این صفحه
                  </Button>
                ) : null}
              </div>
            ) : null}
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
        {help ? <HelpPanel help={help} open={helpOpen} onClose={() => setHelpOpen(false)} /> : null}
        </div>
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
    >
      <AdminNavIcon name={props.icon} />
      <span className={styles.navText}>{props.label}</span>
    </Link>
  );
}

export { ADMIN_COPY };
