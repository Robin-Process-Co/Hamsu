import Link from "next/link";
import { useRouter } from "next/router";
import { useEffect, useState } from "react";
import { useTranslation } from "next-i18next/pages";
import { Alert } from "@/components/ui/Alert";
import { fetchLegalAcceptance } from "@/lib/auth/api";
import styles from "./shell.module.css";

const PAGE = "/account/legal";

/**
 * Asks for the texts that this account still has to accept (OD-126). It covers no page: reading, support and existing
 * obligations stay open, and the server alone refuses new activity. If it cannot be read, nothing is claimed here.
 */
export function LegalDueNotice({ accountId }: { accountId: string | null }) {
  const { t } = useTranslation("common");
  const { pathname } = useRouter();
  const [due, setDue] = useState(false);
  useEffect(() => {
    if (!accountId || pathname === PAGE) return;
    let current = true;
    fetchLegalAcceptance()
      .then((answer) => { if (current) setDue(answer.due.length > 0); })
      .catch(() => undefined);
    return () => { current = false; setDue(false); };
  }, [accountId, pathname]);
  if (!due) return null;
  return (
    <div className={styles.dueNotice}>
      <Alert tone="warning" title={t("common:legal.dueTitle")}>
        {t("common:legal.dueBody")}{" "}
        <Link href={PAGE}>{t("common:legal.dueLink")}</Link>
      </Alert>
    </div>
  );
}
