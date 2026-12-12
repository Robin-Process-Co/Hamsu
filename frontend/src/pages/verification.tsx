import Head from "next/head";
import Link from "next/link";
import type { GetStaticProps } from "next";
import { useEffect, useState } from "react";
import { useRouter } from "next/router";
import { useTranslation } from "next-i18next/pages";
import { serverSideTranslations } from "next-i18next/pages/serverSideTranslations";
import {
  fetchSessionMe,
  isAuthIntegrationError,
  startMobileOwnershipMatch,
  type SessionMeResponse,
} from "@/lib/auth/api";
import { clearSession, loadSession } from "@/lib/auth/session";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";

/**
 * Post-registration verification handoff (RA9 / §8–§9 / §11).
 * Does not invent Finnotech or SMS provider success.
 */
export default function VerificationPage() {
  const { t } = useTranslation(["verification", "common", "dashboard"]);
  const router = useRouter();
  const [me, setMe] = useState<SessionMeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!loadSession()) {
      void router.replace("/auth/login");
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const status = await fetchSessionMe();
        if (!cancelled) setMe(status);
      } catch (err) {
        if (cancelled) return;
        clearSession();
        if (isAuthIntegrationError(err) && err.code === "UNAUTHORIZED") {
          void router.replace("/auth/login");
          return;
        }
        setError(t("common:serviceUnavailable"));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router, t]);

  async function onStartOwnershipMatch() {
    setActionMessage(null);
    setBusy(true);
    try {
      await startMobileOwnershipMatch();
    } catch (err) {
      if (isAuthIntegrationError(err)) {
        setActionMessage(err.message || t("verification:providerUnavailable"));
      } else {
        setActionMessage(t("verification:providerUnavailable"));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Head>
        <title>{t("verification:title")} · {t("common:appName")}</title>
      </Head>
      <main
        style={{
          maxWidth: 720,
          marginInline: "auto",
          paddingBlock: "2.5rem",
          paddingInline: "1.25rem",
        }}
      >
        <h1 style={{ marginBlockEnd: "0.5rem" }}>{t("verification:title")}</h1>
        <p style={{ marginBlockEnd: "1.25rem" }}>{t("verification:subtitle")}</p>
        <p>
          <Link href="/dashboard">{t("verification:backDashboard")}</Link>
        </p>

        {loading ? <p>{t("common:loading")}</p> : null}
        {error ? (
          <Alert tone="error" title={t("common:integrationGapTitle")}>
            {error}
          </Alert>
        ) : null}

        {me ? (
          <>
            <Alert tone="info" title={t("verification:statusTitle")}>
              {t("verification:statusBody")}
            </Alert>
            <dl style={{ marginBlock: "1.25rem" }}>
              <dt>{t("verification:category")}</dt>
              <dd style={{ marginInlineStart: 0 }}>{me.accountCategory}</dd>
              <dt style={{ marginBlockStart: "0.75rem" }}>{t("verification:mobileRecorded")}</dt>
              <dd style={{ marginInlineStart: 0 }}>
                {me.mobile.recorded
                  ? `${me.mobile.e164Masked ?? ""} · ${me.mobile.ownershipMatchStatus}`
                  : t("verification:mobileNotRecorded")}
              </dd>
              <dt style={{ marginBlockStart: "0.75rem" }}>{t("verification:accessVerified")}</dt>
              <dd style={{ marginInlineStart: 0 }}>
                {me.mobile.accessVerified
                  ? t("verification:yes")
                  : t("verification:no")}
              </dd>
              <dt style={{ marginBlockStart: "0.75rem" }}>{t("verification:nextSteps")}</dt>
              <dd style={{ marginInlineStart: 0 }}>
                <ul>
                  {me.nextSteps.map((step) => (
                    <li key={step}>{t(`verification:step.${step}`, { defaultValue: step })}</li>
                  ))}
                </ul>
              </dd>
            </dl>

            {me.accountCategory === "iranian_individual" ? (
              <>
                <Button
                  type="button"
                  block
                  loading={busy}
                  onClick={onStartOwnershipMatch}
                  disabled={!me.mobile.recorded}
                >
                  {t("verification:startOwnershipMatch")}
                </Button>
                <p style={{ fontSize: "0.9rem", marginBlockStart: "0.75rem" }}>
                  {t("verification:iranianSequenceNote")}
                </p>
              </>
            ) : null}

            {me.accountCategory === "non_iranian_individual" ? (
              <Alert tone="warning" title={t("verification:nonIranianTitle")}>
                {t("verification:nonIranianBody")}
              </Alert>
            ) : null}

            {me.accountCategory === "legal_entity_operator" ? (
              <Alert tone="warning" title={t("verification:legalTitle")}>
                {t("verification:legalBody")}
              </Alert>
            ) : null}

            {actionMessage ? (
              <Alert tone="warning" title={t("verification:providerUnavailableTitle")}>
                {actionMessage}
              </Alert>
            ) : null}
          </>
        ) : null}
      </main>
    </>
  );
}

export const getStaticProps: GetStaticProps = async ({ locale }) => ({
  props: {
    ...(await serverSideTranslations(locale ?? "fa", [
      "common",
      "dashboard",
      "verification",
    ])),
  },
});
