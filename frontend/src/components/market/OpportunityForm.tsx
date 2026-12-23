import { useRouter } from "next/router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "next-i18next/pages";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { TextField } from "@/components/ui/TextField";
import { isMarketApiError, marketApi, newIdempotencyKey } from "@/lib/market/api";
import {
  applies, canStore, draftProblems, initialValues, isRequired, resumeStep, stepOf, stepProblems, STEPS, toDraftInput,
  type DecimalField, type FieldName, type FormValues, type TimeField,
} from "@/lib/market/draft";
import { formatDecimal, parseDecimal } from "@/lib/market/decimal";
import { formatInstant } from "@/lib/market/time";
import type { Opportunity } from "@/lib/market/types";
import { Check, DateTimeField } from "./MarketFields";
import { ErrorText } from "./MarketParts";
import styles from "./market.module.css";

export { toDraftInput } from "@/lib/market/draft";

type Props = {
  /** Existing draft to continue; null starts a new one. */
  draft: Opportunity | null;
};

const LAST = STEPS.length - 1;

function stepFromQuery(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= STEPS.length ? n - 1 : null;
}

/**
 * Staged draft entry for an opportunity: one decision group per stage, saved as a draft on
 * the way, with a final review before it is sent for approval.
 *
 * Values typed in any stage are kept while moving between stages. A draft is stored by the
 * server as soon as it has a total quantity and a currency (the two values a draft always
 * needs); reopening it continues at the first stage that still needs attention.
 */
