import { useTranslation } from "next-i18next/pages";
import type { SessionMeResponse } from "@/lib/auth/api";
import { canView, isReadOnly, type AccessSnapshot } from "@/lib/access/capabilities";
import type { WorkspaceInfo } from "@/lib/navigation/workspace";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { IconInfo } from "@/components/icons/MaterialIcon";
import { buildJourney, formatCount, type Journey } from "@/components/verification/journeyModel";
import { TabPanel, Tabs, type TabItem } from "@/components/ui/Tabs";
import { usePageTab } from "@/lib/ui/usePageTab";
import { useUiLocale } from "@/lib/i18n/useUiLocale";
import { AccountReadiness } from "./AccountReadiness";
import { AccountSummary } from "./AccountSummary";
import { ActiveWork } from "./ActiveWork";
import { ActivityFeed } from "./ActivityFeed";
import { DashboardSection } from "./DashboardSection";
import { OpportunityTable } from "./OpportunityTable";
import { PriorityActions } from "./PriorityActions";
import { SummaryCard } from "./SummaryCard";
import { WelcomeBanner, type BannerFact } from "./WelcomeBanner";
import {
  actionableStepIds,
  formatNumber,
  isKnownLifecycle,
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

const TAB_BASE = "dashboard";
type DashboardTab = "overview" | "trade" | "account";

type Translate = ReturnType<typeof useTranslation>["t"];

/** Approved accounts see facts, not progress: completed steps and the registration status. */
function approvedFacts(me: SessionMeResponse, journey: Journey, t: Translate, locale: string): BannerFact[] {
  const done = journey.steps.filter((s) => s.state === "complete" || s.state === "approved").length;
  return [
    {
      id: "steps",
      label: t("dashboard:banner.approved.steps"),
      value: t("verification:journey.progress", { done: formatCount(done, locale), total: formatCount(journey.steps.length, locale) }),
    },
    {
      id: "status",
      label: t("dashboard:accountStatus"),
      value: isKnownLifecycle(me.registrationLifecycle) ? t(`dashboard:lifecycleValue.${me.registrationLifecycle}`) : me.registrationLifecycle,
    },
  ];
}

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
  const locale = useUiLocale();
  const { me, access, workspace } = content;
  const journey = buildJourney(me);
  const approved = journey.status === "approved";

  const priorities: PriorityItem[] = [...(content.extraPriorities ?? []), ...verificationPriorities(journey, t)];
  const summaries = (content.summaries ?? []).filter((s) => canView(access, s.capability));
  const showMarket = content.opportunities !== null && canView(access, "view_marketplace");
  const showWork = content.activeWork !== null && (canView(access, "my_offers") || canView(access, "my_transactions") || canView(access, "contracts"));
  const showActivity = content.activity !== null && canView(access, "notifications");
  const categoryLabel = t(`dashboard:category.${me.accountCategory}`, { defaultValue: me.accountCategory });

  const corrections = journey.steps.filter((step) => step.state === "correction_required").length;
  const tabs: TabItem<DashboardTab>[] = [
    { id: "overview", label: t("dashboard:tabs.overview"), count: priorities.length > 0 ? formatNumber(locale, priorities.length) : null },
    ...(showMarket || showWork ? [{ id: "trade" as const, label: t("dashboard:tabs.trade") }] : []),
    {
      id: "account",
      label: t(approved ? "dashboard:tabs.accountApproved" : "dashboard:tabs.account"),
      attention: corrections > 0 ? t("dashboard:tabs.correction") : null,
    },
  ];
  const [tab, setTab] = usePageTab<DashboardTab>(tabs.map((item) => item.id), "overview", TAB_BASE);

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
      <WelcomeBanner
        dateLabel={dateLabel}
        displayName={content.displayName}
        contextLabel={workspace.organizationName ?? categoryLabel}
        journey={journey}
        restriction={content.restriction}
        operationalAction={content.primaryAction}
        facts={approved ? approvedFacts(me, journey, t, locale) : []}
      />
      {summaries.length > 0 ? (
        <section className={styles.summaryGrid} aria-label={t("dashboard:summaries.label")}>
          {summaries.map((item) => <SummaryCard key={item.id} item={item} />)}
        </section>
      ) : null}
      <Tabs items={tabs} value={tab} onChange={setTab} label={t("dashboard:tabs.label")} idBase={TAB_BASE} />
      <TabPanel idBase={TAB_BASE} id="overview" active={tab === "overview"}>
        <div className={showActivity || !showMarket ? styles.columns : styles.primaryColumn}>
          <PriorityActions state={{ status: "ready", items: priorities }} />
          {showActivity || !showMarket ? (
            <div className={styles.secondaryColumn}>
              {showActivity && content.activity ? <ActivityFeed state={content.activity} /> : null}
              {!showMarket ? <GuidanceSection /> : null}
            </div>
          ) : null}
        </div>
      </TabPanel>
      {showMarket || showWork ? (
        <TabPanel idBase={TAB_BASE} id="trade" active={tab === "trade"}>
          <div className={styles.primaryColumn}>
            {showWork && content.activeWork ? <ActiveWork state={content.activeWork} /> : null}
            {showMarket && content.opportunities ? <OpportunityTable state={content.opportunities} readOnly={isReadOnly(access, "view_marketplace")} /> : null}
          </div>
        </TabPanel>
      ) : null}
      <TabPanel idBase={TAB_BASE} id="account" active={tab === "account"}>
        <div className={approved ? styles.primaryColumn : styles.columns}>
          {!approved ? <AccountReadiness journey={journey} detailOnly /> : null}
          <AccountSummary me={me} workspace={workspace} />
        </div>
      </TabPanel>
    </div>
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
