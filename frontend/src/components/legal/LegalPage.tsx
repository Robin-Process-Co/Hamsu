import Head from "next/head";
import { useRouter } from "next/router";
import { useTranslation } from "next-i18next/pages";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { NotFoundNotice } from "@/components/shell/NotFoundNotice";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import type { LegalKind } from "@/lib/legal/documents";
import { useLegalDocuments } from "@/lib/legal/useLegalDocuments";
import { LegalText } from "./LegalText";

/** The published text, or the notice of a page that does not exist while there is none. A consent text may name the privacy policy before the terms are published. */
export function LegalPage({ kind }: { kind: LegalKind }) {
  const { t } = useTranslation("common");
  const { locale } = useRouter();
  const { documents, state, reload } = useLegalDocuments();
  const document = documents[kind];
  if (document) return <LegalText kind={kind} document={document} locale={locale === "en" ? "en" : "fa"} />;
  return (
    <>
      <Head>
        <meta key="robots" name="robots" content="noindex" />
      </Head>
      {state === "ready" ? <NotFoundNotice /> : (
        <AuthLayout title={t(`common:legal.${kind}`)}>
          {state === "loading" ? <p role="status">{t("common:loading")}</p> : (
            <Alert tone="error">
              {t("common:legal.failed")}{" "}
              <Button type="button" variant="tertiary" onClick={reload}>{t("common:tryAgain")}</Button>
            </Alert>
          )}
        </AuthLayout>
      )}
    </>
  );
}
