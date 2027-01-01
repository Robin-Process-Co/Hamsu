import { useTranslation } from "next-i18next/pages";
import type { SessionMeResponse } from "@/lib/auth/api";
import type { WorkspaceInfo } from "@/lib/navigation/workspace";
import { DashboardSection } from "./DashboardSection";
import { isKnownLifecycle, testAccountState } from "./dashboardModel";
import styles from "./dashboard.module.css";

/** Account facts from `session/me`. The email is an identifier here, not a display name. */
export function AccountSummary({ me, workspace }: { me: SessionMeResponse; workspace: WorkspaceInfo }) {
  const { t } = useTranslation(["dashboard", "navigation"]);
  const lifecycle = isKnownLifecycle(me.registrationLifecycle)
    ? t(`dashboard:lifecycleValue.${me.registrationLifecycle}`)
    : me.registrationLifecycle;
  const test = testAccountState(me);
  return (
    <DashboardSection id="account" title={t("dashboard:accountTitle")}>
      <dl className={styles.facts}>
        <div>
          <dt>{t("dashboard:accountEmail")}</dt>
          <dd><bdi className={styles.ltr} dir="ltr">{me.email}</bdi></dd>
        </div>
        <div>
          <dt>{t("dashboard:accountType")}</dt>
          <dd>{t(`dashboard:category.${me.accountCategory}`, { defaultValue: me.accountCategory })}</dd>
        </div>
        <div>
          <dt>{t("dashboard:accountContext")}</dt>
          <dd>{workspace.organizationName ? <bdi>{workspace.organizationName}</bdi> : t(`navigation:workspace.${workspace.kind}`)}</dd>
        </div>
        <div>
          <dt>{t("dashboard:accountStatus")}</dt>
          <dd>{lifecycle}</dd>
        </div>
        {test ? (
          <div>
            <dt>{t("dashboard:testAccount.label")}</dt>
            <dd>{t(`dashboard:testAccount.${test}`)}</dd>
          </div>
        ) : null}
        <div>
          <dt>{t("dashboard:accountMobile")}</dt>
          <dd>
            {me.mobile.recorded && me.mobile.e164Masked ? (
              <bdi className={styles.ltr} dir="ltr">{me.mobile.e164Masked}</bdi>
            ) : (
              t("dashboard:mobileNotRecorded")
            )}
          </dd>
        </div>
      </dl>
    </DashboardSection>
  );
}
