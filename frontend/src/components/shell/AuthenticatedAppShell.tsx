import Link from "next/link";
import { useRouter } from "next/router";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "next-i18next/pages";
import {
  fetchBrowserSession,
  isAuthIntegrationError,
  logoutBrowserSession,
  type BrowserSession,
} from "@/lib/auth/api";
import {
  IconAccount,
  IconClose,
  IconDashboard,
  IconMenu,
  IconVerified,
} from "@/components/icons/MaterialIcon";
import styles from "./shell.module.css";

type ShellProps = {
  title: string;
  children: React.ReactNode;
};

const NAV = [
  { href: "/dashboard", labelKey: "nav.dashboard", icon: IconDashboard },
  { href: "/verification", labelKey: "nav.verification", icon: IconVerified },
] as const;

/**
 * Authenticated Main PWA shell.
 * Live tree per D-137 (main-menu.md §3): Dashboard, Verification status and Sign out.
 * The public `/auth/support` page is not an operational destination. Admin navigation is not included.
 */
export function AuthenticatedAppShell({ title, children }: ShellProps) {
  const { t } = useTranslation(["dashboard", "common"]);
  const router = useRouter();
  const menuId = useId();
  const menuRef = useRef<HTMLDivElement>(null);
  const accountButtonRef = useRef<HTMLButtonElement>(null);
  const navToggleRef = useRef<HTMLButtonElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const [session, setSession] = useState<BrowserSession | null>(null);
  const [navOpen, setNavOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [signOutState, setSignOutState] = useState<"idle" | "pending" | "failed">("idle");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const next = await fetchBrowserSession();
        if (!cancelled) setSession(next);
      } catch (err) {
        if (cancelled) return;
        if (isAuthIntegrationError(err) && err.code === "UNAUTHORIZED") {
          void router.replace("/auth/login?expired=1");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  useEffect(() => {
    setNavOpen(false);
    setMenuOpen(false);
  }, [router.pathname]);

  useEffect(() => {
    if (!menuOpen && !navOpen) return;
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (menuOpen) {
        setMenuOpen(false);
        accountButtonRef.current?.focus();
      } else if (navOpen) {
        setNavOpen(false);
        navToggleRef.current?.focus();
      }
    }
    function onPointer(event: MouseEvent) {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    }
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onPointer);
    };
  }, [menuOpen, navOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const first = menuRef.current?.querySelector<HTMLElement>("[role='menuitem']");
    first?.focus();
  }, [menuOpen]);

  useEffect(() => {
    if (!navOpen) return;
    const first = navRef.current?.querySelector<HTMLElement>("a");
    first?.focus();
  }, [navOpen]);

  async function onSignOut() {
    if (signOutState === "pending") return;
    setMenuOpen(false);
    setSignOutState("pending");
    try {
      const current = session ?? (await fetchBrowserSession());
      await logoutBrowserSession(current.csrfToken);
    } catch (err) {
      // An already-ended session is a completed sign-out; anything else is reported, not hidden.
      if (!(isAuthIntegrationError(err) && err.code === "UNAUTHORIZED")) {
        setSignOutState("failed");
        return;
      }
    }
    void router.replace("/auth/login?logged_out=1");
  }

  const locale = router.locale ?? "fa";
  const logoSrc = locale === "fa" ? "/brand/Hamsu-H-Logo-FA-480.png" : "/brand/Hamsu-H-Logo-EN-480.png";
  const initial = session?.email?.trim().charAt(0).toUpperCase() || "•";

  return (
    <div className={styles.shell}>
      {navOpen ? (
        <button type="button" className={styles.backdrop} aria-label={t("dashboard:closeNav")} onClick={() => setNavOpen(false)} />
      ) : null}
      <nav
        id="app-primary-nav"
        ref={navRef}
        className={`${styles.nav} ${navOpen ? styles.navOpen : ""}`}
        aria-label={t("dashboard:navLabel")}
      >
        <Link href="/dashboard" className={styles.logoLink}>
          <img className={styles.logo} src={logoSrc} alt={t("common:appName")} />
        </Link>
        <ul className={styles.navList}>
          {NAV.map((item) => {
            const active = router.pathname === item.href;
            const Icon = item.icon;
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className={`${styles.navLink} ${active ? styles.navLinkActive : ""}`}
                  aria-current={active ? "page" : undefined}
                >
                  <Icon decorative />
                  <span>{t(`dashboard:${item.labelKey}`)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className={styles.workspace}>
        <header className={styles.header}>
          <div className={styles.headerStart}>
            <button
              type="button"
              className={styles.menuButton}
              ref={navToggleRef}
              aria-expanded={navOpen}
              aria-controls="app-primary-nav"
              onClick={() => setNavOpen((open) => !open)}
            >
              {navOpen ? <IconClose title={t("dashboard:closeNav")} decorative={false} /> : <IconMenu title={t("dashboard:openNav")} decorative={false} />}
            </button>
            <Link href="/dashboard" className={styles.headerLogo}>
              <img className={styles.logo} src={logoSrc} alt={t("common:appName")} />
            </Link>
            <h1 className={styles.title}>{title}</h1>
          </div>
          <div className={styles.headerEnd} ref={menuRef}>
            <button
              type="button"
              className={styles.accountButton}
              ref={accountButtonRef}
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              aria-controls={menuId}
              onClick={() => setMenuOpen((open) => !open)}
            >
              <span className={styles.avatar} aria-hidden="true">{initial}</span>
              <span className={styles.accountText}>
                <span className={`${styles.accountEmail} ltr-isolate`}>{session?.email ?? t("common:loading")}</span>
                <span className={styles.accountHint}>{t("dashboard:limitedHint")}</span>
              </span>
              <IconAccount decorative />
            </button>
            {menuOpen ? (
              <div className={styles.menu} id={menuId} role="menu">
                <Link href="/verification" role="menuitem">{t("dashboard:nav.verification")}</Link>
                <button type="button" role="menuitem" onClick={onSignOut} disabled={signOutState === "pending"}>
                  {t("dashboard:signOut")}
                </button>
              </div>
            ) : null}
          </div>
        </header>
        <div className={styles.content}>
          {signOutState === "failed" ? (
            <p className={styles.signOutError} role="alert">{t("dashboard:signOutFailed")}</p>
          ) : null}
          {children}
        </div>
      </div>
    </div>
  );
}
