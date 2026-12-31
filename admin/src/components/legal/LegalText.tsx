import { useId } from "react";
import { LANGUAGES, LANGUAGE_LABELS, isConsentText, type Language, type LegalContent } from "../../lib/legal-document-view";
import { usePageTab } from "../../lib/use-page-tab";
import { TabPanel, Tabs } from "../ui/Tabs";
import styles from "./legal.module.css";

const EMPTY = "نوشته نشده است.";

function Words(props: { content: LegalContent; language: Language }) {
  const { content, language } = props;
  const nothing = <p dir="rtl" lang="fa">{EMPTY}</p>;
  if (isConsentText(content)) {
    const [text, checkbox] = language === "fa" ? [content.textFa, content.checkboxFa] : [content.textEn, content.checkboxEn];
    return (
      <>
        {text ? <p>{text}</p> : nothing}
        <h2 dir="rtl" lang="fa">جملهٔ کنار کادر پذیرش</h2>
        {checkbox ? <p>{checkbox}</p> : nothing}
      </>
    );
  }
  if (content[language].length === 0) return nothing;
  return content[language].map((section, at) => (
    // The place is the identity of a section: a text that is only read does not change.
    <div key={at}>
      {section.title ? <h2>{section.title}</h2> : <h2 dir="rtl" lang="fa">بخش بدون عنوان</h2>}
      {section.paragraphs.length === 0 ? nothing : section.paragraphs.map((paragraph, line) => <p key={line}>{paragraph || EMPTY}</p>)}
    </div>
  ));
}

/** A text to read, one language at a time. The chosen language stands in the address, so every text of the page follows. */
export function LegalText(props: { content: LegalContent; label: string }) {
  const [shown, setShown] = usePageTab(LANGUAGES, "fa", "group");
  const id = `text${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <div className={styles.fields}>
      <Tabs
        items={LANGUAGES.map((language) => ({ id: language, label: LANGUAGE_LABELS[language] }))}
        value={shown}
        onChange={setShown}
        label={`زبان ${props.label}`}
        idBase={id}
      />
      {LANGUAGES.map((language) => (
        <TabPanel key={language} idBase={id} id={language} active={shown === language}>
          <div className={styles.reader} dir={language === "fa" ? "rtl" : "ltr"} lang={language} role="region" aria-label={`${props.label}، ${LANGUAGE_LABELS[language]}`} tabIndex={0}>
            <Words content={props.content} language={language} />
          </div>
        </TabPanel>
      ))}
    </div>
  );
}
