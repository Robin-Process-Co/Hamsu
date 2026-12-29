import { useRouter } from "next/router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "next-i18next/pages";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { TextAreaField, TextField } from "@/components/ui/TextField";
import { useKeepsTypedText } from "@/lib/auth/sessionHold";
import { isMarketApiError, marketApi, newIdempotencyKey } from "@/lib/market/api";
import {
  allowedPackaging, allowedUnits, attributeProblems, categoryTree, documentGaps, findCategory, formatDay, labelOf,
  organizerAttributes, productName, requirementsFor, specificationText,
} from "@/lib/market/catalog";
import {
  applies, canStore, draftProblems, initialValues, isRequired, resumeStep, stepOf, stepProblems, STEPS, toDraftInput,
  type DecimalField, type FieldName, type FormValues, type TimeField, blockingFields, IMMEDIATE_PROBLEMS } from "@/lib/market/draft";
import { formatDecimal, parseDecimal } from "@/lib/market/decimal";
import { scheduleRefusalDetail } from "@/lib/market/schedule-refusal";
import { formatInstant } from "@/lib/market/time";
import type { DocumentLimits, Catalog, MarketDocument, Opportunity, OpportunityDocumentRequirement } from "@/lib/market/types";
import { useLoad } from "@/lib/market/useLoad";
import { DocumentManager } from "./DocumentManager";
import { Check, DateTimeField, DayField, SelectField } from "./MarketFields";
import { ErrorText } from "./MarketParts";
import { SpecificationFields } from "./SpecificationFields";
import styles from "./market.module.css";

export { toDraftInput } from "@/lib/market/draft";

type Props = {
  /** Existing draft to continue; null starts a new one. */
  draft: Opportunity | null;
};

const LAST = STEPS.length - 1;

