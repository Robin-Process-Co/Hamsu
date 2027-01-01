import Link from "next/link";
import { useRouter } from "next/router";
import { useState, type ReactNode } from "react";
import { useTranslation } from "next-i18next/pages";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { TabPanel, Tabs, type TabItem } from "@/components/ui/Tabs";
import { TextAreaField } from "@/components/ui/TextField";
import { marketApi } from "@/lib/market/api";
import { labelOf } from "@/lib/market/catalog";
import { formatInteger } from "@/lib/market/decimal";
import { useSessionMe } from "@/lib/auth/useSessionMe";
import { MARKET_COMMANDS_ENABLED, participationActivated } from "@/lib/market/flag";
import { isPaused } from "@/lib/market/rules";
import type { CompetitionState, DocumentLimits, MarketDocument, Opportunity } from "@/lib/market/types";
import { useLoad } from "@/lib/market/useLoad";
import { usePageTab } from "@/lib/ui/usePageTab";
import { ErrorBlock, ErrorText, FoldSection, Instant, LoadingBlock, ModeBadge, Panel, RejectionNotice, StateBadge, TimeLeft } from "./MarketParts";
import { DocumentManager } from "./DocumentManager";
import { OpportunityTerms } from "./OpportunityTerms";
import {
  DeliveryTerms, ParticipantRequirements, ProductTerms, PublishedDocuments, SpecificationTable, hasDeliveryTerms,
} from "./SpecificationView";
import styles from "./market.module.css";

const CANCELLABLE = new Set(["Draft", "Published", "Active"]);
const COMPETITION_STATES = new Set(["Active", "Ended", "Allocating", "Closed, allocated", "Closed, no winner"]);

const TAB_BASE = "opportunity";
type DetailTab = "terms" | "product" | "documents" | "requirements" | "history";
const ANCHORS: Readonly<Record<string, DetailTab>> = {
  terms: "terms", delivery: "terms", product: "product", documents: "documents", requirements: "requirements", history: "history",
};

/** The sections of one opportunity. It is mounted with its data, so a link to a section finds it. */
function DetailTabs({ sections }: { sections: Array<TabItem<DetailTab> & { content: ReactNode }> }) {
  const { t } = useTranslation("market");
  const [tab, setTab] = usePageTab<DetailTab>(sections.map((s) => s.id), "terms", TAB_BASE, ANCHORS);
  const [only, ...others] = sections;
  // One section has nothing to switch to: it stands on the page without a tab row.
  if (only && others.length === 0) return <div className={styles.stack}>{only.content}</div>;
  return (
    <div className={styles.stack}>
      <Tabs items={sections} value={tab} onChange={setTab} label={t("market:detail.sections")} idBase={TAB_BASE} />
      {sections.map((s) => (
        <TabPanel key={s.id} idBase={TAB_BASE} id={s.id} active={tab === s.id}><div className={styles.stack}>{s.content}</div></TabPanel>
      ))}
    </div>
  );
}

type Props = {
  opportunityId: string;
  /** True on the organizer's own management page (M03); false in the marketplace (M02). */
  manage: boolean;
};

