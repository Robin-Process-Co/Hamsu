import Link from "next/link";
import { useTranslation } from "next-i18next/pages";
import { IconArrowForward, IconCalendar } from "@/components/icons/MaterialIcon";
import { statusTone, type Journey } from "@/components/verification/journeyModel";
import { JourneyProgress } from "@/components/verification/JourneyParts";
import { StatusBadge } from "./StatusBadge";
import type { PrimaryAction, RestrictionNotice, Tone } from "./dashboardModel";
import styles from "./dashboard.module.css";

/** One authorized account fact shown once verification no longer needs the panel. */
export type BannerFact = { id: string; label: string; value: string; ltr?: boolean };

type WelcomeBannerProps = {
  dateLabel: string | null;
  /** Authorized display name from an approved contract. Never derived from the email. */
  displayName: string | null;
  contextLabel: string | null;
  journey: Journey;
  /** Server-sourced restriction. It takes the panel over: it outranks verification progress. */
  restriction: RestrictionNotice | null;
  /** Operational next action from an approved source; replaces the verification action. */
  operationalAction: PrimaryAction | null;
  /** Shown instead of progress once the verification case is approved. */
  facts: BannerFact[];
};

type Panel = {
  tone: Tone;
  badge: string;
  title: string;
  body: string;
  showProgress: boolean;
  action: PrimaryAction | null;
  /** A quiet link when there is no primary action, so the panel never dead-ends. */
  secondary: PrimaryAction | null;
};

/**
 * Welcome banner with a functional status panel (D-137 §5, TASK 13 owner feedback).
 *
 * The greeting side carries the date and account context; the panel states the one current
 * situation, with one primary action at most. Detailed steps stay in `AccountReadiness` below,
 * so the panel never repeats them. No decorative illustration.
 */
export function WelcomeBanner(props: WelcomeBannerProps) {
  const { t } = useTranslation(["dashboard", "verification"]);
  const { dateLabel, displayName, contextLabel, journey } = props;
  const panel = panelFor(props, t);
  return (
    <section className={styles.banner} aria-labelledby="welcome-title">
      <div className={styles.bannerCopy}>
        <p className={styles.bannerDate}>
          <IconCalendar decorative />
          <span>{dateLabel ?? t("dashboard:datePending")}</span>
        </p>
        <h2 id="welcome-title" className={styles.bannerTitle}>
          {displayName ? t("dashboard:welcomeNamed", { name: displayName }) : t("dashboard:welcome")}
        </h2>
        {contextLabel ? <p className={styles.bannerContext}>{contextLabel}</p> : null}
      </div>
      <div className={styles.bannerPanel} aria-labelledby="banner-status-title">
        <StatusBadge tone={panel.tone} label={panel.badge} inverse />
        <h3 id="banner-status-title" className={styles.bannerPanelTitle}>{panel.title}</h3>
        <p className={styles.bannerPanelBody}>{panel.body}</p>
        {panel.showProgress ? <JourneyProgress steps={journey.steps} inverse /> : null}
        {!panel.showProgress && props.facts.length > 0 && !props.restriction ? (
          <dl className={styles.bannerFacts}>
            {props.facts.map((fact) => (
              <div key={fact.id}>
                <dt>{fact.label}</dt>
                <dd>{fact.ltr ? <bdi dir="ltr">{fact.value}</bdi> : fact.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        {panel.action ? (
          <Link className={styles.bannerAction} href={panel.action.href}>
            <span>{panel.action.label}</span>
            <IconArrowForward decorative className="hamsu-directional" />
          </Link>
        ) : panel.secondary ? (
          <Link className={styles.bannerSecondary} href={panel.secondary.href}>
            {panel.secondary.label}
          </Link>
        ) : null}
      </div>
    </section>
  );
}

type Translate = ReturnType<typeof useTranslation>["t"];

function panelFor(props: WelcomeBannerProps, t: Translate): Panel {
  const { journey, restriction, operationalAction } = props;
  if (restriction) {
    const reasons = restriction.codes.length > 0 ? restriction.codes : (["administrative"] as const);
    const remedy = restriction.remedy?.href ? { label: restriction.remedy.label, href: restriction.remedy.href } : null;
    return {
      tone: "warning",
      badge: t("dashboard:banner.restricted.label"),
      title: t("dashboard:restriction.title"),
      body: [...reasons.map((code) => t(`dashboard:restriction.${code}`)), t("dashboard:restriction.retained")].join(" "),
      showProgress: false,
      action: remedy,
      secondary: null,
    };
  }
  const status = journey.status;
  const label = t(`verification:journey.status.${status}.label`);
  if (status === "approved") {
    return {
      tone: "success",
      badge: label,
      title: t(operationalAction ? "dashboard:banner.operational.title" : "dashboard:banner.approved.title"),
      body: t(operationalAction ? "dashboard:banner.operational.body" : "dashboard:banner.approved.body"),
      showProgress: false,
      action: operationalAction,
      secondary: operationalAction ? null : { label: t("dashboard:viewDetails"), href: "/verification" },
    };
  }
  const correctionBlocked = status === "correction_required" && !journey.primaryAction;
  const verificationAction = journey.primaryAction
    ? { label: t(`verification:journey.action.${journey.primaryAction}`), href: "/verification" }
    : null;
  return {
    tone: statusTone(status),
    badge: label,
    title: t(`verification:journey.status.${status}.title`),
    body: correctionBlocked
      ? t("verification:journey.status.correction_required.unavailable")
      : t(`verification:journey.status.${status}.body`),
    showProgress: status !== "unsupported",
    action: verificationAction,
    secondary: !verificationAction && status !== "unsupported" ? { label: t("dashboard:viewDetails"), href: "/verification" } : null,
  };
}
