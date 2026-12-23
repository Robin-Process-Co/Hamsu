import Head from "next/head";
import { useEffect, useState } from "react";
import { AdminShell } from "../../../components/AdminShell";
import { ConfigScreen } from "../../../components/config/ConfigScreen";
import styles from "../../../components/config/config.module.css";
import { CONFIG_TEXT, type ConfigLang } from "../../../lib/config-i18n";

const STORAGE_KEY = "hamsu.admin.config.lang";

/**
 * Operational configuration (Decisions D-057, D-153, D-154): published values, drafts,
 * approval, publication, version history, audit and consumer synchronization.
 * The server decides every permission; this page only explains what it will allow.
 */
export default function ConfigurationPage() {
  const [lang, setLang] = useState<ConfigLang>("fa");
  useEffect(() => {
    try {
      if (window.localStorage.getItem(STORAGE_KEY) === "en") setLang("en");
    } catch {
      // Storage may be unavailable; Persian stays the default.
    }
  }, []);
  const choose = (next: ConfigLang) => {
    setLang(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // The choice still applies to this visit.
    }
  };
  const t = CONFIG_TEXT[lang];
  return (
    <>
      <Head>
        <title>{`${CONFIG_TEXT.fa.title} · همسو ادمین`}</title>
      </Head>
      <AdminShell
        title={t.title}
        support={t.support}
        pageAction={
          <div className={styles.lang} role="group" aria-label={t.language}>
            <button type="button" aria-pressed={lang === "fa"} lang="fa" onClick={() => choose("fa")}>فارسی</button>
            <button type="button" aria-pressed={lang === "en"} lang="en" onClick={() => choose("en")}>English</button>
          </div>
        }
      >
        <ConfigScreen lang={lang} />
      </AdminShell>
    </>
  );
}
