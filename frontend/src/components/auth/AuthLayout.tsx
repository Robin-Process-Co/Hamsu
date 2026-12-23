import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "next-i18next/pages";
import { LogoIntro } from "@/components/auth/LogoIntro";
import { IconHome } from "@/components/icons/MaterialIcon";
import {
  prefersReducedMotion,
  readLogoIntroShown,
} from "@/lib/auth/logoIntro";
import styles from "./AuthLayout.module.css";

type AuthLayoutProps = {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  /**
   * When true, this route is eligible for the once-per-tab-session logo intro.
   * Actual playback is decided only after client mount (SSR-safe).
   */
  allowLogoIntro?: boolean;
};

export function AuthLayout({
  title,
  subtitle,
  children,
  footer,
  allowLogoIntro = false,
}: AuthLayoutProps) {
  const { t } = useTranslation(["auth", "common"]);
  const router = useRouter();
  const locale = router.locale ?? "fa";
  const [introActive, setIntroActive] = useState(false);
  const [introResolved, setIntroResolved] = useState(!allowLogoIntro);

  useEffect(() => {
    if (!allowLogoIntro) {
      setIntroResolved(true);
      return;
    }
    const shouldPlay = !readLogoIntroShown() && !prefersReducedMotion();
    setIntroActive(shouldPlay);
    if (!shouldPlay) {
      setIntroResolved(true);
    }
  }, [allowLogoIntro]);

  const handleIntroFinished = useCallback(() => {
    setIntroActive(false);
    setIntroResolved(true);
  }, []);

  const logoSrc =
    locale === "fa"
      ? "/brand/Hamsu-H-Logo-FA-8192.png"
      : "/brand/Hamsu-H-Logo-EN-8192.png";

  const shellInert = introActive && !introResolved;

  return (
    <div className={styles.page}>
      <Head>
        <title>{`${title} · ${t("common:appName")}`}</title>
      </Head>
      {allowLogoIntro && introActive ? (
        <LogoIntro
          locale={locale}
          enabled
          onFinished={handleIntroFinished}
        />
      ) : null}

      <header className={styles.topBar}>
        <Link
          href="/"
          className={styles.homeLink}
          title={t("common:backHome")}
          aria-label={t("common:backHome")}
          tabIndex={shellInert ? -1 : undefined}
        >
          <IconHome />
        </Link>
        <nav className={styles.localeSwitch} aria-label={t("common:language")}>
          <Link
            href={router.pathname}
            as={router.asPath}
            locale="fa"
            className={styles.localeLink}
            aria-current={locale === "fa" ? "true" : undefined}
            tabIndex={shellInert ? -1 : undefined}
          >
            {t("common:persian")}
          </Link>
          <span aria-hidden="true">·</span>
          <Link
            href={router.pathname}
            as={router.asPath}
            locale="en"
            className={styles.localeLink}
            aria-current={locale === "en" ? "true" : undefined}
            tabIndex={shellInert ? -1 : undefined}
          >
            {t("common:english")}
          </Link>
        </nav>
      </header>

      <aside className={styles.brandPanel} aria-hidden="true">
        <div className={styles.brandPanelInner}>
          <img
            className={styles.brandPanelLogo}
            src={logoSrc}
            alt=""
            width={220}
            height={76}
          />
          <h2 className={styles.brandPanelTitle}>{t("auth:authPanelTitle")}</h2>
          <p className={styles.brandPanelBody}>{t("auth:authPanelBody")}</p>
        </div>
      </aside>

      <div className={styles.main}>
        <div
          className={styles.shell}
          // `inert` keeps controls out of tab order while the decorative intro overlays.
          {...(shellInert ? ({ inert: "" } as Record<string, string>) : {})}
          aria-hidden={shellInert ? true : undefined}
        >
          <Link
            href="/auth/login"
            className={styles.logoLink}
            tabIndex={shellInert ? -1 : undefined}
          >
            <img
              className={styles.logo}
              src={logoSrc}
              alt={t("common:appName")}
              width={200}
              height={68}
            />
          </Link>

          <section className={styles.card}>
            <h1 className={styles.title}>{title}</h1>
            {subtitle ? <p className={styles.subtitle}>{subtitle}</p> : null}
            <div className={styles.content}>{children}</div>
            {footer ? <div className={styles.footerNav}>{footer}</div> : null}
          </section>
        </div>
      </div>
    </div>
  );
}
