import Head from "next/head";
import { AdminShell } from "../../components/AdminShell";
import { AccountSetting, IssuanceSetting, ReasonsSetting } from "../../components/finance/InvoiceSettings";
import { SUPER_ADMIN_ONLY } from "../../components/RequestLists";
import { Folder } from "../../components/ui/Sheet";
import { StatusBanner } from "../../components/ui/StatusBanner";
import { TabPanel, Tabs } from "../../components/ui/Tabs";
import { useAdminAccess } from "../../lib/use-admin-access";
import { useEditedTabs, usePageTab } from "../../lib/use-page-tab";

const TITLE = "تنظیمات صورتحساب کارمزد";
const TABS = ["issuance", "account", "reasons"] as const;

function InvoiceSettings() {
  const [tab, setTab] = usePageTab(TABS, "issuance");
  const [edited, mark] = useEditedTabs();
  return (
    <Folder>
      <Tabs
        items={[
          { id: "issuance", label: "صدور صورتحساب" },
          { id: "account", label: "متن حساب کارمزد", edited: edited.account },
          { id: "reasons", label: "دلایل رد رسید", edited: Object.entries(edited).some(([name, on]) => on && name !== "account") },
        ]}
        value={tab} onChange={setTab} label={TITLE} idBase="invoice-settings"
      />
      <TabPanel idBase="invoice-settings" id="issuance" active={tab === "issuance"} lazy><IssuanceSetting /></TabPanel>
      <TabPanel idBase="invoice-settings" id="account" active={tab === "account"} lazy><AccountSetting onEdited={mark} /></TabPanel>
      <TabPanel idBase="invoice-settings" id="reasons" active={tab === "reasons"} lazy><ReasonsSetting onEdited={mark} /></TabPanel>
    </Folder>
  );
}

/** Singleton Super Admin only (admin-menu.md §3.4.14). The gate explains; the services decide from the operator's own token. */
export default function InvoiceSettingsPage() {
  const access = useAdminAccess();
  return (
    <>
      <Head>
        <title>{`${TITLE} · همسو ادمین`}</title>
      </Head>
      <AdminShell title={TITLE} support="اینجا صدور صورتحساب را کنترل می‌کنید و متن‌هایی را می‌نویسید که پرداخت‌کننده روی صورتحساب و رسید می‌بیند.">
        {access.phase === "ready" && !access.isSingletonSuperAdmin ? <StatusBanner tone="error">{SUPER_ADMIN_ONLY}</StatusBanner> : null}
        {access.phase === "ready" && access.isSingletonSuperAdmin ? <InvoiceSettings /> : null}
      </AdminShell>
    </>
  );
}
