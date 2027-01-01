import Link from "next/link";
import { useTranslation } from "next-i18next/pages";
import { PARTICIPATION_REASONS, participationReasons } from "@/lib/market/rules";
import styles from "./market.module.css";

/** Why this account cannot take part, with a way to the page where it can act. The server decides again at every offer. */
export function ParticipationRefusal({ codes }: { codes: readonly string[] | undefined }) {
  const { t } = useTranslation("market");
  return (
    <>
      <p className={styles.refusal}>{t("market:errors.PARTICIPATION_NOT_ALLOWED")}</p>
      <ul className={styles.reasons}>
        {participationReasons(codes).map((code) => {
          const to = PARTICIPATION_REASONS[code];
          return (
            <li key={code}>
              {t(`market:eligibility.reason.${code}`)}
              {to ? <>{" "}<Link href={to}>{t(`market:eligibility.goTo.${to.split("/").pop()}`)}</Link></> : null}
            </li>
          );
        })}
      </ul>
    </>
  );
}
