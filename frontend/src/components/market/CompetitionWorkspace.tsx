import Link from "next/link";
import { useRouter } from "next/router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "next-i18next/pages";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { TextField } from "@/components/ui/TextField";
import { TabPanel, Tabs, type TabItem } from "@/components/ui/Tabs";
import { usePageTab } from "@/lib/ui/usePageTab";
import { useKeepsTypedText } from "@/lib/auth/sessionHold";
import { useSessionMe } from "@/lib/auth/useSessionMe";
import { participationActivated } from "@/lib/market/flag";
import { isMarketApiError, marketApi, newIdempotencyKey } from "@/lib/market/api";
import { compareDecimal, formatDecimal, formatInteger, formatScore, multiplyDecimal, parseDecimal } from "@/lib/market/decimal";
import { isPaused, nextPrice, offerHints } from "@/lib/market/rules";
import { formatInstant, serverOffsetMs } from "@/lib/market/time";
import type { AllocationList, CompetitionState, MyOffer, OfferAck, RankingEntry } from "@/lib/market/types";
import { isOutcomeUnknown, isRefusal, useLoad } from "@/lib/market/useLoad";
import { useRankingStream } from "@/lib/market/useRankingStream";
import { AllocationPanel } from "./AllocationPanel";
import { ParticipationRefusal } from "./ParticipationRefusal";
import { Check } from "./MarketFields";
import { Amount, Countdown, EmptyBlock, ErrorBlock, ErrorText, Instant, LoadingBlock, ModeBadge, Panel, Term } from "./MarketParts";
import styles from "./market.module.css";

const STATE_REFRESH_MS = 30_000;
const RANKING_PREVIEW = 10;
const HISTORY_PREVIEW = 5;
const TAB_BASE = "competition";
type WorkspaceTab = "live" | "autobid" | "history" | "allocation" | "conditions";
/** The tab that holds each in-page target; links such as …/compete#my-offer name the target. */
const ANCHORS: Readonly<Record<string, WorkspaceTab>> = {
  ranking: "live", "my-offer": "live", withdraw: "live", autobid: "autobid", history: "history", allocation: "allocation", conditions: "conditions",
};

/**
 * Anonymous ranking. Scores are shown to two decimal places for reading; the order comes from
 * the server, which ranks on the exact values, and the exact values can be switched on.
 */
