import Head from "next/head";
import { AdminShell } from "../../../components/AdminShell";
import { ConfigScreen } from "../../../components/config/ConfigScreen";
import { CONFIG_TEXT } from "../../../lib/config-i18n";

/**
 * Operational configuration (Decisions D-057, D-153, D-154): published values, drafts,
 * approval, publication, version history, audit and consumer synchronization.
 * The server decides every permission; this page only explains what it will allow.
 *
 * The Admin Panel is Persian only (Decision D-160), so the page has no language choice.
 * The English texts stay in `config-i18n` for a later Admin-wide localization.
 */
export default function ConfigurationPage() {
  const t = CONFIG_TEXT.fa;
  return (
    <>
      <Head>
        <title>{`${t.title} · همسو ادمین`}</title>
      </Head>
      <AdminShell title={t.title} support={t.support}>
        <ConfigScreen lang="fa" />
      </AdminShell>
    </>
  );
}
