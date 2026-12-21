import Link from "next/link";
import { useRouter } from "next/router";
import { useEffect, useState } from "react";
import { useTranslation } from "next-i18next/pages";
import type { SessionMeResponse } from "@/lib/auth/api";
import { useSessionMe } from "@/lib/auth/useSessionMe";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { IconArrowForward, IconCheck, IconInfo, IconSchedule, IconWarning, IconError } from "@/components/icons/MaterialIcon";
import { buildJourney, statusTone, type Journey } from "@/components/verification/journeyModel";
import { JourneyProgress, JourneyStepper } from "@/components/verification/JourneyParts";
import { DashboardSection } from "./DashboardSection";
import { formatWorkspaceDate, isKnownLifecycle } from "./dashboardModel";
import styles from "./dashboard.module.css";

const STATUS_ICON = {
  success: IconCheck,
  info: IconSchedule,
  warning: IconWarning,
  error: IconError,
  neutral: IconInfo,
} as const;

/**
 * Signed-in Main PWA dashboard (D-137, main-menu.md §§4–5).
 *
 * Verification-first: the account's real verification situation and one next action sit
 * above the fold. Only sections with an approved data source render; commercial modules
 * join through `DashboardSection` once their contracts exist. Data: `GET /session/me`.
 */
export function DashboardHome() {
  const { t } = useTranslation(["dashboard", "verification", "common"]);
  const router = useRouter();
  const session = useSessionMe();
  const [dateLabel, setDateLabel] = useState<string | null>(null);

  useEffect(() => {
    setDateLabel(formatWorkspaceDate(router.locale ?? "fa", new Date()));
  }, [router.locale]);

  if (session.loading) {
    return (
      <div className={styles.page} aria-busy="true">
        <p className="visually-hidden" role="status">{t("common:loading")}</p>
        <div className={`${styles.skeleton} ${styles.skeletonHero}`} />
        <div className={styles.grid}>
          <div className={`${styles.skeleton} ${styles.skeletonCard}`} />
          <div className={`${styles.skeleton} ${styles.skeletonCard}`} />
        </div>
      </div>
    );
  }

  if (!session.me) {
    return (
      <div className={styles.page}>
        <section className={styles.stateCard} role="alert" aria-labelledby="dashboard-unavailable">
          <span className={styles.stateIcon} aria-hidden="true"><IconWarning /></span>
          <h2 id="dashboard-unavailable" className={styles.sectionTitle}>
            {session.offline ? t("dashboard:offlineTitle") : t("dashboard:errorTitle")}
          </h2>
          <p className={styles.muted}>{session.offline ? t("dashboard:offlineBody") : t("dashboard:errorBody")}</p>
          <Button type="button" variant="secondary" loading={session.refreshing} onClick={() => void session.reload()}>
            {t("common:tryAgain")}
          </Button>
        </section>
      </div>
    );
  }

  return (
    <DashboardView
      me={session.me}
      dateLabel={dateLabel}
      stale={session.stale}
      refreshing={session.refreshing}
      onRetry={() => void session.reload()}
    />
  );
}

type DashboardViewProps = {
  me: SessionMeResponse;
  dateLabel: string | null;
  stale: boolean;
  refreshing: boolean;
  onRetry: () => void;
};

/** Pure composition of the dashboard for one `session/me` answer. */
export function DashboardView({ me, dateLabel, stale, refreshing, onRetry }: DashboardViewProps) {
  const { t } = useTranslation(["dashboard", "verification", "common"]);
  const journey = buildJourney(me);
  return (
    <div className={styles.page}>
      {stale ? (
        <Alert tone="warning" title={t("dashboard:staleTitle")}>
          <p>{t("dashboard:staleBody")}</p>
          <Button type="button" variant="tertiary" loading={refreshing} onClick={onRetry}>
            {t("common:tryAgain")}
          </Button>
        </Alert>
      ) : null}
      <VerificationHero me={me} journey={journey} dateLabel={dateLabel} />
      <div className={styles.grid}>
        <DashboardSection
          id="journey"
          title={t("dashboard:journeyTitle")}
          description={t(`dashboard:journeyIntro.${journey.category}`, { defaultValue: t("dashboard:journeyIntro.default") })}
          className={styles.journeySection}
        >
          <JourneyStepper steps={journey.steps} currentId={journey.currentStepId} showPreparation labelledBy="journey-title" />
        </DashboardSection>
        <div className={styles.aside}>
          <AccountSection me={me} />
          <DashboardSection id="guidance" title={t("dashboard:guidanceTitle")}>
            <ul className={styles.guidance}>
              {["progress", "review", "participation", "support"].map((key) => (
                <li key={key}>
                  <IconInfo decorative />
                  <span>{t(`dashboard:guidance.${key}`)}</span>
                </li>
              ))}
            </ul>
          </DashboardSection>
        </div>
      </div>
    </div>
  );
}

function VerificationHero({ me, journey, dateLabel }: { me: SessionMeResponse; journey: Journey; dateLabel: string | null }) {
  const { t } = useTranslation(["dashboard", "verification"]);
  const tone = statusTone(journey.status);
  const StatusIcon = STATUS_ICON[tone];
  const corrections = journey.steps.filter((s) => s.correctionReason && s.state === "correction_required");
  const reasons = Array.from(new Set(corrections.map((s) => s.correctionReason as string)));
  const correctionBlocked = journey.status === "correction_required" && !journey.primaryAction;
  return (
    <section className={styles.hero} aria-labelledby="welcome-title">
      <div className={styles.heroIntro}>
        <p className={styles.date}>{dateLabel ?? t("dashboard:datePending")}</p>
        <h2 id="welcome-title" className={styles.greeting}>{t("dashboard:welcome")}</h2>
        <p className={styles.context}>
          {t(`dashboard:category.${me.accountCategory}`, { defaultValue: me.accountCategory })}
        </p>
      </div>
      <div className={styles.heroStatus}>
        <span className={`${styles.statusPill} ${styles[`pill_${tone}`]}`}>
          <StatusIcon decorative />
          {t(`verification:journey.status.${journey.status}.label`)}
        </span>
        <h3 className={styles.statusTitle}>{t(`verification:journey.status.${journey.status}.title`)}</h3>
        <p className={styles.statusBody}>
          {correctionBlocked
            ? t("verification:journey.status.correction_required.unavailable")
            : t(`verification:journey.status.${journey.status}.body`)}
        </p>
        {reasons.map((reason) => (
          <p key={reason} className={styles.reviewerNote}>
            <strong>{t("verification:case.correctionReason")}:</strong> <bdi>{reason}</bdi>
          </p>
        ))}
        {journey.status !== "unsupported" ? <JourneyProgress steps={journey.steps} inverse /> : null}
        <div className={styles.heroActions}>
          {journey.primaryAction ? (
            <Link className={styles.primaryLink} href="/verification">
              <span>{t(`verification:journey.action.${journey.primaryAction}`)}</span>
              <IconArrowForward decorative className={styles.directional} />
            </Link>
          ) : journey.status !== "unsupported" ? (
            <Link className={styles.secondaryLink} href="/verification">
              {t("dashboard:viewDetails")}
            </Link>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function AccountSection({ me }: { me: SessionMeResponse }) {
  const { t } = useTranslation(["dashboard", "verification"]);
  const lifecycle = isKnownLifecycle(me.registrationLifecycle)
    ? t(`dashboard:lifecycleValue.${me.registrationLifecycle}`)
    : me.registrationLifecycle;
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
          <dt>{t("dashboard:accountStatus")}</dt>
          <dd>{lifecycle}</dd>
        </div>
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