export function RankingTable({ entries, currency }: { entries: RankingEntry[]; currency: string }) {
  const { t } = useTranslation("market");
  const { locale = "fa" } = useRouter();
  const [exact, setExact] = useState(false);
  const [all, setAll] = useState(false);
  if (entries.length === 0) return <EmptyBlock title={t("market:ranking.empty")} />;
  // A long ranking stays one screen: the leaders and the viewer's own row, the rest on request.
  const shown = all ? entries : entries.filter((entry, index) => index < RANKING_PREVIEW || entry.mine);
  return (
    <div className={styles.stack}>
    <div className={styles.tableWrap} tabIndex={0} role="region" aria-label={t("market:ranking.title")}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">{t("market:fields.rank")}</th>
            <th scope="col">{t("market:fields.alias")}</th>
            <th scope="col" className={styles.numeric}>
              {t("market:fields.unitPrice")} <span className={`${styles.unit} ltr-isolate`}>{currency}</span>
            </th>
            <th scope="col" className={styles.numeric}>{t("market:fields.quantity")}</th>
            <th scope="col" className={styles.numeric}>{t("market:fields.score")}</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((entry) => (
            <tr key={entry.alias} className={entry.mine ? styles.rowMine : undefined}>
              <td><Amount value={String(entry.rank)} /></td>
              <td>
                <span className="ltr-isolate">{entry.alias}</span>
                {entry.mine ? <span className={`${styles.badge} ${styles.tone_brand}`}>{t("market:ranking.you")}</span> : null}
              </td>
              {/* The currency is stated once in the column header instead of on every row. */}
              <td className={styles.numeric}><Amount value={entry.unitPrice} /></td>
              <td className={styles.numeric}><Amount value={entry.quantity} /></td>
              <td className={`${styles.numeric} ${exact ? styles.scoreExact : ""}`} title={formatDecimal(entry.score, locale)}>
                <span className="ltr-isolate">{exact ? formatDecimal(entry.score, locale) : formatScore(entry.score, locale)}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
      <div className={styles.tableTools}>
        {entries.length > shown.length || all ? (
          <button type="button" className={styles.textButton} aria-expanded={all} onClick={() => setAll((on) => !on)}>
            {all ? t("market:ranking.showLess") : t("market:ranking.showAll", { n: formatDecimal(String(entries.length), locale) })}
          </button>
        ) : null}
        <button type="button" className={styles.textButton} aria-pressed={exact} onClick={() => setExact((on) => !on)}>
          {t("market:ranking.exactScores")}
        </button>
        <span className={styles.note}>{t("market:ranking.scoreNote")}</span>
      </div>
    </div>
  );
}

/** The rules that apply to this competition, in words, built from its published parameters. */
function CompetitionRules({ state }: { state: CompetitionState }) {
  const { t } = useTranslation("market");
  const { locale = "fa" } = useRouter();
  const n = (value: string | number | null) => formatDecimal(value === null ? null : String(value), locale);
  const priceUnit = state.priceUnit ?? state.transactionCurrency;
  const quantityUnit = state.quantityUnit ?? "";
  const values = {
    base: n(state.basePrice), step: n(state.priceStep), maxStep: n(state.maxPriceStep), priceUnit,
    min: n(state.minimumQuantity), cap: n(state.quantityCap), quantityStep: n(state.quantityStep), quantityUnit,
    priceWeight: n(state.priceWeight), quantityWeight: n(state.quantityWeight),
    start: formatInstant(state.startTime, locale), end: formatInstant(state.endTime, locale),
    deadline: formatInstant(state.withdrawalDeadline, locale),
    minAllocation: n(state.minAllocationQuantity), minTotal: n(state.minTotalAllocation), winners: n(state.maxWinnerCount),
  };
  const lines = [
    `price_${state.mode}`,
    ...(state.maxPriceStep ? ["maxStep"] : []),
    state.divisible ? "quantityDivisible" : "quantityWhole",
    "revision",
    "scoring", "tie", "window",
    state.withdrawalDeadline ? "withdrawal" : "noWithdrawal",
    ...(state.divisible && state.minAllocationQuantity ? ["minAllocation"] : []),
    ...(state.divisible && state.minTotalAllocation ? ["minTotal"] : []),
    ...(state.divisible && state.maxWinnerCount ? ["winners"] : []),
    ...(state.divisible && state.fullCompletionRequired ? ["fullCompletion"] : []),
    "provisional", "anonymous",
  ];
  return (
    <ul className={styles.rules}>
      {lines.map((line) => <li key={line}>{t(`market:rules.${line}`, values)}</li>)}
    </ul>
  );
}

type OfferFormProps = {
  competition: CompetitionState;
  mine: MyOffer;
  onChanged: () => Promise<void>;
  /** The last answer, held by the workspace: an accepted revision remounts this form with the new version's values. */
  ack: OfferAck | null;
  onAck: (ack: OfferAck | null) => void;
  /** Tells the workspace whether this form holds typed text, for the mark on its tab. */
  onEdited: (edited: boolean) => void;
};

/** Reports typed text to the tab of the form, and takes the report back when the form is gone. */
function useEditedMark(edited: boolean, onEdited: (edited: boolean) => void): void {
  useEffect(() => {
    onEdited(edited);
    return () => onEdited(false);
  }, [edited, onEdited]);
}

/** The competition is read again, so that the new rules are shown and can be accepted. */
const rulesChanged = (err: unknown) => isMarketApiError(err) && err.code === "RULES_NOT_ACCEPTED";
/** Paused meanwhile: the competition is read again, so that the page says so and closes its controls. */
const pausedMeanwhile = (err: unknown) => isMarketApiError(err) && err.code === "COMPETITION_FROZEN";

function OfferForm({ competition, mine, onChanged, ack, onAck: setAck, onEdited }: OfferFormProps) {
  const { t } = useTranslation("market");
  const current = mine.versions.find((v) => v.effective) ?? null;
  const [price, setPrice] = useState("");
  const [quantity, setQuantity] = useState(current?.quantity ?? (competition.divisible ? "" : competition.quantityCap));
  const [allOrNothing, setAllOrNothing] = useState(current?.allOrNothing ?? false);
  const [minAcceptable, setMinAcceptable] = useState(current?.minAcceptableQuantity ?? "");
  /** The rule version that was ticked: a change of the rules needs a new consent. */
  const [acceptedVersion, setAcceptedVersion] = useState<string | null>(null);
  const accepted = acceptedVersion !== null && acceptedVersion === competition.ruleVersion;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const edited = price !== "" || (competition.divisible && quantity !== (current?.quantity ?? "")) || minAcceptable !== (current?.minAcceptableQuantity ?? "");
  useKeepsTypedText(edited);
  useEditedMark(edited, onEdited);
  // One key per distinct submission: an identical retry after a lost answer is replayed, not doubled.
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null);

  const parsedPrice = price ? parseDecimal(price) : null;
  const parsedQuantity = quantity ? parseDecimal(quantity) : null;
  const parsedMin = minAcceptable ? parseDecimal(minAcceptable) : null;
  const hints = useMemo(
    () => (parsedPrice && parsedQuantity ? offerHints(competition, current, parsedPrice, parsedQuantity) : []),
    [competition, current, parsedPrice, parsedQuantity],
  );
  const suggestion = nextPrice(competition, current);
  const total = parsedPrice && parsedQuantity ? multiplyDecimal(parsedPrice, parsedQuantity) : null;
  const partialTerms = competition.divisible && !competition.fullOfferOnly;
  const formInvalid =
    !parsedPrice || !parsedQuantity || (partialTerms && minAcceptable !== "" && !parsedMin) ||
    (partialTerms && parsedMin !== null && parsedQuantity !== null && compareDecimal(parsedMin, parsedQuantity) > 0);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || formInvalid || !accepted || !parsedPrice || !parsedQuantity) return;
    const input = {
      opportunityId: competition.opportunityId,
      unitPrice: parsedPrice,
      quantity: parsedQuantity,
      ...(competition.divisible && !competition.fullOfferOnly ? { allOrNothing, minAcceptableQuantity: allOrNothing ? null : parsedMin } : {}),
      acceptedRuleVersion: competition.ruleVersion,
    };
    const fingerprint = JSON.stringify(input);
    if (attempt.current?.fingerprint !== fingerprint) attempt.current = { fingerprint, key: newIdempotencyKey() };
    setBusy(true);
    setError(null);
    setAck(null);
    try {
      const result = await marketApi.submitOffer(input, attempt.current.key);
      attempt.current = null;
      setAck(result);
      if (result.status === "accepted") setPrice("");
      await onChanged();
    } catch (err) {
      // The key is kept: pressing submit again with the same values asks for the same answer.
      setError(err);
      if (isOutcomeUnknown(err) || rulesChanged(err)) await onChanged();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={styles.form} onSubmit={submit} noValidate>
      {ack?.status === "accepted" ? (
        <Alert tone="success" title={t("market:offer.acceptedTitle")}>
          {t("market:offer.acceptedBody")} <span className="ltr-isolate">{ack.registrationNumber}</span>
          {" · "}<Instant iso={ack.submissionTime} />
        </Alert>
      ) : null}
      {ack?.status === "rejected" ? (
        <Alert tone="error" title={t("market:offer.rejectedTitle")}>
          {t(`market:rejections.${ack.reason}`, { defaultValue: t("market:rejections.UNKNOWN") })}
          {current ? ` ${t("market:offer.rejectedKeepsCurrent")}` : ""}
        </Alert>
      ) : null}
      {error ? <Alert tone="error"><ErrorText error={error} /> {t("market:offer.retrySafe")}</Alert> : null}

      <div className={styles.fieldGrid}>
        <TextField
          id="offer-price"
          label={t(competition.mode === "auction" ? "market:offer.priceAuction" : "market:offer.priceTender")}
          helpText={suggestion ? undefined : t("market:offer.noLowerPrice")}
          required
          requiredLabel={t("market:required")}
          inputMode="decimal"
          autoComplete="off"
          isolateLtr
          value={price}
          error={price && !parsedPrice ? t("market:form.invalidValue") : undefined}
          onChange={(event) => setPrice(event.target.value)}
        />
        <TextField
          id="offer-quantity"
          label={competition.quantityUnit ? `${t("market:fields.quantity")} (${competition.quantityUnit})` : t("market:fields.quantity")}
          required
          requiredLabel={t("market:required")}
          inputMode="decimal"
          autoComplete="off"
          isolateLtr
          readOnly={!competition.divisible}
          helpText={competition.divisible ? undefined : t("market:offer.indivisibleQuantity")}
          value={quantity}
          error={quantity && !parsedQuantity ? t("market:form.invalidValue") : undefined}
          onChange={(event) => setQuantity(event.target.value)}
        />
      </div>
      {suggestion ? (
        <p className={styles.note}>
          {t("market:offer.nextValidPrice")}{" "}
          <button type="button" className={styles.textButton} onClick={() => setPrice(suggestion)}>
            <Amount value={suggestion} unit={competition.transactionCurrency} />
          </button>
        </p>
      ) : null}

      {competition.fullOfferOnly ? (
        <p className={styles.note}>{t("market:offer.wholeQuantityOnly")}</p>
      ) : competition.divisible ? (
        <div className={styles.stack}>
          <Check id="offer-aon" label={t("market:offer.allOrNothing")} checked={allOrNothing} onChange={setAllOrNothing} />
          {!allOrNothing ? (
            <TextField
              id="offer-min"
              label={t("market:offer.minAcceptable")}
              optionalLabel={t("market:optional")}
              inputMode="decimal"
              autoComplete="off"
              isolateLtr
              value={minAcceptable}
              error={
                minAcceptable && !parsedMin ? t("market:form.invalidValue")
                : parsedMin && parsedQuantity && compareDecimal(parsedMin, parsedQuantity) > 0 ? t("market:offer.minAboveQuantity")
                : undefined
              }
              onChange={(event) => setMinAcceptable(event.target.value)}
            />
          ) : null}
        </div>
      ) : null}

      {hints.length > 0 ? (
        <Alert tone="warning" title={t("market:offer.hintsTitle")}>
          <ul className={styles.problemList}>
            {hints.map((hint) => <li key={hint}>{t(`market:rejections.${hint}`)}</li>)}
          </ul>
        </Alert>
      ) : null}
      {total ? (
        <p className={styles.note}>
          {t("market:offer.total")}: <Amount value={total} unit={competition.transactionCurrency} />
        </p>
      ) : null}

      <Check id="offer-rules" label={t("market:offer.acceptRules")} checked={accepted} required onChange={(on) => setAcceptedVersion(on ? competition.ruleVersion : null)} />
      <p className={styles.note}>
        <a href="#conditions">{t("market:offer.readRules")}</a> {t("market:offer.serverDecides")}
      </p>
      <div className={styles.actions}>
        <Button type="submit" loading={busy} disabled={formInvalid || !accepted}>
          {t(current ? "market:actions.reviseOffer" : "market:actions.submitOffer")}
        </Button>
      </div>
    </form>
  );
}

