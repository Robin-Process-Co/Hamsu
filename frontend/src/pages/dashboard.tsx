import Head from "next/head";
import Link from "next/link";
import type { GetStaticProps } from "next";
import { useEffect, useState } from "react";
import { useRouter } from "next/router";
import { useTranslation } from "next-i18next/pages";
import { serverSideTranslations } from "next-i18next/pages/serverSideTranslations";
import { fetchSessionMe, isAuthIntegrationError } from "@/lib/auth/api";
import { clearSession, loadSession } from "@/lib/auth/session";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";

/**
 * Limited dashboard after registration/sign-in (§4.1).
 * Does not imply KYC, KYB, authority, or participation eligibility.
 */
export default function DashboardPage() {
  const { t } = useTranslation(["auth", "common", "dashboard"]);
  const router = useRouter();
  const [email, setEmail] = useState<string | null>(null);
  const [lifecycle, setLifecycle] = useState<string | null>(null);
  const [participationAllowed, setParticipationAllowed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const session = loadSession();
    if (!session) {
      void router.replace("/auth/login");
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const me = await fetchSessionMe();
        if (cancelled) return;
        setEmail(me.email);
        setLifecycle(me.registrationLifecycle);
        setParticipationAllowed(Boolean(me.participationAllowed));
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

  function onSignOut() {
    clearSession();
    void router.push("/auth/login");
  }

  return (
    <>
      <Head>
        <title>{t("dashboard:title")} · {t("common:appName")}</title>
      </Head>
      <main
        style={{
          maxWidth: 720,
          marginInline: "auto",
          paddingBlock: "2.5rem",
          paddingInline: "1.25rem",
        }}
      >
        <h1 style={{ marginBlockEnd: "0.5rem" }}>{t("dashboard:title")}</h1>
        <p style={{ color: "var(--color-text-muted, #445)", marginBlockEnd: "1.5rem" }}>
          {t("dashboard:subtitle")}
        </p>

        {loading ? <p>{t("common:loading")}</p> : null}
        {error ? (
          <Alert tone="error" title={t("common:integrationGapTitle")}>
            {error}
          </Alert>
        ) : null}

        {!loading && !error && email ? (
          <>
            <Alert tone="info" title={t("dashboard:restrictedTitle")}>
              {t("dashboard:restrictedBody")}
            </Alert>
            <dl style={{ marginBlock: "1.5rem" }}>
              <dt>{t("auth:email")}</dt>
              <dd className="ltr-isolate" style={{ marginInlineStart: 0 }}>
                {email}
              </dd>
              <dt style={{ marginBlockStart: "0.75rem" }}>{t("dashboard:lifecycle")}</dt>
              <dd style={{ marginInlineStart: 0 }}>{lifecycle}</dd>
            </dl>
            <Alert
              tone={participationAllowed ? "success" : "warning"}
              title={t("dashboard:verificationCtaTitle")}
            >
              {participationAllowed
                ? t("dashboard:verificationCompleteBody", {
                    defaultValue:
                      "Identity checks currently satisfy the participation gate. Opportunity rules and restrictions still apply.",
                  })
                : t("dashboard:verificationCtaBody")}
            </Alert>
            <div
              style={{
                marginBlockStart: "1.5rem",
                display: "flex",
                flexWrap: "wrap",
                gap: "0.75rem",
                alignItems: "center",
              }}
            >
              <Link href="/verification">{t("dashboard:openVerification")}</Link>
              <Button type="button" variant="secondary" onClick={onSignOut}>
                {t("dashboard:signOut")}
              </Button>
              <Link href="/auth/login">{t("auth:goLogin")}</Link>
            </div>
          </>
        ) : null}
      </main>
    </>
  );
}

export const getStaticProps: GetStaticProps = async ({ locale }) => ({
  props: {
    ...(await serverSideTranslations(locale ?? "fa", ["common", "auth", "dashboard"])),
  },
});
