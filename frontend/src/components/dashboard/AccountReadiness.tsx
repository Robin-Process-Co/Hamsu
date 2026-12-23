import Link from "next/link";
import { useTranslation } from "next-i18next/pages";
import { IconChevronForward } from "@/components/icons/MaterialIcon";
import { useUiLocale } from "@/lib/i18n/useUiLocale";
import { formatCount, statusTone, type Journey } from "@/components/verification/journeyModel";
import { JourneyProgress, JourneyStepper } from "@/components/verification/JourneyParts";
import { DashboardSection } from "./DashboardSection";
import { StatusBadge } from "./StatusBadge";
import { outstandingCount } from "./dashboardModel";
import styles from "./dashboard.module.css";

/**
 * Verification readiness from the real journey model: factual step counts (no percentages),
 * outstanding steps kept apart from steps actionable now, a service outage kept apart from a
 * rejection, and a quiet compact form once the account case is approved.
 */
export function AccountReadiness({
  journey,
  compact = false,
  detailOnly = false,
}: {
  journey: Journey;
  compact?: boolean;
  /** The welcome banner already states the status, title and explanation; show only the detail. */
  detailOnly?: boolean;
}) {
  const { t } = useTranslation(["dashboard", "verification"]);
  const locale = useUiLocale();
  const tone = statusTone(journey.status);
  const outstanding = outstandingCount(journey.steps);
  const actionable = journey.steps.filter((s) => s.actionable).length;
  const reasons = Array.from(
    new Set(journey.steps.filter((s) => s.state === "correction_required" && s.correctionReason).map((s) => s.correctionReason as string)),
  );
  const correctionBlocked = journey.status === "correction_required" && !journey.primaryAction;
  const statusBody = correctionBlocked
    ? t("verification:journey.status.correction_required.unavailable")
    : t(`verification:journey.status.${journey.status}.body`);

  return (
    <DashboardSection
      id="readiness"
      title={t("dashboard:readiness.title")}
      description={compact ? undefined : t(`dashboard:journeyIntro.${journey.category}`, { defaultValue: t("dashboard:journeyIntro.default") })}
      className={compact ? styles.readinessCompact : styles.readiness}
      action={
        journey.status !== "unsupported" ? (
          <Link className={styles.textLink} href="/verification">
            <span>{t("dashboard:viewDetails")}</span>
            <IconChevronForward decorative />
          </Link>
        ) : null
      }
    >
      <div className={styles.readinessHead}>
        {!detailOnly ? (
          <>
            <StatusBadge tone={tone} label={t(`verification:journey.status.${journey.status}.label`)} />
            <h3 className={styles.readinessTitle}>{t(`verification:journey.status.${journey.status}.title`)}</h3>
            {!compact ? <p className={styles.muted}>{statusBody}</p> : null}
          </>
        ) : null}
        {reasons.map((reason) => (
          <p key={reason} className={styles.reviewerNote}>
            <strong>{t("verification:case.correctionReason")}:</strong> <bdi>{reason}</bdi>
          </p>
        ))}
      </div>
      {journey.status !== "unsupported" ? (
        <>
          {!detailOnly ? <JourneyProgress steps={journey.steps} /> : null}
          {!compact ? (
            <dl className={styles.readinessCounts}>
              <div>
                <dt>{t("dashboard:readiness.outstanding")}</dt>
                <dd>{formatCount(outstanding, locale)}</dd>
              </div>
              <div>
                <dt>{t("dashboard:readiness.actionableNow")}</dt>
                <dd>{formatCount(actionable, locale)}</dd>
              </div>
            </dl>
          ) : null}
        </>
      ) : (
        <p className={styles.muted}>{t(`dashboard:journeyIntro.default`)}</p>
      )}
      {!compact && journey.status !== "unsupported" ? (
        <JourneyStepper steps={journey.steps} currentId={journey.currentStepId} showPreparation labelledBy="readiness-title" />
      ) : null}
    </DashboardSection>
  );
}
