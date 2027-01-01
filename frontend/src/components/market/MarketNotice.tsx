import Link from "next/link";
import { useTranslation } from "next-i18next/pages";
import { Alert } from "@/components/ui/Alert";
import { useSessionMe } from "@/lib/auth/useSessionMe";
import { MARKET_COMMANDS_ENABLED, participationActivated } from "@/lib/market/flag";

/** What every marketplace page says first: that it is for viewing only, or that it is a test environment. */
export function MarketNotice() {
  const { t } = useTranslation(["market"]);
  const { me } = useSessionMe();
  if (!MARKET_COMMANDS_ENABLED) {
    return (
      <Alert tone="info" title={t("market:readOnly.title")}>
        {t("market:readOnly.body")}{" "}
        <Link href="/verification">{t("market:readOnly.verification")}</Link>
      </Alert>
    );
  }
  return participationActivated(me)
    ? <Alert tone="info" title={t("market:testAccount")}>{t("market:testEnvironment")}</Alert>
    : <Alert tone="warning" title={t("market:testNotActive.title")}>{t("market:testNotActive.body")}{" "}{t("market:testEnvironment")}</Alert>;
}
