import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import { useTranslation } from "next-i18next/pages";
import { HomeHeader } from "@/components/home/HomeHeader";
import { ProductWalkthrough } from "@/components/home/ProductWalkthrough";
import { publishedDocuments } from "@/lib/legal/documents";
import { useLegalDocuments } from "@/lib/legal/useLegalDocuments";
import styles from "./HomePage.module.css";

const FAQ_KEYS = ["1", "2", "3", "4", "5"] as const;
const WHY_KEYS = ["1", "2", "3", "4", "5"] as const;

// The licences require author, licence and source next to the use of the work (Docs/public-homepage.md section 5).
const PHOTO_CREDITS = {
  hero: {
    author: "Larry D. Moore",
    source: "https://commons.wikimedia.org/wiki/File:Valero_Three_Rivers_Refinery_Texas_2020.jpg",
    license: "CC BY 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
  },
  about: {
    author: "Makubex1985",
    source: "https://commons.wikimedia.org/wiki/File:Petron_bataan_refinery_2.jpg",
    license: "CC BY-SA 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
  },
} as const;

function photoCredit(credit: (typeof PHOTO_CREDITS)[keyof typeof PHOTO_CREDITS]) {
  return (
    <>
      <a href={credit.source}><bdi dir="ltr">{credit.author}</bdi></a>
      {" ("}
      <a href={credit.licenseUrl}><bdi dir="ltr">{credit.license}</bdi></a>
      {")"}
    </>
  );
}