export function OpportunityDetail({ opportunityId, manage }: Props) {
  const { t } = useTranslation("market");
  const { me } = useSessionMe();
  const { locale = "fa" } = useRouter();
  const { data, error, loading, reload } = useLoad<Opportunity>(() => marketApi.getOpportunity(opportunityId), [opportunityId]);
  const documentLoad = useLoad<{ items: MarketDocument[]; limits?: DocumentLimits }>(() => marketApi.listDocuments(opportunityId), [opportunityId]);
  // The opportunity does not know of a pause, its competition does. Without an answer nothing is claimed here;
  // the page itself does not depend on this read, so its failure is no error of the page.
  const active = data?.state === "Active";
  const competition = useLoad<CompetitionState | null>(active ? () => marketApi.getCompetition(opportunityId).catch(() => null) : null, [opportunityId, active]);
  const paused = active && competition.data !== null && isPaused(competition.data);
  const [busy, setBusy] = useState<"submit" | "cancel" | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [problems, setProblems] = useState<Array<{ field: string; code: string }>>([]);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [requirementsMissing, setRequirementsMissing] = useState(false);

  if (loading && !data) return <LoadingBlock label={t("market:loading")} />;
  if (error || !data) return <ErrorBlock error={error} onRetry={() => void reload()} />;

  const item = data;
  const owner = manage && item.viewerIsOrganizer;
  const commands = owner && MARKET_COMMANDS_ENABLED;

  async function submit() {
    if (!item.rowVersion) return;
    setBusy("submit");
    setActionError(null);
    setProblems([]);
    try {
      await marketApi.submitDraft(item.opportunityId, item.rowVersion);
      await reload();
    } catch (err) {
      const list = (err as { details?: { problems?: Array<{ field: string; code: string }> } }).details?.problems;
      if (Array.isArray(list)) setProblems(list);
      setActionError(err);
    } finally {
      setBusy(null);
    }
  }

  async function cancel() {
    setBusy("cancel");
    setActionError(null);
    try {
      await marketApi.cancelOpportunity(item.opportunityId, reason.trim() || undefined);
      setCancelOpen(false);
      setReason("");
      await reload();
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(null);
    }
  }

  const needsReason = item.state !== "Draft";
  const spec = item.specification ?? null;
  const documents = documentLoad.data?.items ?? [];
  const organizerDocuments = (spec?.documentRequirements ?? []).filter((d) => d.party === "organizer");
  const asksParticipants = Boolean(spec && (spec.participantRequirements.length > 0 || spec.documentRequirements.some((d) => d.party === "participant")));
  const problemSubject = (field: string): string => {
    const [group, name] = field.split(".");
    if (group === "specifications" && name) return t("market:fields.specifications");
    if (group === "documents" || group === "documentRequirements") return t("market:documents.title");
    return t(`market:fields.${field}`, { defaultValue: field });
  };

  const showDocuments = owner || Boolean(documentLoad.error) || documents.some((d) => d.kind === "opportunity");
  const published = documents.filter((d) => d.kind === "opportunity").length;
  // Prices, quantities and deadlines come first on every screen; the descriptive detail has its own tabs.
  const sections: Array<TabItem<DetailTab> & { content: ReactNode }> = [{
    id: "terms",
    label: t("market:detail.tab.terms"),
    content: (
      <>
        <Panel id="terms" title={t("market:detail.terms")}>
          <OpportunityTerms item={item} />
          {item.parametersLockedAt ? <p className={styles.note}>{t("market:detail.locked")}</p> : null}
        </Panel>
        {hasDeliveryTerms(item) ? (
          <Panel id="delivery" title={t("market:delivery.title")}>
            <DeliveryTerms item={item} />
          </Panel>
        ) : null}
      </>
    ),
  }];
  if (spec) {
    sections.push({
      id: "product",
      label: t("market:detail.tab.product"),
      content: (
        <Panel id="product" title={t("market:detail.product")}>
          <div className={styles.stack}>
            <ProductTerms item={item} />
            <FoldSection label={t("market:spec.title")} hint={t("market:spec.count", { n: formatInteger(spec.attributes.length, locale) })}>
              <SpecificationTable attributes={spec.attributes} caption={t("market:spec.title")} />
              <p className={styles.note}>{t("market:spec.locked")}</p>
            </FoldSection>
          </div>
        </Panel>
      ),
    });
  }
  if (showDocuments) {
    sections.push({
      id: "documents",
      label: t("market:detail.tab.documents"),
      count: published > 0 ? formatInteger(published, locale) : null,
      attention: documentLoad.error ? t("market:detail.tab.documentsUnread") : null,
      content: (
        <Panel id="documents" title={t("market:documents.title")}>
          {documentLoad.error && !documentLoad.data ? (
            <ErrorBlock error={documentLoad.error} onRetry={() => void documentLoad.reload()} />
          ) : owner ? (
            <DocumentManager limits={documentLoad.data?.limits}
              opportunityId={item.opportunityId}
              kind="opportunity"
              requirements={organizerDocuments}
              documents={documents}
              editable={false}
              onChanged={() => void documentLoad.reload()}
            />
          ) : (
            <PublishedDocuments documents={documents} />
          )}
          {commands && item.state === "Draft" && !item.isRemainder ? <p className={styles.note}>{t("market:documents.editInDraft")}</p> : null}
        </Panel>
      ),
    });
  }
  if (asksParticipants && spec) {
    sections.push({
      id: "requirements",
      label: t("market:detail.tab.requirements"),
      attention: requirementsMissing ? t("market:detail.tab.requirementsMissing") : null,
      content: (
        <Panel id="requirements" title={t("market:compliance.title")}>
          {item.viewerIsOrganizer || !MARKET_COMMANDS_ENABLED ? (
            <ul className={styles.problemList}>
              {spec.participantRequirements.map((r) => <li key={r.key}>{labelOf(r, locale)} — {t(r.required ? "market:required" : "market:optional")}</li>)}
              {spec.documentRequirements.filter((d) => d.party === "participant").map((d) => (
                <li key={d.key}>{t("market:compliance.document")}: {labelOf(d, locale)} — {t(d.required ? "market:required" : "market:optional")}</li>
              ))}
            </ul>
          ) : (
            <ParticipantRequirements opportunityId={item.opportunityId} open={item.state === "Published" || item.state === "Active"} onMissing={setRequirementsMissing} />
          )}
        </Panel>
      ),
    });
  }
  if (owner && item.history && item.history.length > 0) {
    sections.push({
      id: "history",
      label: t("market:detail.tab.history"),
      content: (
        <Panel id="history" title={t("market:manage.history")}>
          <ol className={styles.timeline}>
            {item.history.map((h) => (
              <li key={`${h.at}-${h.to}`}>
                <StateBadge state={h.to as Opportunity["state"]} />
                <Instant iso={h.at} />
              </li>
            ))}
          </ol>
        </Panel>
      ),
    });
  }

  return (
    <div className={styles.stack}>
      <header className={styles.pageHeader}>
        <div>
          <h2 className={styles.pageTitle}><bdi>{item.title || t("market:untitled")}</bdi></h2>
          {item.mode ? <p className={styles.note}>{t(`market:modeHint.${item.mode}`)}</p> : null}
          <div className={styles.badges}>
            <ModeBadge mode={item.mode} />
            {paused ? <span className={`${styles.badge} ${styles.tone_warning}`}>{t("market:competitionStatus.paused")}</span> : <StateBadge state={item.state} />}
            {item.isRemainder ? <span className={`${styles.badge} ${styles.tone_neutral}`}>{t("market:remainder")}</span> : null}
          </div>
        </div>
        <div className={styles.actions}>
          {MARKET_COMMANDS_ENABLED && COMPETITION_STATES.has(item.state) ? (
            <Link className={styles.linkButton} href={`/market/${item.opportunityId}/compete`}>
              {t(item.viewerIsOrganizer || paused ? "market:actions.watchCompetition" : item.state === "Active" ? "market:actions.enterCompetition" : "market:actions.viewResult")}
            </Link>
          ) : null}
          {MARKET_COMMANDS_ENABLED && !manage && item.viewerIsOrganizer ? (
            <Link className={styles.linkButtonSecondary} href={`/opportunities/${item.opportunityId}`}>{t("market:actions.manage")}</Link>
          ) : null}
        </div>
      </header>

      {paused ? (
        <div id="opportunity-paused">
          <Alert tone="warning" title={t("market:workspace.pausedTitle")}>{t("market:workspace.pausedBody")}</Alert>
        </div>
      ) : null}
      {!manage && !paused && (item.state === "Published" || item.state === "Active") ? (
        <Alert tone="info" title={t("market:eligibility.title")}>
          <span className={styles.eligibility}>
            <span>
              {t(!MARKET_COMMANDS_ENABLED || !participationActivated(me) ? "market:readOnly.participation"
                : item.viewerIsOrganizer ? "market:errors.ORGANIZER_CANNOT_PARTICIPATE"
                : item.state === "Published" ? "market:detail.notStarted" : "market:eligibility.open")}
            </span>
            {item.state === "Published"
              ? <TimeLeft targetIso={item.startTime} label={t("market:timeLeft.toStart")} />
              : <TimeLeft targetIso={item.endTime} label={t("market:timeLeft.toEnd")} />}
          </span>
        </Alert>
      ) : null}
      {item.state === "Cancelled" ? (
        <Alert tone="warning">
          {t("market:detail.cancelled")}
          {/* The only reason that is a code here: another one may be a text for its own readers. */}
          {item.closureReason === "frozen_at_original_end" ? ` ${t("market:closure.frozen_at_original_end")}` : ""}
        </Alert>
      ) : null}
      {item.state === "Closed, no winner" ? (
        <Alert tone="info">
          {t("market:detail.noWinner")}
          {item.closureReason ? ` ${t(`market:closure.${item.closureReason}`, { defaultValue: "" })}` : ""}
        </Alert>
      ) : null}

      {owner ? <RejectionNotice item={item} /> : null}
      {owner && item.state === "Pending approval" ? <Alert tone="info">{t("market:manage.pending")}</Alert> : null}

      {commands && item.state === "Draft" && !spec ? <Alert tone="info">{t("market:detail.specificationOnSubmit")}</Alert> : null}

      {/* No empty panel: it appears only while an action, or the result of one, exists. */}
      {commands && ((item.state === "Draft" && !item.isRemainder) || CANCELLABLE.has(item.state) || actionError || problems.length > 0) ? (
        <Panel id="manage" title={t("market:manage.title")}>
          <div className={styles.stack}>
            {actionError ? <Alert tone="error"><ErrorText error={actionError} /></Alert> : null}
            {problems.length > 0 ? (
              <ul className={styles.problemList}>
                {problems.map((p) => (
                  <li key={`${p.field}-${p.code}`}>
                    {problemSubject(p.field)}: {t(`market:problems.${p.code}`, { defaultValue: p.code })}
                  </li>
                ))}
              </ul>
            ) : null}
            <div className={styles.actions}>
              {item.state === "Draft" && !item.isRemainder ? (
                <>
                  <Link className={styles.linkButtonSecondary} href={`/opportunities/${item.opportunityId}?edit=1`}>{t("market:actions.editDraft")}</Link>
                  <Button loading={busy === "submit"} onClick={() => void submit()}>{t("market:actions.submitForApproval")}</Button>
                </>
              ) : null}
              {CANCELLABLE.has(item.state) && !cancelOpen ? (
                <Button variant="secondary" onClick={() => setCancelOpen(true)}>{t("market:actions.cancelOpportunity")}</Button>
              ) : null}
            </div>
            {cancelOpen ? (
              <form
                className={styles.inlineForm}
                onSubmit={(event) => {
                  event.preventDefault();
                  void cancel();
                }}
              >
                <Alert tone="warning">{t(needsReason ? "market:manage.cancelWarningPublished" : "market:manage.cancelWarningDraft")}</Alert>
                {needsReason ? (
                  <TextAreaField
                    id="cancel-reason"
                    label={t("market:manage.cancelReason")}
                    required
                    requiredLabel={t("market:required")}
                    value={reason}
                    maxLength={2000}
                    onChange={(event) => setReason(event.target.value)}
                  />
                ) : null}
                <div className={styles.actions}>
                  <Button type="submit" loading={busy === "cancel"} disabled={needsReason && reason.trim().length < 3}>
                    {t("market:actions.confirmCancel")}
                  </Button>
                  <Button variant="tertiary" onClick={() => setCancelOpen(false)}>{t("market:actions.keep")}</Button>
                </div>
              </form>
            ) : null}
          </div>
        </Panel>
      ) : null}

      <DetailTabs sections={sections} />
    </div>
  );
}
