import Head from "next/head";
import Link from "next/link";
import { useTranslation } from "next-i18next/pages";
import { IconHome } from "@/components/icons/MaterialIcon";
import { formatDateDisplay } from "@/lib/date/calendar";
import type { LegalDocument, LegalKind } from "@/lib/legal/documents";
import styles from "./legal.module.css";

/** A legal text as a page to read: one narrow column, its version and first day, and a list of its sections. */
export function LegalText({ kind, document, locale }: { kind: LegalKind; document: LegalDocument; locale: "fa" | "en" }) {
  const { t } = useTranslation("common");
  const title = t(`common:legal.${kind}`);
  const sections = document.sections[locale];
  return (
    <div className={styles.page}>
      <Head>
        <title>{`${title} · ${t("common:appName")}`}</title>
      </Head>
      <header className={styles.bar}>
        <Link href="/" className={styles.home} title={t("common:backHome")} aria-label={t("common:backHome")}>
          <IconHome />
        </Link>
        <nav className={styles.languages} aria-label={t("common:language")}>
          <Link href={`/${kind}`} locale="fa" aria-current={locale === "fa" ? "true" : undefined}>{t("common:persian")}</Link>
          <Link href={`/${kind}`} locale="en" aria-current={locale === "en" ? "true" : undefined}>{t("common:english")}</Link>
        </nav>
      </header>
      <main className={styles.text}>
        <h1>{title}</h1>
        <p className={styles.meta}>
          <span>{t("common:legal.version")} <bdi dir="ltr">{document.version}</bdi></span>
          <span>{t("common:legal.validFrom")} {formatDateDisplay(document.validFrom, locale)}</span>
        </p>
        {sections.length > 3 ? (
          <nav className={styles.contents} aria-label={t("common:legal.contents")}>
            <ul>
              {sections.map((section, i) => <li key={section.title}><a href={`#section-${i + 1}`}>{section.title}</a></li>)}
            </ul>
          </nav>
        ) : null}
        {sections.map((section, i) => (
          <section key={section.title} aria-labelledby={`section-${i + 1}`}>
            <h2 id={`section-${i + 1}`}>{section.title}</h2>
            {section.paragraphs.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
          </section>
        ))}
      </main>
    </div>
  );
}