/** Optional product and delivery fields: the review lists them only when they hold a value. */
const QUIET_WHEN_EMPTY: readonly FieldName[] = [
  "productId", "packagingCode", "standardReference", "producer", "deliveryScope", "deliveryBasisCode", "deliveryCountry",
  "deliveryProvince", "deliveryCity", "deliveryLocation", "deliveryStart", "deliveryEnd", "partialDeliveryAllowed",
  "inspectionRequirements", "qualityCertificates", "goodsPaymentTerms",
];
const DELIVERY_FIELDS = STEPS[4].fields.slice(3) as readonly FieldName[];
type TextName = "title" | "standardReference" | "producer" | "deliveryCountry" | "deliveryProvince" | "deliveryCity" | "deliveryLocation";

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
  useKeepsTypedText(dirty, true);
  const [busy, setBusy] = useState<"save" | "next" | "submit" | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [savedOnce, setSavedOnce] = useState(false);
  const createKey = useRef<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const leaving = useRef(false);

  const catalogLoad = useLoad<Catalog>(() => marketApi.getCatalog(), []);
  const catalog = catalogLoad.data;
  const documentLoad = useLoad<{ items: MarketDocument[]; limits?: DocumentLimits }>(draftId ? () => marketApi.listDocuments(draftId) : null, [draftId]);
  const documents = documentLoad.data?.items ?? [];
  const category = findCategory(catalog, values.categoryId);
  const template = category?.template ?? null;
  const attributes = organizerAttributes(template);
  const organizerDocuments = requirementsFor(template, values.documentRequirements, "organizer");
  const gaps = documentGaps(organizerDocuments, documents);

  const problems = useMemo(() => draftProblems(values, catalog), [values, catalog]);
  const specProblems = useMemo(
    () => attributeProblems(organizerAttributes(findCategory(catalog, values.categoryId)?.template ?? null), values.specifications, true).problems,
    [catalog, values.categoryId, values.specifications],
  );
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

  /**
   * A category decides the product list, the units, the packaging and the attributes, so
   * choosing another one clears the choices that belong to the previous category.
   */
  function chooseCategory(categoryId: string) {
    const next = findCategory(catalog, categoryId)?.template ?? null;
    const keep = (code: string, allowed: Array<{ code: string }>) => (allowed.some((entry) => entry.code === code) ? code : "");
    setDirty(true);
    setValues((prev) => ({
      ...prev,
      categoryId,
      productId: "",
      specifications: {},
      quantityUnit: catalog ? keep(prev.quantityUnit, allowedUnits(catalog, next, "quantity")) : prev.quantityUnit,
      priceUnit: catalog ? keep(prev.priceUnit, allowedUnits(catalog, next, "price")) : prev.priceUnit,
      packagingCode: catalog ? keep(prev.packagingCode, allowedPackaging(catalog, next)) : prev.packagingCode,
    }));
  }

  const setRequirements = (next: OpportunityDocumentRequirement[]) => set("documentRequirements", next);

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
    const { input, invalid } = toDraftInput(values, catalog);
    // D-235: a quantity off the step is never stored; the organizer corrects it, nothing is rounded.
    const blocking = blockingFields(problems);
    if (blocking.length > 0) {
      const target = stepOf(blocking[0]);
      if (target !== step) go(target);
      window.setTimeout(() => document.getElementById(`f-${blocking[0]}`)?.focus(), 0);
      return null;
    }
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
    if (Object.keys(problems).length > 0 || gaps.missing.length > 0 || gaps.unclean > 0) return;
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
        // The refusal is shown at the stage it is about, where the value can be corrected.
        const field = isMarketApiError(err) ? err.details?.field : undefined;
        if (typeof field === "string" && stepOf(field) !== step) go(stepOf(field));
        setError(err);
      }
    }
    setBusy(null);
  }

  const message = (field: FieldName) => {
    // A quantity off the step is said at once, on the field, also when it is the step that changed (D-235).
    const code = (shown.has(stepOf(field)) || step === LAST || IMMEDIATE_PROBLEMS.includes(problems[field] ?? "")) && problems[field];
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
  const text = (field: TextName, maxLength: number) => (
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
  const unit = (field: "quantityUnit" | "priceUnit", kind: "quantity" | "price") => {
    const allowed = catalog ? allowedUnits(catalog, template, kind) : [];
    // A unit kept from an earlier save stays visible, marked as no longer available.
    const stale = values[field] && !allowed.some((u) => u.code === values[field]);
    return (
      <SelectField
        id={`f-${field}`}
        label={t(`market:fields.${field}`)}
        tag={t("market:required")}
        help={!values.categoryId ? t("market:form.unitNeedsCategory") : t(`market:help.${field}`, { defaultValue: "" }) || undefined}
        placeholder={t("market:form.choose")}
        value={values[field]}
        error={message(field)}
        onChange={(code) => set(field, code)}
        options={[
          ...allowed.map((u) => ({ value: u.code, label: `${labelOf(u, locale)} (${u.code})` })),
          ...(stale ? [{ value: values[field], label: `${values[field]} — ${t("market:form.unavailable")}` }] : []),
        ]}
      />
    );
  };
  const day = (field: "deliveryStart" | "deliveryEnd") => (
    <DayField id={`f-${field}`} label={t(`market:fields.${field}`)} value={values[field]} error={message(field)} onChange={(iso) => set(field, iso)} />
  );
  const area = (field: "inspectionRequirements" | "qualityCertificates" | "goodsPaymentTerms") => (
    <TextAreaField
      id={`f-${field}`}
      label={t(`market:fields.${field}`)}
      optionalLabel={t("market:optional")}
      maxLength={2000}
      rows={2}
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
  const scheduleDetail = isMarketApiError(error)
    ? scheduleRefusalDetail(error.code, error.details, (key, v) => String(t(key, { day: v?.day, open: v?.open, close: v?.close, zone: v?.zone })), locale)
    : null;
  const serverProblems = isMarketApiError(error) ? (error.details?.problems as Array<{ field: string; code: string }> | undefined) : undefined;
  const key = STEPS[step].key;
  const deliveryOpen = DELIVERY_FIELDS.some((field) => values[field] !== "" || problems[field]);
  const productDetailOpen = Boolean(values.packagingCode || values.standardReference || values.producer || problems.packagingCode);
  /** Names a server problem: a fixed field, an attribute of the template, or a requested document. */
  const problemSubject = (field: string): string => {
    const [group, name] = field.split(".");
    if (group === "specifications" && name) return labelOf(attributes.find((a) => a.key === name), locale) || t("market:fields.specifications");
    if ((group === "documents" || group === "documentRequirements") && name) {
      return labelOf(organizerDocuments.find((d) => d.key === name), locale) || t("market:documents.title");
    }
    return t(`market:fields.${field}`, { defaultValue: field });
  };

  const show = (field: FieldName): string => {
    const value = values[field];
    if (typeof value === "boolean") return t(value ? "market:yes" : "market:no");
    if (!value || typeof value !== "string") return "";
    if (field === "categoryId") return labelOf(category, locale) || t("market:form.unavailable");
    if (field === "productId") {
      const product = catalog?.products.find((p) => p.productId === value);
      return product ? productName(product, locale) : t("market:form.unavailable");
    }
    if (field === "packagingCode") return labelOf(catalog?.packaging.find((p) => p.code === value), locale) || value;
    if (field === "quantityUnit" || field === "priceUnit") return labelOf(catalog?.units.find((u) => u.code === value), locale) || value;
    if (field === "deliveryScope") return t(`market:delivery.scope.${value}`);
    if (field === "deliveryBasisCode") return labelOf(catalog?.deliveryBases.find((b) => b.code === value), locale) || value;
    if (field === "partialDeliveryAllowed") return t(value === "yes" ? "market:delivery.partialYes" : "market:delivery.partialNo");
    if (field === "deliveryStart" || field === "deliveryEnd") return formatDay(value, locale);
    if (QUIET_WHEN_EMPTY.includes(field)) return value;
    if (field === "mode") return t(`market:mode.${value}`);
    if (field === "startTime" || field === "endTime" || field === "withdrawalDeadline") return formatInstant(value, locale);
    if (field === "title" || field === "transactionCurrency") return value;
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
          {scheduleDetail ? ` ${scheduleDetail}` : ""}
          {serverProblems ? (
            <ul className={styles.problemList}>
              {serverProblems.map((p) => (
                <li key={`${p.field}-${p.code}`}>{problemSubject(p.field)}: {t(`market:problems.${p.code}`, { defaultValue: p.code })}</li>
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
            {catalogLoad.error ? <Alert tone="warning">{t("market:form.catalogUnavailable")}</Alert> : null}
            <div className={styles.fieldGrid}>
              <SelectField
                id="f-categoryId"
                label={t("market:fields.categoryId")}
                tag={t("market:required")}
                help={category ? (locale === "fa" ? category.descriptionFa : category.descriptionEn) || undefined : t("market:help.categoryId")}
                placeholder={t(catalog ? "market:form.choose" : "market:loading")}
                disabled={!catalog}
                value={values.categoryId}
                error={message("categoryId")}
                onChange={chooseCategory}
                options={[
                  ...(catalog ? categoryTree(catalog) : []).map(({ category: c, depth }) => ({ value: c.categoryId, label: `${"— ".repeat(depth)}${labelOf(c, locale)}` })),
                  ...(values.categoryId && catalog && !category ? [{ value: values.categoryId, label: t("market:form.unavailable") }] : []),
                ]}
              />
              {values.categoryId && catalog ? (
                <SelectField
                  id="f-productId"
                  label={t("market:fields.productId")}
                  tag={t("market:optional")}
                  help={t("market:help.productId")}
                  placeholder={t("market:form.notSpecified")}
                  value={values.productId}
                  error={message("productId")}
                  onChange={(id) => set("productId", id)}
                  options={[
                    ...catalog.products.filter((p) => p.categoryId === values.categoryId).map((p) => ({ value: p.productId, label: productName(p, locale) })),
                    ...(values.productId && !catalog.products.some((p) => p.productId === values.productId) ? [{ value: values.productId, label: t("market:form.unavailable") }] : []),
                  ]}
                />
              ) : null}
            </div>
            {values.categoryId && template && attributes.length > 0 ? (
              <details className={styles.disclosure} open>
                <summary>
                  {t("market:spec.title")}
                  <small>{t("market:spec.count", { n: formatDecimal(String(attributes.length), locale) })}</small>
                </summary>
                <div className={styles.disclosureBody}>
                  <p className={styles.note}>{t("market:spec.intro")}</p>
                  <SpecificationFields
                    idPrefix="f-spec"
                    attributes={attributes}
                    values={values.specifications}
                    problems={shown.has(0) ? specProblems : Object.fromEntries(Object.entries(specProblems).filter(([, code]) => code !== "REQUIRED"))}
                    documents={documents}
                    onChange={(attribute, value) => set("specifications", { ...values.specifications, [attribute]: value })}
                  />
                </div>
              </details>
            ) : null}
            {values.categoryId && catalog ? (
              <details className={styles.disclosure} open={productDetailOpen || undefined}>
                <summary>{t("market:form.productDetails")} <small>{t("market:optional")}</small></summary>
                <div className={styles.disclosureBody}>
                  <div className={styles.fieldGrid}>
                    <SelectField
                      id="f-packagingCode"
                      label={t("market:fields.packagingCode")}
                      placeholder={t("market:form.notSpecified")}
                      value={values.packagingCode}
                      error={message("packagingCode")}
                      onChange={(code) => set("packagingCode", code)}
                      options={allowedPackaging(catalog, template).map((p) => ({ value: p.code, label: labelOf(p, locale) }))}
                    />
                    {text("standardReference", 300)}
                    {text("producer", 200)}
                  </div>
                </div>
              </details>
            ) : null}
          </>
        ) : null}

        {key === "quantity" ? (
          <div className={styles.fieldGrid}>
            {decimal("quantityCap")}
            {unit("quantityUnit", "quantity")}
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
            {unit("priceUnit", "price")}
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
            <details className={styles.disclosure} open={deliveryOpen || undefined}>
              <summary>{t("market:delivery.title")} <small>{t("market:optional")}</small></summary>
              <div className={styles.disclosureBody}>
                <p className={styles.note}>{t("market:delivery.informational")}</p>
                <div className={styles.fieldGrid}>
                  <SelectField
                    id="f-deliveryScope"
                    label={t("market:fields.deliveryScope")}
                    placeholder={t("market:form.notSpecified")}
                    value={values.deliveryScope}
                    onChange={(scope) => {
                      setDirty(true);
                      setValues((prev) => ({ ...prev, deliveryScope: scope as FormValues["deliveryScope"], deliveryBasisCode: "" }));
                    }}
                    options={[
                      { value: "domestic", label: t("market:delivery.scope.domestic") },
                      { value: "international", label: t("market:delivery.scope.international") },
                    ]}
                  />
                  {values.deliveryScope ? (
                    <SelectField
                      id="f-deliveryBasisCode"
                      label={t("market:fields.deliveryBasisCode")}
                      placeholder={t("market:form.notSpecified")}
                      value={values.deliveryBasisCode}
                      error={message("deliveryBasisCode")}
                      onChange={(code) => set("deliveryBasisCode", code)}
                      options={(catalog?.deliveryBases ?? []).filter((b) => b.scope === values.deliveryScope).map((b) => ({ value: b.code, label: labelOf(b, locale) }))}
                    />
                  ) : null}
                  {text("deliveryCountry", 100)}
                  {text("deliveryProvince", 100)}
                  {text("deliveryCity", 100)}
                  {text("deliveryLocation", 300)}
                </div>
                <div className={styles.dateGrid}>
                  {day("deliveryStart")}
                  {day("deliveryEnd")}
                </div>
                <SelectField
                  id="f-partialDeliveryAllowed"
                  label={t("market:fields.partialDeliveryAllowed")}
                  placeholder={t("market:form.notSpecified")}
                  value={values.partialDeliveryAllowed}
                  onChange={(choice) => set("partialDeliveryAllowed", choice as FormValues["partialDeliveryAllowed"])}
                  options={[{ value: "yes", label: t("market:delivery.partialYes") }, { value: "no", label: t("market:delivery.partialNo") }]}
                />
                {area("inspectionRequirements")}
                {area("qualityCertificates")}
                {area("goodsPaymentTerms")}
              </div>
            </details>
          </>
        ) : null}

        {key === "review" ? (
          <div className={styles.stack}>
            <section className={styles.reviewGroup} aria-labelledby="review-documents">
              <header className={styles.reviewHeader}>
                <h3 id="review-documents">{t("market:documents.title")}</h3>
              </header>
              {draftId ? (
                <DocumentManager limits={documentLoad.data?.limits} opportunityId={draftId} kind="opportunity" requirements={organizerDocuments} documents={documents} editable onChanged={() => void documentLoad.reload()} />
              ) : (
                <p className={styles.note}>{t("market:documents.needsDraft")}</p>
              )}
              <details className={styles.disclosure} open={values.documentRequirements.length > 0 || undefined}>
                <summary>
                  {t("market:documents.askParticipants")}
                  <small>{t("market:optional")}</small>
                </summary>
                <div className={styles.disclosureBody}>
                  <p className={styles.note}>{t("market:documents.askIntro")}</p>
                  {requirementsFor(template, [], "participant").length > 0 ? (
                    <p className={styles.note}>
                      {t("market:documents.fromCategory")} {requirementsFor(template, [], "participant").map((d) => labelOf(d, locale)).join(locale === "fa" ? "، " : ", ")}
                    </p>
                  ) : null}
                  {values.documentRequirements.map((requirement, index) => (
                    <div key={requirement.key} className={styles.requirementRow}>
                      <TextField id={`f-req-${requirement.key}-fa`} label={t("market:documents.nameFa")} maxLength={150} value={requirement.labelFa} onChange={(event) => setRequirements(values.documentRequirements.map((r, i) => (i === index ? { ...r, labelFa: event.target.value } : r)))} />
                      <TextField id={`f-req-${requirement.key}-en`} label={t("market:documents.nameEn")} maxLength={150} isolateLtr value={requirement.labelEn} onChange={(event) => setRequirements(values.documentRequirements.map((r, i) => (i === index ? { ...r, labelEn: event.target.value } : r)))} />
                      <Check id={`f-req-${requirement.key}-required`} label={t("market:documents.mandatory")} checked={requirement.required} onChange={(checked) => setRequirements(values.documentRequirements.map((r, i) => (i === index ? { ...r, required: checked } : r)))} />
                      <button type="button" className={styles.textButton} onClick={() => setRequirements(values.documentRequirements.filter((_, i) => i !== index))}>
                        {t("market:documents.remove")}<span className="visually-hidden"> {requirement.labelFa || requirement.labelEn}</span>
                      </button>
                    </div>
                  ))}
                  <div>
                    <Button
                      variant="secondary"
                      disabled={values.documentRequirements.length >= 20}
                      onClick={() => setRequirements([
                        ...values.documentRequirements,
                        { key: `doc_${Math.random().toString(36).slice(2, 10)}`, labelFa: "", labelEn: "", party: "participant", required: false },
                      ])}
                    >
                      {t("market:documents.addRequest")}
                    </Button>
                  </div>
                </div>
              </details>
            </section>
            {STEPS.slice(0, LAST).map((item, index) => (
              <section key={item.key} className={styles.reviewGroup} aria-labelledby={`review-${item.key}`}>
                <header className={styles.reviewHeader}>
                  <h3 id={`review-${item.key}`}>{t(`market:form.steps.${item.key}`)}</h3>
                  <button type="button" className={styles.textButton} onClick={() => go(index)}>
                    {t("market:form.edit")}<span className="visually-hidden"> {t(`market:form.steps.${item.key}`)}</span>
                  </button>
                </header>
                <dl className={styles.terms}>
                  {(item.fields as readonly FieldName[])
                    .filter((field) => field !== "specifications" && applies(field, values))
                    .filter((field) => !QUIET_WHEN_EMPTY.includes(field) || problems[field] || show(field))
                    .map((field) => (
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
                {item.key === "opportunity" && attributes.length > 0 ? (
                  <div className={styles.tableWrap} role="region" aria-label={t("market:spec.title")} tabIndex={0}>
                    <table className={`${styles.table} ${styles.specTable}`}>
                      <thead>
                        <tr>
                          <th scope="col">{t("market:spec.attribute")}</th>
                          <th scope="col">{t("market:spec.value")}</th>
                          <th scope="col">{t("market:spec.unit")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {attributes.map((a) => {
                          const shownValue = specProblems[a.key]
                            ? ""
                            : specificationText({ ...a, value: values.specifications[a.key] }, locale, t("market:yes"), t("market:no"), t("market:spec.to"));
                          return (
                            <tr key={a.key}>
                              <th scope="row">{labelOf(a, locale)}</th>
                              <td>
                                {specProblems[a.key] ? <span className={styles.reviewMissing}>{t(`market:problems.${specProblems[a.key]}`, { defaultValue: t("market:form.invalidValue") })}</span>
                                  : shownValue ? <bdi>{shownValue}</bdi> : <span className={styles.reviewEmpty}>{t("market:form.notSet")}</span>}
                              </td>
                              <td>{a.unitLabel ? <span className="ltr-isolate">{a.unitLabel}</span> : "—"}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </section>
            ))}
            {Object.keys(problems).length > 0 ? <Alert tone="warning">{t("market:form.reviewIncomplete")}</Alert> : null}
            {gaps.missing.length > 0 ? <Alert tone="warning">{t("market:documents.missingRequired")}</Alert> : null}
            {gaps.missing.length === 0 && gaps.unclean > 0 ? <Alert tone="warning">{t("market:documents.notClean")}</Alert> : null}
            <Alert tone="info" title={t("market:form.lockTitle")}>
              <ul className={styles.problemList}>
                <li>{t("market:form.lockPending")}</li>
                <li>{t("market:form.lockCurrency")}</li>
                <li>{t("market:form.lockStart")}</li>
                <li>{t("market:form.lockSpecification")}</li>
              </ul>
            </Alert>
          </div>
        ) : null}
      </section>

      <div className={styles.wizardActions}>
        {step > 0 ? <Button variant="secondary" disabled={busy !== null} onClick={() => go(step - 1)}>{t("market:form.back")}</Button> : null}
        {step < LAST ? (
          <Button type="submit" loading={busy === "next"} disabled={busy !== null && busy !== "next"}>
            {/* The label promises a save only when this step will really store the draft. */}
            {t(storable && (dirty || !draftId) ? "market:form.saveAndNext" : "market:form.next")}
          </Button>
        ) : (
          <Button type="submit" loading={busy === "submit"} disabled={(busy !== null && busy !== "submit") || Object.keys(problems).length > 0 || gaps.missing.length > 0 || gaps.unclean > 0}>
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