function AutoBidPanel({ competition, mine, onChanged, onEdited }: Omit<OfferFormProps, "ack" | "onAck">) {
  const { t, i18n } = useTranslation("market");
  const formatCount = (value: number) => formatInteger(value, i18n.language);
  const instruction = mine.automaticBidding;
  const [limit, setLimit] = useState(instruction?.limitPrice ?? "");
  const [interval, setIntervalText] = useState(instruction ? String(instruction.intervalSeconds) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const edited = limit !== (instruction?.limitPrice ?? "") || interval !== (instruction ? String(instruction.intervalSeconds) : "");
  useKeepsTypedText(edited);
  useEditedMark(edited, onEdited);
  const parsedLimit = limit ? parseDecimal(limit) : null;
  const parsedInterval = interval ? parseDecimal(interval) : null;
  const paused = isPaused(competition);
  const minInterval = competition.automaticBidPolicy?.minIntervalSeconds ?? null;
  const defaultInterval = competition.automaticBidPolicy?.defaultIntervalSeconds ?? null;
  const intervalWhole = interval === "" || (parsedInterval !== null && /^[1-9]\d{0,8}$/.test(parsedInterval));
  const intervalBelowMin = intervalWhole && interval !== "" && minInterval !== null && Number(parsedInterval) < minInterval;
  const intervalValid = intervalWhole && !intervalBelowMin;
  const intervalError = !intervalWhole
    ? t("market:form.invalidValue")
    : intervalBelowMin ? t("market:autobid.intervalBelowMinimum", { seconds: formatCount(minInterval!) }) : undefined;
  const intervalHelp = [
    defaultInterval !== null ? t("market:autobid.intervalDefault", { seconds: formatCount(defaultInterval) }) : t("market:autobid.intervalHelp"),
    minInterval !== null ? t("market:autobid.intervalMinimum", { seconds: formatCount(minInterval) }) : null,
  ].filter(Boolean).join(" ");

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      await onChanged();
    } catch (err) {
      setError(err);
      if (isOutcomeUnknown(err) || pausedMeanwhile(err)) await onChanged();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.stack}>
      <p className={styles.note}>{t(competition.mode === "auction" ? "market:autobid.introAuction" : "market:autobid.introTender")}</p>
      {instruction ? (
        <dl className={styles.terms}>
          <Term label={t("market:autobid.status")}>{t(`market:autobid.state.${instruction.status}`)}</Term>
          <Term label={t("market:autobid.limit")}><Amount value={instruction.limitPrice} unit={competition.transactionCurrency} /></Term>
          <Term label={t("market:autobid.interval")}><Amount value={String(instruction.intervalSeconds)} /> {t("market:autobid.seconds")}</Term>
          {instruction.status === "active" && instruction.nextCheckAt && !paused ? (
            <Term label={t("market:autobid.nextCheck")}><Instant iso={instruction.nextCheckAt} /></Term>
          ) : null}
        </dl>
      ) : null}
      {instruction?.status === "exhausted" ? <Alert tone="warning">{t("market:autobid.exhausted")}</Alert> : null}
      {instruction?.status === "active" && instruction.holdReason ? (
        <Alert tone="warning" title={t("market:autobid.heldTitle")}>
          {t(`market:autobid.held.${instruction.holdReason}`)}
          {instruction.holdReason === "compliance_incomplete" ? (
            <> <Link href={`/market/${competition.opportunityId}#requirements`}>{t("market:compliance.complete_link")}</Link></>
          ) : null}
        </Alert>
      ) : null}
      {error ? <Alert tone="error"><ErrorText error={error} /></Alert> : null}
      <form
        className={styles.form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (paused || !parsedLimit || !intervalValid) return;
          void run(() =>
            marketApi.configureAutoBid({
              opportunityId: competition.opportunityId,
              limitPrice: parsedLimit,
              ...(parsedInterval ? { intervalSeconds: Number(parsedInterval) } : {}),
            }),
          );
        }}
      >
        <fieldset className={`${styles.controls} ${styles.fieldGrid}`} disabled={paused} aria-describedby={paused ? "competition-paused" : undefined}>
          <TextField
            id="autobid-limit"
            label={t(competition.mode === "auction" ? "market:autobid.limitAuction" : "market:autobid.limitTender")}
            required
            requiredLabel={t("market:required")}
            inputMode="decimal"
            autoComplete="off"
            isolateLtr
            value={limit}
            error={limit && !parsedLimit ? t("market:form.invalidValue") : undefined}
            onChange={(event) => setLimit(event.target.value)}
          />
          <TextField
            id="autobid-interval"
            label={t("market:autobid.intervalSeconds")}
            optionalLabel={t("market:optional")}
            helpText={intervalHelp}
            inputMode="numeric"
            isolateLtr
            value={interval}
            error={intervalError}
            onChange={(event) => setIntervalText(event.target.value)}
          />
        </fieldset>
        {paused ? <p className={styles.note}>{t(instruction?.status === "active" ? "market:autobid.pausedStop" : "market:autobid.pausedOff")}</p> : null}
        <div className={styles.actions}>
          <Button type="submit" loading={busy} disabled={paused || !parsedLimit || !intervalValid}>
            {t(instruction?.status === "active" ? "market:actions.updateAutoBid" : "market:actions.enableAutoBid")}
          </Button>
          {instruction?.status === "active" ? (
            <Button variant="secondary" disabled={busy} onClick={() => void run(() => marketApi.stopAutoBid(competition.opportunityId))}>
              {t("market:actions.stopAutoBid")}
            </Button>
          ) : null}
        </div>
      </form>
    </div>
  );
}

