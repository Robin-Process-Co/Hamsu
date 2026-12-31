import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import type { GetStaticProps } from "next";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "next-i18next/pages";
import { serverSideTranslations } from "next-i18next/pages/serverSideTranslations";
import { AuthenticatedAppShell } from "@/components/shell/AuthenticatedAppShell";
import { SessionList } from "@/components/account/SessionList";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import {
  fetchAccountSessions,
  fetchBrowserSession,
  isAuthIntegrationError,
  revokeAccountSession,
  revokeOtherAccountSessions,
  type AccountSession,
} from "@/lib/auth/api";
import { signInPath } from "@/lib/auth/sessionHold";
import styles from "@/components/account/account.module.css";

type Status = { tone: "success" | "error"; text: string } | null;

/**
 * Account security: live sessions and their revocation (§14.1, M09 security). Every fact comes
 * from the server; after each change the list is read again rather than edited locally.
 */
export default function AccountSecurityPage() {
  const { t, i18n } = useTranslation(["account", "common"]);
  const router = useRouter();
  const [sessions, setSessions] = useState<AccountSession[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [pendingHandle, setPendingHandle] = useState<string | null>(null);
  const [pendingOthers, setPendingOthers] = useState(false);
  const [status, setStatus] = useState<Status>(null);

  const toLogin = useCallback(() => void router.replace(signInPath()), [router]);

  const load = useCallback(async () => {
    setLoadFailed(false);
    try {
      setSessions(await fetchAccountSessions());
    } catch (err) {
      if (isAuthIntegrationError(err) && err.code === "UNAUTHORIZED") return toLogin();
      setLoadFailed(true);
    }
  }, [toLogin]);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(action: (csrf: string) => Promise<string>) {
    setStatus(null);
    try {
      const { csrfToken } = await fetchBrowserSession();
      setStatus({ tone: "success", text: await action(csrfToken) });
    } catch (err) {
      if (isAuthIntegrationError(err) && err.code === "UNAUTHORIZED") return toLogin();
      setStatus({ tone: "error", text: t("account:sessions.failed") });
    }
    await load();
  }

  async function onRevoke(handle: string) {
    if (pendingHandle || pendingOthers) return;
    setPendingHandle(handle);
    await run(async (csrf) => {
      await revokeAccountSession(handle, csrf);
      return t("account:sessions.revoked");
    });
    setPendingHandle(null);
  }

  async function onRevokeOthers() {
    if (pendingHandle || pendingOthers) return;
    setPendingOthers(true);
    await run(async (csrf) => t("account:sessions.revokedOthers", { count: await revokeOtherAccountSessions(csrf) }));
    setPendingOthers(false);
  }

  return (
    <>
      <Head>
        <title>{`${t("account:security.title")} · ${t("common:appName")}`}</title>
      </Head>
      <AuthenticatedAppShell title={t("account:security.title")}>
        <main className={styles.page}>
          {status ? <Alert tone={status.tone}>{status.text}</Alert> : null}
          {loadFailed ? (
            <Alert tone="error">
              {t("account:sessions.loadFailed")}{" "}
              <Button type="button" variant="tertiary" onClick={() => void load()}>
                {t("account:sessions.retry")}
              </Button>
            </Alert>
          ) : sessions === null ? (
            <p className={styles.muted} role="status">
              {t("account:sessions.loading")}
            </p>
          ) : (
            <SessionList
              sessions={sessions}
              locale={i18n.language}
              pendingHandle={pendingHandle}
              pendingOthers={pendingOthers}
              onRevoke={(h) => void onRevoke(h)}
              onRevokeOthers={() => void onRevokeOthers()}
            />
          )}
          <Link className={styles.nextLink} href="/account/legal">{t("account:legal.title")}</Link>
        </main>
      </AuthenticatedAppShell>
    </>
  );
}

export const getStaticProps: GetStaticProps = async ({ locale }) => ({
  props: {
    ...(await serverSideTranslations(locale ?? "fa", ["common", "dashboard", "account", "navigation"])),
  },
});
