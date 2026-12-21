import { useTranslation } from "next-i18next/pages";
import type { SessionMeResponse } from "@/lib/auth/api";
import { canView, isReadOnly, type AccessSnapshot } from "@/lib/access/capabilities";
import type { WorkspaceInfo } from "@/lib/navigation/workspace";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { IconInfo } from "@/components/icons/MaterialIcon";
import { buildJourney, statusTone, type Journey } from "@/components/verification/journeyModel";
import { AccountReadiness } from "./AccountReadiness";
import { AccountSummary } from "./AccountSummary";
import { ActiveWork } from "./ActiveWork";
import { ActivityFeed } from "./ActivityFeed";
import { DashboardSection } from "./DashboardSection";
import { OpportunityTable } from "./OpportunityTable";
import { PriorityActions } from "./PriorityActions";
import { SummaryCard } from "./SummaryCard";
import { WelcomeBanner } from "./WelcomeBanner";
import {
  actionableStepIds,
  type ActiveWorkPanel,
  type ActivityItem,
  type OpportunityRow,
  type PrimaryAction,
  type PriorityItem,
  type RestrictionNotice,
  type SectionState,
  type SummaryItem,
} from "./dashboardModel";
import styles from "./dashboard.module.css";

/**
 * Everything one dashboard render needs. Every optional section is `null` when no approved
 * contract supplies it, and is then omitted with its layout track (main-menu.md §5.3).
 */
export type DashboardContent = {
  me: SessionMeResponse;
  access: AccessSnapshot;
  workspace: WorkspaceInfo;
  /** Authorized display name. `null` in production until a display-name contract exists. */
  displayName: string | null;
  restriction: RestrictionNotice | null;
  /** Overrides the verification-derived primary action once operational sources exist. */
  primaryAction: PrimaryAction | null;
  /** Additional server-sourced priority items (deadlines, obligations). */
  extraPriorities: PriorityItem[] | null;
  summaries: SummaryItem[] | null;
  opportunities: SectionState<OpportunityRow> | null;
  activeWork: SectionState<ActiveWorkPanel> | null;
  activity: SectionState<ActivityItem> | null;
};

type DashboardViewProps = {
  content: DashboardContent;
  dateLabel: string | null;
  stale: boolean;
  refreshing: boolean;
  onRetry: () => void;
};

/** Production content today: only `session/me` facts and the existing access policy. */
export function liveDashboardContent(me: SessionMeResponse, access: AccessSnapshot, workspace: WorkspaceInfo): DashboardContent {
  return {
    me,
    access,
    workspace,
    displayName: null,
    restriction: null,
    primaryAction: null,
    extraPriorities: null,
    summaries: null,
    opportunities: null,
    activeWork: null,
    activity: null,
  };
}

type Translate = ReturnType<typeof useTranslation>["t"];

function verificationPriorities(journey: Journey, t: Translate): PriorityItem[] {
  return actionableStepIds(journey.steps).map((id) => {
    const step = journey.steps.find((s) => s.id === id);
    const correction = step?.state === "correction_required";
    return {
      id: `verification-${id}`,
      kind: "task" as const,
      title: t(`verification:journey.step.${id}.title`),
      detail: t(correction ? "dashboard:priorities.correctionDetail" : "dashboard:priorities.stepDetail"),
      tone: correction ? ("warning" as const) : ("info" as const),
      icon: "verification" as const,
      href: "/verification",
      deadlineIso: null,
    };
  });
}

/**
 * Composable dashboard (D-137 §§4–5). The same components serve live data and the isolated
 * design review; each section checks its own capability, and a missing source omits it.
 */
export function DashboardView({ content, dateLabel, stale, refreshing, onRetry }: DashboardViewProps) {
  const { t } = useTranslation(["dashboard", "verification", "common"]);
  const { me, access, workspace } = content;
  const journey = buildJourney(me);
  const approved = journey.status === "approved";

  const verificationAction: PrimaryAction | null = journey.primaryAction
    ? { label: t(`verification:journey.action.${journey.primaryAction}`), href: "/verification" }
    : null;
  const primaryAction = content.primaryAction ?? verificationAction;

  const priorities: PriorityItem[] = [...(content.extraPriorities ?? []), ...verificationPriorities(journey, t)];
  const summaries = (content.summaries ?? []).filter((s) => canView(access, s.capability));
  const showMarket = content.opportunities !== null && canView(access, "view_marketplace");
  const showWork = content.activeWork !== null && (canView(access, "my_offers") || canView(access, "my_transactions") || canView(access, "contracts"));
  const showActivity = content.activity !== null && canView(access, "notifications");
  const categoryLabel = t(`dashboard:category.${me.accountCategory}`, { defaultValue: me.accountCategory });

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
      {content.restriction ? <RestrictionAlert notice={content.restriction} /> : null}
      <WelcomeBanner
        dateLabel={dateLabel}
        displayName={content.displayName}
        contextLabel={workspace.organizationName ?? categoryLabel}
        status={{ tone: statusTone(journey.status), label: t(`verification:journey.status.${journey.status}.label`) }}
        primaryAction={primaryAction}
      />
      {summaries.length > 0 ? (
        <section className={styles.summaryGrid} aria-label={t("dashboard:summaries.label")}>
          {summaries.map((item) => <SummaryCard key={item.id} item={item} />)}
        </section>
      ) : null}
      <div className={styles.columns}>
        <div className={styles.primaryColumn}>
          {!approved ? <AccountReadiness journey={journey} /> : null}
          <PriorityActions state={{ status: "ready", items: priorities }} />
          {showMarket && content.opportunities ? <OpportunityTable state={content.opportunities} readOnly={isReadOnly(access, "view_marketplace")} /> : null}
          {showWork && content.activeWork ? <ActiveWork state={content.activeWork} /> : null}
        </div>
        <div className={styles.secondaryColumn}>
          {approved ? <AccountReadiness journey={journey} compact /> : null}
          {showActivity && content.activity ? <ActivityFeed state={content.activity} /> : null}
          <AccountSummary me={me} workspace={workspace} />
          {!showMarket ? <GuidanceSection /> : null}
        </div>
      </div>
    </div>
  );
}

function RestrictionAlert({ notice }: { notice: RestrictionNotice }) {
  const { t } = useTranslation(["dashboard"]);
  return (
    <Alert tone="warning" title={t("dashboard:restriction.title")}>
      <ul className={styles.restrictionList}>
        {notice.codes.map((code) => <li key={code}>{t(`dashboard:restriction.${code}`)}</li>)}
      </ul>
      <p>{t("dashboard:restriction.retained")}</p>
      {notice.remedy?.href ? (
        <p><a className={styles.textLink} href={notice.remedy.href}>{notice.remedy.label}</a></p>
      ) : null}
    </Alert>
  );
}

function GuidanceSection() {
  const { t } = useTranslation(["dashboard"]);
  return (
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
  );
}
