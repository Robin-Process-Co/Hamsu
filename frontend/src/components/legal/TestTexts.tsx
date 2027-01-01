import { useTranslation } from "next-i18next/pages";
import type { LegalDocuments } from "@/lib/legal/documents";
import styles from "./legal.module.css";

/** The test texts beside the box that accepts them (D-362). They have no page of their own, so their words are here. */
export function TestTexts({ documents, locale }: { documents: LegalDocuments; locale: "fa" | "en" }) {
  const { t } = useTranslation("common");
  return (
    <div className={styles.testTexts}>
      {(["terms", "privacy"] as const).map((kind) => {
        const document = documents[kind];
        return document ? (
          <details key={kind} id={`test-text-${kind}`}>
            <summary>
              {t(`common:legal.${kind}`)} <span className={styles.testMark}>{t("common:legal.test")}</span>
            </summary>
            <div className={styles.testText} role="region" tabIndex={0} aria-label={`${t(`common:legal.${kind}`)} (${t("common:legal.test")})`}>
              {document.sections[locale].map((section, n) => (
                <section key={n}>
                  <h2>{section.title}</h2>
                  {section.paragraphs.map((paragraph, n) => <p key={n}>{paragraph}</p>)}
                </section>
              ))}
            </div>
          </details>
        ) : null;
      })}
    </div>
  );
}
