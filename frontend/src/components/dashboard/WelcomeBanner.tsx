import Link from "next/link";
import { useTranslation } from "next-i18next/pages";
import { IconArrowForward, IconCalendar } from "@/components/icons/MaterialIcon";
import { RefineryIllustration } from "./RefineryIllustration";
import { StatusBadge } from "./StatusBadge";
import type { PrimaryAction, Tone } from "./dashboardModel";
import styles from "./dashboard.module.css";

type WelcomeBannerProps = {
  dateLabel: string | null;
  /** Authorized display name from an approved contract. Never derived from the email. */
  displayName: string | null;
  contextLabel: string | null;
  status: { tone: Tone; label: string } | null;
  primaryAction: PrimaryAction | null;
};

/** Compact greeting with date, account context, verification status and at most one primary action. */
export function WelcomeBanner({ dateLabel, displayName, contextLabel, status, primaryAction }: WelcomeBannerProps) {
  const { t } = useTranslation(["dashboard"]);
  return (
    <section className={styles.banner} aria-labelledby="welcome-title">
      <RefineryIllustration className={styles.bannerArt} />
      <div className={styles.bannerCopy}>
        <p className={styles.bannerDate}>
          <IconCalendar decorative />
          <span>{dateLabel ?? t("dashboard:datePending")}</span>
        </p>
        <h2 id="welcome-title" className={styles.bannerTitle}>
          {displayName ? t("dashboard:welcomeNamed", { name: displayName }) : t("dashboard:welcome")}
        </h2>
        <div className={styles.bannerMeta}>
          {contextLabel ? <span className={styles.bannerContext}>{contextLabel}</span> : null}
          {status ? <StatusBadge tone={status.tone} label={status.label} inverse /> : null}
        </div>
        {primaryAction ? (
          <Link className={styles.bannerAction} href={primaryAction.href}>
            <span>{primaryAction.label}</span>
            <IconArrowForward decorative className="hamsu-directional" />
          </Link>
        ) : null}
      </div>
    </section>
  );
}
