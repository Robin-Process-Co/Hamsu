import Head from "next/head";
import { useRouter } from "next/router";
import { useCallback, useEffect, useState } from "react";
import { AdminShell } from "../../components/AdminShell";
import { SmsProviders, type ProviderInput, type SmsProvider } from "../../components/communications/sms-providers";
import { MagfaCredentials, SmsTestPanel, type MagfaCredentialsInput, type SmsTest } from "../../components/communications/sms-test";
import { StatusBanner } from "../../components/ui/StatusBanner";
import styles from "../../components/communications/comms.module.css";
import { communicationsCall as call, communicationsService as service } from "../../lib/communications-client";

export default function SmsProvidersPage() {
  const router = useRouter();
  const [permissions, setPermissions] = useState<string[] | null>(null);
  const [providers, setProviders] = useState<SmsProvider[]>([]);
  const [tests, setTests] = useState<SmsTest[]>([]);
  const [isSuperAdmin, setSuperAdmin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const can = (key: string) => !!permissions?.includes(key);

  const load = useCallback(async () => {
    const [p, t] = await Promise.all([
      service<{ providers: SmsProvider[] }>("sms-providers"),
      service<{ tests: SmsTest[] }>("sms-tests"),
    ]);
    setProviders(p.providers);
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
      if (!res.ok) return void router.replace("/login");
      const me = await res.json();
      if (me.state !== "active") {
        return void router.replace(me.state === "setup_password" ? "/setup/password" : "/setup/totp");
      }
      const granted = Array.isArray(me.permissions) ? (me.permissions as string[]) : [];
      setSuperAdmin(me.isSuperAdmin === true);
      setPermissions(granted);
      if (granted.includes("communications:view")) await refresh();
    })();
  }, [router, refresh]);

  const manage = can("communications:channels_manage");
  const magfa = providers.find((p) => p.key === "magfa");

  return (
    <AdminShell title="سرویس‌دهندهٔ پیامک" support="خط فرستنده، اعتبارنامه و پیامک آزمایشی">
      <Head><title>سرویس‌دهندهٔ پیامک</title></Head>
      {permissions === null ? <p role="status">در حال بارگذاری…</p> : (
        <div className={styles.stack}>
          {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
          <SmsProviders can={can} providers={providers}
            onSave={async (key: string, input: ProviderInput) => {
              await service(`sms-providers/${key}`, input);
              // The command succeeded: a failed re-read is reported apart from it.
              await refresh();
            }}
            onBalance={(key) => service<{ balance: string }>(`sms-providers/${key}/balance`)}
            onReload={load} />
          {manage && isSuperAdmin ? (
            <MagfaCredentials onSave={async (input: MagfaCredentialsInput) => {
              await call("/api/communications/magfa-credentials", input);
              await refresh();
            }} />
          ) : null}
          {manage ? (
            <>
              <SmsTestPanel
                ready={!!magfa && magfa.sendingSwitch && magfa.credentialsDelivered && !!magfa.sender}
                tests={tests}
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
            </>
          ) : null}
        </div>
      )}
    </AdminShell>
  );
}
