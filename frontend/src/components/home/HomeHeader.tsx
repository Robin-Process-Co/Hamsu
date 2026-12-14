import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { useRouter } from "next/router";
import { useTranslation } from "next-i18next/pages";
import { loadSession } from "@/lib/auth/session";
import styles from "./HomePage.module.css";

type NavItem = {
  href: string;
  label: string;
};

type HomeHeaderProps = {
  navItems: NavItem[];
};

export function HomeHeader({ navItems }: HomeHeaderProps) {
  const { t } = useTranslation(["home", "common"]);
  const router = useRouter();
  const locale = router.locale ?? "fa";
  const menuId = useId();
  const [menuOpen, setMenuOpen] = useState(false);
  const [hasSession, setHasSession] = useState(false);

  useEffect(() => {
    setHasSession(Boolean(loadSession()));
  }, []);

  useEffect(() => {
    const onRoute = () => setMenuOpen(false);
    router.events.on("routeChangeStart", onRoute);
    return () => router.events.off("routeChangeStart", onRoute);
  }, [router.events]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  const logoSrc =
    locale === "fa"
      ? "/brand/Hamsu-H-Logo-FA-480.png"
      : "/brand/Hamsu-H-Logo-EN-480.png";

  const primaryHref = hasSession ? "/dashboard" : "/auth/login";
  const primaryLabel = hasSession
    ? t("home:dashboardCta")
    : t("home:headerLoginCta");

  return (
    <header className={styles.header}>
      <div className={styles.headerInner}>
        <Link href="/" className={styles.logoLink}>
          <img
            className={styles.logo}
            src={logoSrc}
            alt={t("common:appName")}
            width={160}
            height={53}
          />
        </Link>

        <nav className={styles.desktopNav} aria-label={t("home:navPrimary")}>
          {navItems.map((item) => (
            <a key={item.href} className={styles.navLink} href={item.href}>
              {item.label}
            </a>
          ))}
        </nav>

        <div className={styles.headerActions}>
          {!hasSession ? (
            <Link href="/auth/register" className={`${styles.btn} ${styles.btnGhost}`}>
              {t("home:registerCta")}
            </Link>
          ) : null}
          <Link
            href={primaryHref}
            className={`${styles.btn} ${styles.btnSecondary}`}
          >
            {primaryLabel}
          </Link>
          <button
            type="button"
            className={styles.menuToggle}
            aria-expanded={menuOpen}
            aria-controls={menuId}
            aria-label={menuOpen ? t("home:navCloseMenu") : t("home:navOpenMenu")}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <MenuIcon open={menuOpen} />
          </button>
        </div>
      </div>

      <div
        id={menuId}
        className={`${styles.mobilePanel} ${menuOpen ? styles.mobilePanelOpen : ""}`}
      >
        <nav className={styles.mobileNav} aria-label={t("home:navPrimary")}>
          {navItems.map((item) => (
            <a
              key={item.href}
              className={styles.navLink}
              href={item.href}
              onClick={() => setMenuOpen(false)}
            >
              {item.label}
            </a>
          ))}
        </nav>
        <div className={styles.mobileActions}>
          {!hasSession ? (
            <Link
              href="/auth/register"
              className={`${styles.btn} ${styles.btnSecondary}`}
              onClick={() => setMenuOpen(false)}
            >
              {t("home:registerCta")}
            </Link>
          ) : null}
          <Link
            href={primaryHref}
            className={`${styles.btn} ${styles.btnPrimary}`}
            onClick={() => setMenuOpen(false)}
          >
            {primaryLabel}
          </Link>
        </div>
      </div>
    </header>
  );
}

function MenuIcon({ open }: { open: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      {open ? (
        <path
          d="M6 6l12 12M18 6 6 18"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
      ) : (
        <path
          d="M4 7h16M4 12h16M4 17h16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}