export function HomePage() {
  const { t } = useTranslation(["home", "common"]);
  const router = useRouter();
  const locale = router.locale ?? "fa";
  const { documents } = useLegalDocuments();
  const logoSrc =
    locale === "fa"
      ? "/brand/Hamsu-H-Logo-FA-480.png"
      : "/brand/Hamsu-H-Logo-EN-480.png";

  const navItems = [
    { href: "#about", label: t("home:navAbout") },
    { href: "#walkthrough", label: t("home:navHow") },
    { href: "#faq", label: t("home:navFaq") },
  ];

  const canonicalPath = locale === "fa" ? "/" : `/${locale}`;
  const siteOrigin =
    typeof process.env.NEXT_PUBLIC_SITE_ORIGIN === "string" &&
    process.env.NEXT_PUBLIC_SITE_ORIGIN.length > 0
      ? process.env.NEXT_PUBLIC_SITE_ORIGIN.replace(/\/$/, "")
      : "";
  const canonicalHref = siteOrigin ? `${siteOrigin}${canonicalPath}` : undefined;

  return (
    <div className={styles.page}>
      <Head>
        <title>{t("home:metaTitle")}</title>
        <meta name="description" content={t("home:metaDescription")} />
        <meta property="og:title" content={t("home:metaTitle")} />
        <meta property="og:description" content={t("home:metaDescription")} />
        <meta property="og:type" content="website" />
        <meta property="og:locale" content={locale === "fa" ? "fa_IR" : "en_US"} />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content={t("home:metaTitle")} />
        <meta name="twitter:description" content={t("home:metaDescription")} />
        {canonicalHref ? <link rel="canonical" href={canonicalHref} /> : null}
        <link
          rel="preload"
          as="image"
          href="/marketing/hero-refinery-960.jpg"
          imageSrcSet="/marketing/hero-refinery-640.jpg 640w, /marketing/hero-refinery-960.jpg 960w, /marketing/hero-refinery-1440.jpg 1440w, /marketing/hero-refinery-1920.jpg 1920w"
          imageSizes="100vw"
        />
      </Head>

      <a className={styles.skipLink} href="#main">
        {t("home:skipToContent")}
      </a>

      <HomeHeader navItems={navItems} />

      <main id="main" className={styles.main}>
        <section className={styles.hero} aria-labelledby="home-hero-title">
          <div className={styles.heroShell}>
            <div className={styles.heroPanel}>
              <h1 id="home-hero-title" className={styles.heroTitle}>
                {t("home:heroTitle")}
              </h1>
              <p className={styles.heroLead}>{t("home:heroLead")}</p>
              <div className={styles.heroActions}>
                <a
                  href="#sample-auction"
                  className={`${styles.btn} ${styles.btnHeroPrimary}`}
                >
                  {t("home:heroSampleAuctionCta")}
                </a>
                <a
                  href="#sample-tender"
                  className={`${styles.btn} ${styles.btnHeroSecondary}`}
                >
                  {t("home:heroSampleTenderCta")}
                </a>
              </div>
            </div>
            <figure className={styles.heroVisual}>
              <img
                className={styles.heroImage}
                src="/marketing/hero-refinery-1440.jpg"
                srcSet="/marketing/hero-refinery-640.jpg 640w, /marketing/hero-refinery-960.jpg 960w, /marketing/hero-refinery-1440.jpg 1440w, /marketing/hero-refinery-1920.jpg 1920w"
                sizes="(max-width: 767px) 100vw, 55vw"
                width={1440}
                height={960}
                alt={t("home:heroImageAlt")}
                fetchPriority="high"
                decoding="async"
              />
              <div className={styles.heroEdgeBlend} aria-hidden="true" />
            </figure>
          </div>
        </section>

        <section
          id="about"
          className={`${styles.sectionBand} ${styles.sectionBandPlain}`}
          aria-labelledby="about-title"
        >
          <div className={styles.section}>
          <div className={styles.aboutGrid}>
            <div>
              <p className={styles.eyebrow}>{t("home:aboutEyebrow")}</p>
              <h2 id="about-title" className={styles.sectionTitle}>
                {t("home:aboutTitle")}
              </h2>
              <p className={styles.aboutBody}>{t("home:aboutBody")}</p>
              <ul className={styles.aboutList}>
                <li>
                  <span className={styles.aboutMarker} aria-hidden="true" />
                  <span>{t("home:aboutPoint1")}</span>
                </li>
                <li>
                  <span className={styles.aboutMarker} aria-hidden="true" />
                  <span>{t("home:aboutPoint2")}</span>
                </li>
                <li>
                  <span className={styles.aboutMarker} aria-hidden="true" />
                  <span>{t("home:aboutPoint3")}</span>
                </li>
              </ul>
            </div>
            <figure className={styles.aboutFigure}>
              <img
                src="/marketing/support-petrochemical-800.jpg"
                srcSet="/marketing/support-petrochemical-800.jpg 800w, /marketing/support-petrochemical-1200.jpg 1200w"
                sizes="(max-width: 767px) 100vw, 40vw"
                width={800}
                height={600}
                alt={t("home:aboutImageAlt")}
                loading="lazy"
                decoding="async"
              />
            </figure>
          </div>
          </div>
        </section>

        <ProductWalkthrough />

        <section
          id="why"
          className={`${styles.sectionBand} ${styles.sectionBandPlain}`}
          aria-labelledby="why-title"
        >
          <div className={styles.section}>
          <p className={styles.eyebrow}>{t("home:whyEyebrow")}</p>
          <h2 id="why-title" className={styles.sectionTitle}>
            {t("home:whyTitle")}
          </h2>
          <p className={styles.sectionLead}>{t("home:whyLead")}</p>
          <div className={styles.whyGrid}>
            {WHY_KEYS.map((key) => (
              <article key={key} className={styles.whyItem}>
                <h3 className={styles.whyItemTitle}>{t(`home:why${key}Title`)}</h3>
                <p className={styles.whyItemBody}>{t(`home:why${key}Body`)}</p>
              </article>
            ))}
          </div>
          </div>
        </section>

        <section
          id="faq"
          className={`${styles.sectionBand} ${styles.sectionBandMuted}`}
          aria-labelledby="faq-title"
        >
          <div className={styles.section}>
          <p className={styles.eyebrow}>{t("home:faqEyebrow")}</p>
          <h2 id="faq-title" className={styles.sectionTitle}>
            {t("home:faqTitle")}
          </h2>
          <div className={styles.faqList}>
            {FAQ_KEYS.map((key) => (
              <details key={key} className={styles.faqItem}>
                <summary>
                  <span>{t(`home:faq${key}Q`)}</span>
                  <svg
                    className={styles.faqChevron}
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                  >
                    <path
                      d="m6 9 6 6 6-6"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.75"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </summary>
                <p className={styles.faqAnswer}>{t(`home:faq${key}A`)}</p>
              </details>
            ))}
          </div>
          </div>
        </section>

        <section className={styles.finalCta} aria-labelledby="final-title">
          <div className={styles.finalInner}>
            <h2 id="final-title" className={styles.finalTitle}>
              {t("home:finalTitle")}
            </h2>
            <p className={styles.finalBody}>{t("home:finalBody")}</p>
            <div className={styles.heroActions}>
              <Link
                href="/auth/login"
                className={`${styles.btn} ${styles.btnOnDark}`}
              >
                {t("home:loginCta")}
              </Link>
              <Link
                href="/auth/register"
                className={`${styles.btn} ${styles.btnOutlineOnDark}`}
              >
                {t("home:registerCta")}
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className={styles.footer}>
        <div className={styles.footerInner}>
          <div className={styles.footerBrand}>
            <Link href="/" className={styles.footerLogo}>
              <img
                src={logoSrc}
                alt={t("common:appName")}
                width={140}
                height={46}
              />
            </Link>
            <p className={styles.footerTagline}>{t("home:footerTagline")}</p>
            <p className={styles.footerRole}>{t("home:footerRole")}</p>
          </div>
          <nav className={styles.footerNav} aria-label={t("home:navPrimary")}>
            <Link href="/">{t("home:footerHome")}</Link>
            <Link href="/auth/login">{t("home:footerLogin")}</Link>
            <Link href="/auth/register">{t("home:footerRegister")}</Link>
            <Link href="/auth/support">{t("home:footerSupport")}</Link>
            {publishedDocuments(documents).map((kind) => <Link key={kind} href={`/${kind}`}>{t(`common:legal.${kind}`)}</Link>)}
            <a href="#about">{t("home:navAbout")}</a>
            <a href="#faq">{t("home:navFaq")}</a>
          </nav>
          <p className={styles.footerMeta}>
            {t("home:footerPhotoHero")} {photoCredit(PHOTO_CREDITS.hero)}
            {t("home:footerPhotoAbout")} {photoCredit(PHOTO_CREDITS.about)}
            {t("home:footerPhotoSource")}
          </p>
        </div>
      </footer>
    </div>
  );
}