export function OpportunityForm({ draft }: Props) {
  const { t } = useTranslation("market");
  const router = useRouter();
  const locale = router.locale ?? "fa";
  const [values, setValues] = useState<FormValues>(() => initialValues(draft));
  const [draftId, setDraftId] = useState(draft?.opportunityId ?? null);
  const [rowVersion, setRowVersion] = useState(draft?.rowVersion ?? null);
  const [step, setStep] = useState(() => stepFromQuery(router.query.step) ?? (draft ? resumeStep(initialValues(draft)) : 0));
  const [reached, setReached] = useState(() => (draft ? LAST : 0));
  // Stages before the one a saved draft reopens at were already passed, so their gaps are shown.
  const [shown, setShown] = useState<Set<number>>(() => new Set(draft ? Array.from({ length: step }, (_, i) => i) : []));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<"save" | "next" | "submit" | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [savedOnce, setSavedOnce] = useState(false);
  const createKey = useRef<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const leaving = useRef(false);

  const problems = useMemo(() => draftProblems(values), [values]);
  const here = stepProblems(problems, step);
  const storable = canStore(values);

  // Leaving with unsaved values asks first, both for a browser unload and an in-app link.
  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const routeStart = (url: string, options: { shallow?: boolean }) => {
      if (leaving.current || options?.shallow) return;
      if (window.confirm(t("market:form.leaveConfirm"))) return;
      router.events.emit("routeChangeError");
      // Next.js cancels a navigation only when the handler throws.
      throw "Navigation cancelled: the draft has unsaved changes";
    };
    window.addEventListener("beforeunload", beforeUnload);
    router.events.on("routeChangeStart", routeStart);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      router.events.off("routeChangeStart", routeStart);
    };
  }, [dirty, router, t]);

  const set = <K extends FieldName>(key: K, value: FormValues[K]) => {
    setDirty(true);
    setValues((prev) => ({ ...prev, [key]: value }));
  };

  function go(next: number) {
    setStep(next);
    setReached((prev) => Math.max(prev, next));
    setError(null);
    // The stage is kept in the address so a reload or the back button returns to it.
    void router.replace({ pathname: router.pathname, query: { ...router.query, step: String(next + 1) } }, undefined, { shallow: true });
    // Focus moves to the stage heading so keyboard and screen-reader users land on the new stage.
    window.setTimeout(() => heading.current?.focus(), 0);
  }

  /**
   * A draft that has just been created continues at its own address, so a reload or a shared
   * link reopens the same draft instead of starting a second one.
   */
  function continueAt(id: string, target: number) {
    leaving.current = true;
    void router.replace(`/opportunities/${id}?edit=1&step=${target + 1}`);
  }

  /** Stores the draft. Returns the stored draft, or null when it could not be stored. */
  async function persist(): Promise<{ id: string; version: string; created?: boolean } | null> {
    const { input, invalid } = toDraftInput(values);
    if (invalid.length > 0) {
      const target = Math.min(...invalid.map(stepOf));
      setShown((prev) => new Set(prev).add(target));
      if (target !== step) go(target);
      return null;
    }
    try {
      if (draftId && rowVersion) {
        if (!dirty) return { id: draftId, version: rowVersion };
        const next = await marketApi.updateDraft(draftId, rowVersion, input);
        setRowVersion(next.rowVersion ?? null);
        setDirty(false);
        setSavedOnce(true);
        return { id: draftId, version: next.rowVersion ?? rowVersion };
      }
      // One key per new draft: a retry after a lost answer returns the same draft.
      createKey.current ??= newIdempotencyKey();
      const created = await marketApi.createDraft(input, createKey.current);
      createKey.current = null;
      setDraftId(created.opportunityId);
      setRowVersion(created.rowVersion ?? null);
      setDirty(false);
      setSavedOnce(true);
      return { id: created.opportunityId, version: created.rowVersion ?? "", created: true };
    } catch (err) {
      if (isMarketApiError(err) && err.code === "UNAUTHORIZED") {
        leaving.current = true;
        void router.replace("/auth/login?expired=1");
        return null;
      }
      const field = isMarketApiError(err) ? (err.details?.field as string | undefined) : undefined;
      if (field && stepOf(field) !== step) go(stepOf(field));
      setError(err);
      return null;
    }
  }

  async function next() {
    setShown((prev) => new Set(prev).add(step));
    if (Object.keys(here).length > 0) {
      const first = STEPS[step].fields.find((field) => here[field as FieldName]);
      const target = document.getElementById(`f-${first}`) ?? document.getElementById(`f-${first}-day`);
      target?.focus();
      return;
    }
    setBusy("next");
    setError(null);
    // Until the draft can exist on the server the values simply stay in the form.
    const stored: Awaited<ReturnType<typeof persist>> = storable ? await persist() : { id: "", version: "" };
    if (stored?.created) return continueAt(stored.id, step + 1);
    setBusy(null);
    if (stored) go(step + 1);
  }

  async function save() {
    setBusy("save");
    setError(null);
    const stored = await persist();
    if (stored?.created) return continueAt(stored.id, step);
    setBusy(null);
  }

  async function submit() {
    setShown(new Set(STEPS.map((_, i) => i)));
    if (Object.keys(problems).length > 0) return;
    setBusy("submit");
    setError(null);
    const stored = await persist();
    if (stored) {
      try {
        await marketApi.submitDraft(stored.id, stored.version);
        leaving.current = true;
        await router.replace(`/opportunities/${stored.id}`);
        return;
      } catch (err) {
        setError(err);
      }
    }
    setBusy(null);
  }

  const message = (field: FieldName) => {
    const code = (shown.has(stepOf(field)) || step === LAST) && problems[field];
    if (!code) return undefined;
    return code === "INVALID" ? t("market:form.invalidValue") : t(`market:problems.${code}`, { defaultValue: t("market:form.invalidValue") });
  };
  const tag = (field: FieldName) =>
    isRequired(field) ? { required: true, requiredLabel: t("market:required") } : { optionalLabel: t("market:optional") };

  const decimal = (field: DecimalField) =>
    applies(field, values) ? (
      <TextField
        id={`f-${field}`}
        label={t(`market:fields.${field}`)}
        helpText={t(`market:help.${field}`, { defaultValue: "" }) || undefined}
        {...tag(field)}
        inputMode="decimal"
        autoComplete="off"
        isolateLtr
        value={values[field]}
        error={message(field)}
        onChange={(event) => set(field, event.target.value)}
      />
    ) : null;
  const text = (field: "title" | "priceUnit" | "quantityUnit", maxLength: number) => (
    <TextField
      id={`f-${field}`}
      label={t(`market:fields.${field}`)}
      helpText={t(`market:help.${field}`, { defaultValue: "" }) || undefined}
      {...tag(field)}
      maxLength={maxLength}
      value={values[field]}
      error={message(field)}
      onChange={(event) => set(field, event.target.value)}
    />
  );
  const time = (field: TimeField) => (
    <DateTimeField
      id={`f-${field}`}
      label={t(`market:fields.${field}`)}
      required={isRequired(field)}
      value={values[field]}
      error={message(field)}
      onChange={(iso) => set(field, iso)}
    />
  );

  const earliest = isMarketApiError(error) && error.code === "START_TOO_SOON" ? (error.details?.earliestStart as string | undefined) : undefined;
  const serverProblems = isMarketApiError(error) ? (error.details?.problems as Array<{ field: string; code: string }> | undefined) : undefined;
  const key = STEPS[step].key;

  const show = (field: FieldName): string => {
    const value = values[field];
    if (typeof value === "boolean") return t(value ? "market:yes" : "market:no");
    if (!value) return "";
    if (field === "mode") return t(`market:mode.${value}`);
    if (field === "startTime" || field === "endTime" || field === "withdrawalDeadline") return formatInstant(value, locale);
    if (field === "title" || field === "priceUnit" || field === "quantityUnit" || field === "transactionCurrency") return value;
    const parsed = parseDecimal(value);
    return parsed ? formatDecimal(parsed, locale) : value;
  };

  return (
    <form
      className={styles.form}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (busy) return;
        if (step === LAST) void submit();
        else void next();
      }}
    >
      <nav aria-label={t("market:form.progress")}>
        <ol className={styles.steps}>
          {STEPS.map((item, index) => {
            const bad = shown.has(index) && Object.keys(stepProblems(problems, index)).length > 0;
            const state = index === step ? "current" : bad ? "attention" : index < reached ? "done" : "todo";
            return (
              <li key={item.key} className={styles.step} data-state={state}>
                <button type="button" aria-current={index === step ? "step" : undefined} disabled={index > reached || busy !== null} onClick={() => go(index)}>
                  <span className={styles.stepNumber} aria-hidden="true">{formatDecimal(String(index + 1), locale)}</span>
                  <span className={styles.stepName}>{t(`market:form.steps.${item.key}`)}</span>
                  {bad && index !== step ? <span className="visually-hidden"> {t("market:form.needsAttention")}</span> : null}
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      {error ? (
        <Alert tone="error">
          <ErrorText error={error} />
          {earliest ? ` ${t("market:form.earliestStart")} ${formatInstant(earliest, locale)}` : ""}
          {serverProblems ? (
            <ul className={styles.problemList}>
              {serverProblems.map((p) => (
                <li key={`${p.field}-${p.code}`}>{t(`market:fields.${p.field}`, { defaultValue: p.field })}: {t(`market:problems.${p.code}`, { defaultValue: p.code })}</li>
              ))}
            </ul>
          ) : null}
        </Alert>
      ) : null}

      <section className={styles.fieldset} aria-labelledby="step-title">
        <header>
          <p className={styles.stepCount}>
            {t("market:form.stepOf", { current: formatDecimal(String(step + 1), locale), total: formatDecimal(String(STEPS.length), locale) })}
          </p>
          <h2 id="step-title" ref={heading} tabIndex={-1} className={styles.stepTitle}>{t(`market:form.steps.${key}`)}</h2>
          <p className={styles.note}>{t(`market:form.intro.${key}`)}</p>
        </header>

        {key === "opportunity" ? (
          <>
            {text("title", 200)}
            <div className={styles.fieldGrid}>
              <label className={styles.control}>
                <span>{t("market:fields.mode")} <span className={styles.fieldTag}>{t("market:required")}</span></span>
                <select id="f-mode" value={values.mode} aria-invalid={message("mode") ? true : undefined} onChange={(event) => set("mode", event.target.value as FormValues["mode"])}>
                  <option value="">{t("market:form.choose")}</option>
                  <option value="auction">{t("market:mode.auction")}</option>
                  <option value="tender">{t("market:mode.tender")}</option>
                </select>
                {values.mode ? <small>{t(`market:help.mode_${values.mode}`)}</small> : null}
                {message("mode") ? <span className={styles.fieldError} role="alert">{message("mode")}</span> : null}
              </label>
              <label className={styles.control}>
                <span>{t("market:fields.divisible")}</span>
                <select id="f-divisible" value={values.divisible ? "yes" : "no"} onChange={(event) => set("divisible", event.target.value === "yes")}>
                  <option value="yes">{t("market:divisible.yes")}</option>
                  <option value="no">{t("market:divisible.no")}</option>
                </select>
                <small>{t(values.divisible ? "market:help.divisible_yes" : "market:help.divisible_no")}</small>
              </label>
            </div>
          </>
        ) : null}

        {key === "quantity" ? (
          <div className={styles.fieldGrid}>
            {decimal("quantityCap")}
            {text("quantityUnit", 30)}
            {decimal("minimumQuantity")}
            {decimal("quantityStep")}
          </div>
        ) : null}

        {key === "pricing" ? (
          <div className={styles.fieldGrid}>
            <TextField
              id="f-transactionCurrency"
              label={t("market:fields.transactionCurrency")}
              helpText={t("market:help.transactionCurrency")}
              required
              requiredLabel={t("market:required")}
              isolateLtr
              maxLength={3}
              value={values.transactionCurrency}
              error={message("transactionCurrency")}
              onChange={(event) => set("transactionCurrency", event.target.value.toUpperCase())}
            />
            {text("priceUnit", 30)}
            {decimal("basePrice")}
            {decimal("priceStep")}
            {decimal("maxPriceStep")}
          </div>
        ) : null}

        {key === "rules" ? (
          <>
            {/* The two weights are one decision (they must add up to 100), so they share a row. */}
            <div className={styles.fieldGrid}>
              {decimal("priceWeight")}
              {decimal("quantityWeight")}
            </div>
            <p className={styles.note}>{t("market:form.weightsNote")}</p>
            {values.divisible ? (
              <>
                <div className={styles.fieldGrid}>
                  {decimal("minAllocationQuantity")}
                  {decimal("minTotalAllocation")}
                  <TextField
                    id="f-maxWinnerCount"
                    label={t("market:fields.maxWinnerCount")}
                    optionalLabel={t("market:optional")}
                    inputMode="numeric"
                    isolateLtr
                    value={values.maxWinnerCount}
                    error={message("maxWinnerCount")}
                    onChange={(event) => set("maxWinnerCount", event.target.value)}
                  />
                </div>
                <Check id="f-fullCompletionRequired" label={t("market:fields.fullCompletionRequired")} checked={values.fullCompletionRequired} onChange={(checked) => set("fullCompletionRequired", checked)} />
              </>
            ) : (
              <p className={styles.note}>{t("market:form.indivisibleRules")}</p>
            )}
            <Check id="f-automaticExtensionEnabled" label={t("market:form.extensionLabel")} checked={values.automaticExtensionEnabled} onChange={(checked) => set("automaticExtensionEnabled", checked)} />
          </>
        ) : null}

        {key === "schedule" ? (
          <>
            <div className={styles.dateGrid}>
              {time("startTime")}
              {time("endTime")}
              {time("withdrawalDeadline")}
            </div>
            <p className={styles.note}>{t("market:form.scheduleNote")}</p>
          </>
        ) : null}

        {key === "review" ? (
          <div className={styles.stack}>
            {STEPS.slice(0, LAST).map((item, index) => (
              <section key={item.key} className={styles.reviewGroup} aria-labelledby={`review-${item.key}`}>
                <header className={styles.reviewHeader}>
                  <h3 id={`review-${item.key}`}>{t(`market:form.steps.${item.key}`)}</h3>
                  <button type="button" className={styles.textButton} onClick={() => go(index)}>
                    {t("market:form.edit")}<span className="visually-hidden"> {t(`market:form.steps.${item.key}`)}</span>
                  </button>
                </header>
                <dl className={styles.terms}>
                  {(item.fields as readonly FieldName[]).filter((field) => applies(field, values)).map((field) => (
                    <div key={field} className={styles.term}>
                      <dt>{t(`market:fields.${field}`)}</dt>
                      <dd>
                        {problems[field] ? <span className={styles.reviewMissing}>{message(field)}</span>
                          : field === "divisible" ? t(values.divisible ? "market:divisible.yes" : "market:divisible.no")
                          : show(field) ? <bdi>{show(field)}</bdi> : <span className={styles.reviewEmpty}>{t("market:form.notSet")}</span>}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
            {Object.keys(problems).length > 0 ? <Alert tone="warning">{t("market:form.reviewIncomplete")}</Alert> : null}
            <Alert tone="info" title={t("market:form.lockTitle")}>
              <ul className={styles.problemList}>
                <li>{t("market:form.lockPending")}</li>
                <li>{t("market:form.lockCurrency")}</li>
                <li>{t("market:form.lockStart")}</li>
              </ul>
            </Alert>
          </div>
        ) : null}
      </section>

      <div className={styles.wizardActions}>
        {step > 0 ? <Button variant="secondary" disabled={busy !== null} onClick={() => go(step - 1)}>{t("market:form.back")}</Button> : null}
        {step < LAST ? (
          <Button type="submit" loading={busy === "next"} disabled={busy !== null && busy !== "next"}>{t("market:form.next")}</Button>
        ) : (
          <Button type="submit" loading={busy === "submit"} disabled={(busy !== null && busy !== "submit") || Object.keys(problems).length > 0}>
            {t("market:actions.submitForApproval")}
          </Button>
        )}
        <Button variant="tertiary" loading={busy === "save"} disabled={!storable || (busy !== null && busy !== "save") || (!dirty && draftId !== null)} onClick={() => void save()}>
          {t("market:actions.saveDraft")}
        </Button>
        <span className={styles.saveState} role="status">
          {!storable ? t("market:form.saveNeeds") : dirty ? t("market:form.unsaved") : savedOnce || draftId ? t("market:form.saved") : ""}
        </span>
      </div>
    </form>
  );
}