/**
 * Competition workspace: server-time countdown, live anonymous ranking, the participant's
 * own offer and automatic bidding, and the allocation outcome after the end.
 * The organizer sees the same ranking by alias and no offer controls.
 */
export function CompetitionWorkspace({ opportunityId }: { opportunityId: string }) {
  const { t } = useTranslation("market");
  const { me } = useSessionMe();
  const { locale = "fa" } = useRouter();
  const competition = useLoad<CompetitionState>(() => marketApi.getCompetition(opportunityId), [opportunityId]);
  const state = competition.data;
  const participant = state ? !state.viewerIsOrganizer : false;
  const mine = useLoad<MyOffer>(participant ? () => marketApi.getMyOffer(opportunityId) : null, [opportunityId, participant]);
  const afterEnd = state ? !["scheduled", "open"].includes(state.status) && state.status !== "cancelled" : false;
  const allocations = useLoad<AllocationList>(afterEnd ? () => marketApi.getAllocations(opportunityId) : null, [opportunityId, afterEnd]);
  const stream = useRankingStream(opportunityId, Boolean(state) && state?.status !== "cancelled");
  const [stateOffset, setStateOffset] = useState<number | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);
  const [fullHistory, setFullHistory] = useState(false);
  const [withdrawError, setWithdrawError] = useState<unknown>(null);
  const withdrawKey = useRef<string | null>(null);

  useEffect(() => {
    if (state) setStateOffset(serverOffsetMs(state.serverTime, Date.now()));
  }, [state]);
  const offsetMs = stream.offsetMs ?? stateOffset;
  const [offerAck, setOfferAck] = useState<OfferAck | null>(null);

  // Re-read the state at the announced boundaries and periodically; the server decides the phase.
  const reloadState = competition.reload;
  useEffect(() => {
    if (!state || offsetMs === null) return;
    const timers: number[] = [window.setInterval(() => void reloadState(), STATE_REFRESH_MS)];
    for (const boundary of [state.startTime, state.endTime]) {
      const wait = Date.parse(boundary) - (Date.now() + offsetMs);
      if (wait > 0 && wait < 2 ** 31 - 1) timers.push(window.setTimeout(() => void reloadState(), wait + 500));
    }
    return () => timers.forEach((id) => {
      window.clearInterval(id);
      window.clearTimeout(id);
    });
  }, [state, offsetMs, reloadState]);

  // A ranking change may be this participant's own automatic bid: refresh their offer view.
  const version = stream.snapshot?.version;
  const reloadMine = mine.reload;
  useEffect(() => {
    if (version !== undefined && participant) void reloadMine();
  }, [version, participant, reloadMine]);

  const [offerEdited, setOfferEdited] = useState(false);
  const [autobidEdited, setAutobidEdited] = useState(false);
  const running = state?.status === "open" && participant && mine.data?.offer?.status === "active";
  const recorded = (mine.data?.versions.length ?? 0) + (mine.data?.rejections.length ?? 0);
  const openTabs: WorkspaceTab[] = [
    "live", ...(running ? ["autobid" as const] : []), ...(recorded > 0 ? ["history" as const] : []), ...(afterEnd ? ["allocation" as const] : []), "conditions",
  ];
  // A link such as …/compete#my-offer arrives before the panels exist: it is followed once they do.
  const ready = Boolean(state) && (!participant || !mine.loading || Boolean(mine.data));
  // The end of the competition adds a tab; it does not take a reader away from the one that is open.
  const firstTab: WorkspaceTab = afterEnd ? "allocation" : "live";
  const [arrivedAt, setArrivedAt] = useState<WorkspaceTab | null>(null);
  if (state && arrivedAt === null) setArrivedAt(firstTab);
  const [tab, setTab] = usePageTab<WorkspaceTab>(openTabs, arrivedAt ?? firstTab, TAB_BASE, ANCHORS, ready);

  if (competition.loading && !state) return <LoadingBlock label={t("market:loading")} />;
  // A refresh that merely failed keeps the page and what was typed in it; a refusal does not.
  if (!state || isRefusal(competition.error)) return <ErrorBlock error={competition.error} onRetry={() => void competition.reload()} />;

  const refreshAll = async () => {
    await Promise.all([competition.reload(), mine.reload(), allocations.reload()]);
  };
  const current = mine.data?.versions.find((v) => v.effective) ?? null;
  const offerActive = mine.data?.offer?.status === "active";
  const exited = mine.data?.offer && mine.data.offer.status !== "active";
  const canWithdraw = state.status === "open" && offerActive && state.withdrawalDeadline !== null;

  async function withdraw() {
    withdrawKey.current ??= newIdempotencyKey();
    setWithdrawing(true);
    setWithdrawError(null);
    try {
      await marketApi.withdrawOffer(opportunityId, withdrawKey.current);
      withdrawKey.current = null;
      await refreshAll();
    } catch (err) {
      setWithdrawError(err);
      if (isOutcomeUnknown(err) || pausedMeanwhile(err)) await refreshAll();
    } finally {
      setWithdrawing(false);
    }
  }

  // Opportunity-specific eligibility: the organizer never competes, and identity may hold the account back.
  const blocked = participant && !state.viewerCanParticipate && (state.status === "open" || state.status === "scheduled");
  const autobid = mine.data?.automaticBidding ?? null;
  const paused = isPaused(state);
  const suggestion = mine.data && state.status === "open" && !paused && !exited ? nextPrice(state, current) : null;
  const priceUnit = state.priceUnit ?? state.transactionCurrency;
  const showAutobid = Boolean(mine.data && state.status === "open" && offerActive);
  const showHistory = recorded > 0;
  const offersOpen = participant && state.status === "open" && !exited && !blocked;
  const autobidLater = t(paused ? "market:workspace.autobidAfterResume" : "market:workspace.autobidNeedsOffer");
  const unsent = t("market:workspace.unsent");
  const undecided = allocations.data?.items.some((row) => row.status === "provisional") ?? false;
  const tabs: TabItem<WorkspaceTab>[] = [
    ...(afterEnd ? [{
      id: "allocation" as const, label: t("market:workspace.section.allocation"),
      count: allocations.data?.items.length ? formatInteger(allocations.data.items.length, locale) : null,
      attention: undecided ? t("market:workspace.undecided") : null,
    }] : []),
    { id: "live", label: t(participant ? "market:workspace.section.live" : "market:workspace.section.ranking"), editedLabel: offerEdited ? unsent : null },
    ...(showAutobid || offersOpen ? [{
      id: "autobid" as const, label: t("market:workspace.section.autobid"), editedLabel: autobidEdited ? unsent : null,
      disabledReason: showAutobid ? null : autobidLater,
    }] : []),
    ...(showHistory ? [{ id: "history" as const, label: t("market:workspace.section.history"), count: formatInteger(recorded, locale) }] : []),
    { id: "conditions", label: t("market:workspace.section.conditions") },
  ];

  return (
    <div className={`${styles.stack} ${offersOpen && !paused ? styles.withMobileBar : ""}`}>
      <header className={styles.workspaceHeader}>
        <div className={styles.workspaceIntro}>
          <h2 className={styles.pageTitle}><bdi>{state.title || t("market:untitled")}</bdi></h2>
          <p className={styles.note}>
            {t(`market:modeHint.${state.mode}`)}{" "}
            <Link href={`/market/${opportunityId}`}>{t("market:actions.viewTerms")}</Link>
          </p>
        </div>
        <div className={styles.badges}>
          <ModeBadge mode={state.mode} />
          <span className={`${styles.badge} ${styles[`tone_${paused ? "warning" : state.status === "open" ? "success" : state.status === "cancelled" ? "error" : "neutral"}`]}`}>
            {t(`market:competitionStatus.${paused ? "paused" : state.status}`)}
          </span>
          {state.status === "open" || state.status === "scheduled" ? (
            <span className={`${styles.badge} ${styles[stream.live ? "tone_success" : "tone_warning"]}`} role="status">
              {t(stream.live ? "market:ranking.live" : "market:ranking.delayed")}
            </span>
          ) : null}
        </div>
        {state.status === "scheduled" ? (
          <Countdown targetIso={state.startTime} offsetMs={offsetMs} label={t("market:countdown.toStart")} doneLabel={t("market:countdown.awaitingServer")} />
        ) : null}
        {state.status === "open" ? (
          <Countdown targetIso={state.endTime} offsetMs={offsetMs} label={t("market:countdown.toEnd")} doneLabel={t("market:countdown.awaitingServer")} />
        ) : null}
        <dl className={styles.figures}>
          <div>
            <dt>{t("market:fields.quantityCap")}</dt>
            <dd><Amount value={state.quantityCap} unit={state.quantityUnit} /></dd>
          </div>
          <div>
            <dt>{t("market:fields.basePrice")}</dt>
            <dd><Amount value={state.basePrice} unit={priceUnit} /></dd>
          </div>
          <div>
            <dt>{t("market:fields.transactionCurrency")}</dt>
            <dd><span className="ltr-isolate">{state.transactionCurrency}</span></dd>
          </div>
          <div>
            <dt>{t(state.status === "scheduled" ? "market:fields.startTime" : "market:fields.endTime")}</dt>
            <dd><Instant iso={state.status === "scheduled" ? state.startTime : state.endTime} /></dd>
          </div>
        </dl>
      </header>

      {participant && mine.data ? (
        <section className={styles.position} aria-labelledby="position-title">
          <h2 id="position-title" className={styles.positionTitle}>{t("market:position.title")}</h2>
          <dl className={styles.terms}>
            <Term label={t("market:position.offer")}>
              {current ? <><Amount value={current.unitPrice} unit={priceUnit} /> × <Amount value={current.quantity} unit={state.quantityUnit} /></> : t("market:position.noOffer")}
            </Term>
            <Term label={t("market:fields.rank")}>
              {offerActive && mine.data.offer?.rank ? <Amount value={String(mine.data.offer.rank)} /> : "—"}
            </Term>
            <Term label={t("market:position.next")}>
              {suggestion ? <Amount value={suggestion} unit={priceUnit} />
                : t(state.status === "open" && !paused && !exited ? "market:offer.noLowerPrice" : "market:position.closed")}
            </Term>
            <Term label={t("market:autobid.title")}>
              {autobid ? t(`market:autobid.state.${autobid.status}`) : t("market:autobid.state.stopped")}
            </Term>
            <Term label={t("market:withdraw.title")}>
              {state.withdrawalDeadline ? <>{t("market:position.withdrawUntil")} <Instant iso={state.withdrawalDeadline} /></> : t("market:position.noWithdrawal")}
            </Term>
          </dl>
        </section>
      ) : null}

      {competition.error ? <Alert tone="warning">{t("market:workspace.stale")}</Alert> : null}
      {paused ? (
        <div id="competition-paused">
          <Alert tone="warning" title={t("market:workspace.pausedTitle")}>{t("market:workspace.pausedBody")}</Alert>
        </div>
      ) : null}
      {state.status === "cancelled" ? (
        <Alert tone="warning">
          {t("market:detail.cancelled")}
          {state.outcomeReason ? ` ${t(`market:closure.${state.outcomeReason}`, { defaultValue: "" })}` : ""}
        </Alert>
      ) : null}
      {state.status === "closed_no_winner" ? (
        <Alert tone="info">
          {t("market:detail.noWinner")}
          {state.outcomeReason ? ` ${t(`market:closure.${state.outcomeReason}`, { defaultValue: "" })}` : ""}
        </Alert>
      ) : null}
      {state.viewerIsOrganizer ? <Alert tone="info">{t("market:workspace.organizerView")}</Alert> : null}
      {blocked ? <Alert tone="warning" title={t("market:eligibility.blockedTitle")}>{participationActivated(me) ? <ParticipationRefusal codes={state.viewerParticipationReasons} /> : t("market:readOnly.participation")}</Alert> : null}
      {participant && !blocked && state.complianceRequired && state.viewerComplianceComplete === false && (state.status === "open" || state.status === "scheduled") ? (
        <Alert tone="warning" title={t("market:compliance.title")}>
          {t("market:compliance.beforeOffer")}{" "}
          <Link href={`/market/${opportunityId}#requirements`}>{t("market:compliance.complete_link")}</Link>
        </Alert>
      ) : null}

      <Tabs items={tabs} value={tab} onChange={setTab} label={t("market:workspace.sections")} idBase={TAB_BASE} />
      {afterEnd ? (
        <TabPanel idBase={TAB_BASE} id="allocation" active={tab === "allocation"}>
          <Panel id="allocation" title={t("market:allocation.title")}>
            {allocations.loading && !allocations.data ? <LoadingBlock label={t("market:loading")} /> : null}
            {allocations.error ? <ErrorBlock error={allocations.error} onRetry={() => void allocations.reload()} /> : null}
            {allocations.data ? <AllocationPanel competition={state} list={allocations.data} onChanged={refreshAll} /> : null}
          </Panel>
        </TabPanel>
      ) : null}
      <TabPanel idBase={TAB_BASE} id="live" active={tab === "live"}>
        <div className={participant ? styles.workspaceGrid : undefined}>
          <Panel
            id="ranking"
            title={t("market:ranking.title")}
            action={<span className={styles.note}>{t("market:ranking.offers")}: <Amount value={String(stream.snapshot ? stream.snapshot.entries.length : state.activeOfferCount)} /></span>}
          >
            {stream.failed && !stream.snapshot ? (
              <Alert tone="error">{t("market:ranking.unavailable")}</Alert>
            ) : stream.snapshot ? (
              <RankingTable entries={stream.snapshot.entries} currency={state.transactionCurrency} />
            ) : (
              <LoadingBlock label={t("market:loading")} />
            )}
            <p className={styles.note}>{t("market:ranking.anonymous")}</p>
          </Panel>
          {participant ? (
            <div className={styles.stack}>
              <Panel id="my-offer" title={t("market:offer.title")}>
                {mine.loading && !mine.data ? <LoadingBlock label={t("market:loading")} /> : null}
                {mine.error ? <ErrorBlock error={mine.error} onRetry={() => void mine.reload()} /> : null}
                {mine.data ? (
                  <div className={styles.stack}>
                    {current ? (
                      <dl className={styles.terms}>
                        <Term label={t("market:fields.alias")}><span className="ltr-isolate">{mine.data.offer?.alias ?? "—"}</span></Term>
                      </dl>
                    ) : state.status === "open" ? (
                      <p className={styles.note}>{t("market:offer.none")}{offersOpen && !showAutobid ? ` ${autobidLater}` : ""}</p>
                    ) : null}
                    {exited ? <Alert tone="warning">{t(`market:offer.exited.${mine.data.offer!.status}`)}</Alert> : null}
                    {state.status === "scheduled" ? <Alert tone="info">{t("market:offer.notOpenYet")}</Alert> : null}
                    {state.status === "open" && !exited && !blocked ? (
                      <fieldset className={styles.controls} disabled={paused} aria-describedby={paused ? "competition-paused" : undefined}>
                        <OfferForm key={current?.versionId ?? "first"} competition={state} mine={mine.data} onChanged={refreshAll} ack={offerAck} onAck={setOfferAck} onEdited={setOfferEdited} />
                      </fieldset>
                    ) : null}
                    {state.status !== "open" && state.status !== "scheduled" && !current ? <p className={styles.note}>{t("market:offer.noneAfterEnd")}</p> : null}
                  </div>
                ) : null}
              </Panel>
              {canWithdraw ? (
                <Panel id="withdraw" title={t("market:withdraw.title")}>
                  <div className={styles.stack}>
                    <p className={styles.note}>{t("market:withdraw.body")} <Instant iso={state.withdrawalDeadline} /></p>
                    {withdrawError ? <Alert tone="error"><ErrorText error={withdrawError} /></Alert> : null}
                    <div><Button variant="secondary" loading={withdrawing} disabled={paused} aria-describedby={paused ? "competition-paused" : undefined} onClick={() => void withdraw()}>{t("market:actions.withdrawOffer")}</Button></div>
                  </div>
                </Panel>
              ) : null}
            </div>
          ) : null}
        </div>
      </TabPanel>
      {showAutobid || offersOpen ? (
        <TabPanel idBase={TAB_BASE} id="autobid" active={tab === "autobid"}>
          {showAutobid && mine.data ? (
            <Panel id="autobid" title={t("market:autobid.title")}>
              <AutoBidPanel key={mine.data.automaticBidding?.status ?? "none"} competition={state} mine={mine.data} onChanged={refreshAll} onEdited={setAutobidEdited} />
            </Panel>
          ) : null}
        </TabPanel>
      ) : null}
      {showHistory && mine.data ? (
        <TabPanel idBase={TAB_BASE} id="history" active={tab === "history"}>
          <Panel id="history" title={t("market:history.title")}>
            <ol className={styles.timeline}>
              {(fullHistory ? mine.data.versions : mine.data.versions.slice(0, HISTORY_PREVIEW)).map((v) => (
                <li key={v.versionId}>
                  <span className={`${styles.badge} ${styles[v.effective ? "tone_success" : "tone_neutral"]}`}>
                    {t(v.effective ? "market:history.effective" : "market:history.replaced")}
                  </span>
                  <span><Amount value={v.unitPrice} unit={state.transactionCurrency} /> × <Amount value={v.quantity} /></span>
                  {v.automatic ? <span className={`${styles.badge} ${styles.tone_info}`}>{t("market:history.automatic")}</span> : null}
                  <Instant iso={v.submissionTime} />
                </li>
              ))}
              {(fullHistory ? mine.data.rejections : mine.data.rejections.slice(0, Math.max(0, HISTORY_PREVIEW - mine.data.versions.length))).map((r, index) => (
                <li key={`r-${r.submissionTime}-${index}`}>
                  <span className={`${styles.badge} ${styles.tone_error}`}>{t("market:history.rejected")}</span>
                  <span>{t(`market:rejections.${r.reason}`, { defaultValue: t("market:rejections.UNKNOWN") })}</span>
                  <Instant iso={r.submissionTime} />
                </li>
              ))}
            </ol>
            {mine.data.versions.length + mine.data.rejections.length > HISTORY_PREVIEW ? (
              <button type="button" className={styles.textButton} aria-expanded={fullHistory} onClick={() => setFullHistory((on) => !on)}>
                {fullHistory ? t("market:ranking.showLess")
                  : t("market:history.showAll", { n: formatDecimal(String(mine.data.versions.length + mine.data.rejections.length), locale) })}
              </button>
            ) : null}
          </Panel>
        </TabPanel>
      ) : null}
      <TabPanel idBase={TAB_BASE} id="conditions" active={tab === "conditions"}>
        <Panel id="conditions" title={t("market:rules.title")}>
          <CompetitionRules state={state} />
        </Panel>
      </TabPanel>

      {offersOpen && !paused ? (
        <div className={styles.mobileBar} data-bottom-bar>
          <span>
            {current && mine.data?.offer?.rank
              ? <>{t("market:fields.rank")}: <Amount value={String(mine.data.offer.rank)} /></>
              : t("market:position.noOffer")}
          </span>
          <a className={styles.linkButton} href="#my-offer">{t(current ? "market:actions.reviseOffer" : "market:actions.submitOffer")}</a>
        </div>
      ) : null}
    </div>
  );
}
