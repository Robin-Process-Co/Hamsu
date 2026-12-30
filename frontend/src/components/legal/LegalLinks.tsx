import { useTranslation } from "next-i18next/pages";
import { useRouter } from "next/router";
import { LEGAL_DOCUMENTS, publishedDocuments, type LegalDocuments } from "@/lib/legal/documents";
import styles from "./legal.module.css";

/** The published texts beside a checkbox that names them. They open in a new tab, so a form in progress stays. */
export function LegalLinks({ documents = LEGAL_DOCUMENTS }: { documents?: LegalDocuments }) {
  const { t } = useTranslation("common");
  const { locale } = useRouter();
  const kinds = publishedDocuments(documents);
  if (!kinds.length) return null;
  return (
    <p className={styles.links}>
      <span>{t("common:legal.read")}</span>
      {kinds.map((kind) => (
        <a key={kind} href={`${locale === "en" ? "/en" : ""}/${kind}`} target="_blank" rel="noopener">{t(`common:legal.${kind}`)}</a>
      ))}
    </p>
  );
}
