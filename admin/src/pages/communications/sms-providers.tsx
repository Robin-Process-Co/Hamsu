import Head from "next/head";
import Router from "next/router";
import { useCallback, useEffect, useState } from "react";
import { AdminShell } from "../../components/AdminShell";
import { SendingState, SmsProviders, type Failover, type ProviderInput, type SmsProvider } from "../../components/communications/sms-providers";
import { MagfaCredentials, SmsTestPanel, type MagfaCredentialsInput, type SmsTest } from "../../components/communications/sms-test";
import { StatusBanner } from "../../components/ui/StatusBanner";
import { TabPanel, Tabs } from "../../components/ui/Tabs";
import styles from "../../components/communications/comms.module.css";
import { communicationsCall as call, communicationsService as service } from "../../lib/communications-client";
import { useEditedTabs, usePageTab } from "../../lib/use-page-tab";

const TAB_IDS = ["provider", "credentials", "test"] as const;

export default function SmsProvidersPage() {
  const [permissions, setPermissions] = useState<string[] | null>(null);
  const [providers, setProviders] = useState<SmsProvider[]>([]);
  const [tests, setTests] = useState<SmsTest[]>([]);
  const [failover, setFailover] = useState<Failover>();
  const [isSuperAdmin, setSuperAdmin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const can = (key: string) => !!permissions?.includes(key);
  const [chosen, setTab] = usePageTab(TAB_IDS, "provider");
  const [edited, mark] = useEditedTabs();
  const providerEdited = useCallback((on: boolean) => mark("provider", on), [mark]);
  const credentialsEdited = useCallback((on: boolean) => mark("credentials", on), [mark]);
  const testEdited = useCallback((on: boolean) => mark("test", on), [mark]);

  const load = useCallback(async () => {
    const [p, t] = await Promise.all([
      service<{ providers: SmsProvider[]; failover?: Failover }>("sms-providers"),
      service<{ tests: SmsTest[] }>("sms-tests"),
    ]);
    setProviders(p.providers);
    setFailover(p.failover);
    setTests(t.tests);
    setError(null);
  }, []);
  const refresh = useCallback(
    () => load().catch(() => setError("سرویس ارتباطات پاسخ نداد. تنظیمات خوانده نشد.")),
    [load],
  );

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/auth/me");
      if (!res.ok) return void Router.replace("/login");
      const me = await res.json();
      if (me.state !== "active") {
        return void Router.replace(me.state === "setup_password" ? "/setup/password" : "/setup/totp");
      }
      const granted = Array.isArray(me.permissions) ? (me.permissions as string[]) : [];
      setSuperAdmin(me.isSuperAdmin === true);
      setPermissions(granted);
      if (granted.includes("communications:view")) await refresh();
    })();
  }, [refresh]);

  const manage = can("communications:channels_manage");
  const magfa = providers.find((p) => p.key === "magfa");
  const tabs = [
    { id: "provider" as const, label: "سرویس‌دهنده", edited: edited.provider },
    ...(manage && isSuperAdmin ? [{ id: "credentials" as const, label: "اعتبارنامه", edited: edited.credentials }] : []),
    ...(manage ? [{ id: "test" as const, label: "پیامک آزمایشی", edited: edited.test }] : []),
  ];
  // A link to a tab this account does not have opens the first one.
  const tab = tabs.some((item) => item.id === chosen) ? chosen : "provider";
  const settings = (
    <SmsProviders can={can} state={false} onEdited={providerEdited} providers={providers}
      onSave={async (key: string, input: ProviderInput) => {
        await service(`sms-providers/${key}`, input);
        // The command succeeded: a failed re-read is reported apart from it.
        await refresh();
      }}
      onBalance={(key) => service<{ balance: string }>(`sms-providers/${key}/balance`)}
      onReload={load}
      failover={failover}
      onFailover={async (input: Failover) => {
        await service("sms-failover", input);
        await refresh();
      }} />
  );

  return (
    <AdminShell title="سرویس‌دهندهٔ پیامک" support="خط فرستنده، اعتبارنامه و پیامک آزمایشی">
      <Head><title>سرویس‌دهندهٔ پیامک</title></Head>
      {permissions === null ? <p role="status">در حال بارگذاری…</p> : (
        <div className={styles.stack}>
          {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
          {can("communications:view") ? <SendingState providers={providers} /> : null}
          {tabs.length > 1 ? <Tabs items={tabs} value={tab} onChange={setTab} label="بخش‌های سرویس‌دهندهٔ پیامک" idBase="sms" /> : null}
          {tabs.length > 1 ? <TabPanel idBase="sms" id="provider" active={tab === "provider"}>{settings}</TabPanel> : settings}
          {manage && isSuperAdmin ? (
            <TabPanel idBase="sms" id="credentials" active={tab === "credentials"}>
              <MagfaCredentials onEdited={credentialsEdited} onSave={async (input: MagfaCredentialsInput) => {
                await call("/api/communications/magfa-credentials", input);
                await refresh();
              }} />
            </TabPanel>
          ) : null}
          {manage ? (
            <TabPanel idBase="sms" id="test" active={tab === "test"}>
              <SmsTestPanel
                ready={!!magfa && magfa.sendingSwitch && magfa.credentialsDelivered && !!magfa.sender}
                tests={tests}
                onEdited={testEdited}
                onSend={async (recipient) => {
                  try {
                    await service("sms-tests", { recipient });
                  } finally {
                    await refresh();
                  }
                }}
                onCheck={async (testId) => {
                  const result = await service<{ answered: boolean }>(`sms-tests/${testId}/check`, {});
                  await refresh();
                  return result;
                }} />
            </TabPanel>
          ) : null}
        </div>
      )}
    </AdminShell>
  );
}
