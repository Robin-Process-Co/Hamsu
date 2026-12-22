import { useRouter } from "next/router";
import { useRef, useState } from "react";
import { useTranslation } from "next-i18next/pages";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { CheckboxField, TextField } from "@/components/ui/TextField";
import { isMarketApiError, marketApi, newIdempotencyKey } from "@/lib/market/api";
import { parseDecimal } from "@/lib/market/decimal";
import { formatInstant, fromPlatformInput, toPlatformInput } from "@/lib/market/time";
import type { DraftInput, Opportunity } from "@/lib/market/types";
import { ErrorText } from "./MarketParts";
import styles from "./market.module.css";

const DECIMAL_FIELDS = [
  "quantityCap", "minimumQuantity", "quantityStep", "basePrice", "priceStep", "maxPriceStep",
  "priceWeight", "quantityWeight", "minAllocationQuantity", "minTotalAllocation",
] as const;
const TIME_FIELDS = ["startTime", "endTime", "withdrawalDeadline"] as const;
type DecimalField = (typeof DECIMAL_FIELDS)[number];
type TimeField = (typeof TIME_FIELDS)[number];

type FormValues = Record<DecimalField | TimeField, string> & {
  title: string;
  mode: "" | "auction" | "tender";
  divisible: boolean;
  transactionCurrency: string;
  priceUnit: string;
  quantityUnit: string;
  maxWinnerCount: string;
  fullCompletionRequired: boolean;
  automaticExtensionEnabled: boolean;
};

function initialValues(item: Opportunity | null): FormValues {
  const text = (value: string | null | undefined) => value ?? "";
  return {
    title: text(item?.title),
    mode: item?.mode ?? "",
    divisible: item?.divisible ?? true,
    transactionCurrency: item?.transactionCurrency ?? "IRR",
    priceUnit: text(item?.priceUnit),
    quantityUnit: text(item?.quantityUnit),
    quantityCap: text(item?.quantityCap),
    minimumQuantity: text(item?.minimumQuantity),
    quantityStep: text(item?.quantityStep),
    basePrice: text(item?.basePrice),
    priceStep: text(item?.priceStep),
    maxPriceStep: text(item?.maxPriceStep),
    priceWeight: text(item?.priceWeight),
    quantityWeight: text(item?.quantityWeight),
    minAllocationQuantity: text(item?.minAllocationQuantity),
    minTotalAllocation: text(item?.minTotalAllocation),
    maxWinnerCount: item?.maxWinnerCount ? String(item.maxWinnerCount) : "",
    fullCompletionRequired: item?.fullCompletionRequired ?? false,
    automaticExtensionEnabled: item?.automaticExtensionEnabled ?? false,
    startTime: toPlatformInput(item?.startTime),
    endTime: toPlatformInput(item?.endTime),
    withdrawalDeadline: toPlatformInput(item?.withdrawalDeadline),
  };
}

/** Turns the form into the API payload, or returns the fields whose text is not a valid value. */
export function toDraftInput(values: FormValues): { input: DraftInput; invalid: string[] } {
  const invalid: string[] = [];
  const input: DraftInput = {
    title: values.title.trim() || null,
    mode: values.mode || null,
    divisible: values.divisible,
    transactionCurrency: values.transactionCurrency.trim().toUpperCase(),
    priceUnit: values.priceUnit.trim() || null,
    quantityUnit: values.quantityUnit.trim() || null,
    fullCompletionRequired: values.fullCompletionRequired,
    automaticExtensionEnabled: values.automaticExtensionEnabled,
  };
  if (!/^[A-Z]{3}$/.test(input.transactionCurrency ?? "")) invalid.push("transactionCurrency");
  for (const field of DECIMAL_FIELDS) {
    const raw = values[field].trim();
    if (!raw) {
      if (field === "quantityCap") invalid.push(field);
      else input[field] = null;
      continue;
    }
    const parsed = parseDecimal(raw);
    if (parsed === null) invalid.push(field);
    else (input as Record<string, unknown>)[field] = parsed;
  }
  for (const field of TIME_FIELDS) {
    const raw = values[field];
    if (!raw) {
      input[field] = null;
      continue;
    }
    const iso = fromPlatformInput(raw);
    if (iso === null) invalid.push(field);
    else input[field] = iso;
  }
  const winners = values.maxWinnerCount.trim();
  if (!winners) input.maxWinnerCount = null;
  else if (/^[1-9]\d{0,5}$/.test(parseDecimal(winners) ?? "")) input.maxWinnerCount = Number(parseDecimal(winners));
  else invalid.push("maxWinnerCount");
  return { input, invalid };
}

type Props = {
  /** Existing draft to edit; null creates a new one. */
  draft: Opportunity | null;
  onSaved?: (item: Opportunity) => void;
};

/**
 * Draft form for an opportunity. It contains only the fields the documents define
 * (competition-rules.md §3, opportunity-publishing.md); product specification, delivery and
 * attachment sections are not defined yet and are therefore not shown.
 * Saving never submits: submission for approval is a separate action on the draft page.
 */
export function OpportunityForm({ draft, onSaved }: Props) {
  const { t } = useTranslation("market");
  const router = useRouter();
  const locale = router.locale ?? "fa";
  const [values, setValues] = useState<FormValues>(() => initialValues(draft));
  const [rowVersion, setRowVersion] = useState(draft?.rowVersion ?? null);
  const [invalid, setInvalid] = useState<string[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const createKey = useRef<string | null>(null);

  const set = <K extends keyof FormValues>(key: K, value: FormValues[K]) => {
    setSaved(false);
    setValues((prev) => ({ ...prev, [key]: value }));
  };
  const fieldError = (field: string) => (invalid.includes(field) ? t("market:form.invalidValue") : undefined);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    const { input, invalid: bad } = toDraftInput(values);
    setInvalid(bad);
    setError(null);
    setSaved(false);
    if (bad.length > 0) return;
    setSaving(true);
    try {
      if (draft && rowVersion) {
        const next = await marketApi.updateDraft(draft.opportunityId, rowVersion, input);
        setRowVersion(next.rowVersion ?? null);
        setSaved(true);
        onSaved?.(next);
      } else {
        // One key per new draft: a retry after a lost answer returns the same draft.
        createKey.current ??= newIdempotencyKey();
        const created = await marketApi.createDraft(input, createKey.current);
        createKey.current = null;
        await router.replace(`/opportunities/${created.opportunityId}`);
      }
    } catch (err) {
      if (isMarketApiError(err) && err.code === "UNAUTHORIZED") {
        void router.replace("/auth/login?expired=1");
        return;
      }
      setError(err);
    } finally {
      setSaving(false);
    }
  }

  const decimal = (field: DecimalField, required = false) => (
    <TextField
      id={`f-${field}`}
      label={t(`market:fields.${field}`)}
      helpText={t(`market:help.${field}`, { defaultValue: "" }) || undefined}
      required={required}
      requiredLabel={t("market:required")}
      optionalLabel={required ? undefined : t("market:optional")}
      inputMode="decimal"
      autoComplete="off"
      isolateLtr
      value={values[field]}
      error={fieldError(field)}
      onChange={(event) => set(field, event.target.value)}
    />
  );
  const time = (field: TimeField) => (
    <TextField
      id={`f-${field}`}
      label={t(`market:fields.${field}`)}
      type="datetime-local"
      isolateLtr
      optionalLabel={field === "withdrawalDeadline" ? t("market:optional") : undefined}
      helpText={
        values[field] && fromPlatformInput(values[field])
          ? `${t("market:form.platformTime")}: ${formatInstant(fromPlatformInput(values[field]), locale)}`
          : t("market:form.platformTime")
      }
      value={values[field]}
      error={fieldError(field)}
      onChange={(event) => set(field, event.target.value)}
    />
  );

  return (
    <form className={styles.form} onSubmit={save} noValidate>
      {error ? <Alert tone="error"><ErrorText error={error} /></Alert> : null}
      {saved ? <Alert tone="success">{t("market:form.saved")}</Alert> : null}

      <fieldset className={styles.fieldset}>
        <legend>{t("market:form.basics")}</legend>
        <TextField
          id="f-title"
          label={t("market:fields.title")}
          value={values.title}
          maxLength={200}
          onChange={(event) => set("title", event.target.value)}
        />
        <div className={styles.fieldGrid}>
          <label className={styles.control}>
            <span>{t("market:fields.mode")}</span>
            <select value={values.mode} onChange={(event) => set("mode", event.target.value as FormValues["mode"])}>
              <option value="">{t("market:form.choose")}</option>
              <option value="auction">{t("market:mode.auction")}</option>
              <option value="tender">{t("market:mode.tender")}</option>
            </select>
            <small>{values.mode ? t(`market:help.mode_${values.mode}`) : ""}</small>
          </label>
          <label className={styles.control}>
            <span>{t("market:fields.divisible")}</span>
            <select value={values.divisible ? "yes" : "no"} onChange={(event) => set("divisible", event.target.value === "yes")}>
              <option value="yes">{t("market:divisible.yes")}</option>
              <option value="no">{t("market:divisible.no")}</option>
            </select>
          </label>
          <TextField
            id="f-transactionCurrency"
            label={t("market:fields.transactionCurrency")}
            helpText={t("market:help.transactionCurrency")}
            required
            requiredLabel={t("market:required")}
            isolateLtr
            maxLength={3}
            value={values.transactionCurrency}
            error={fieldError("transactionCurrency")}
            onChange={(event) => set("transactionCurrency", event.target.value.toUpperCase())}
          />
        </div>
      </fieldset>

      <fieldset className={styles.fieldset}>
        <legend>{t("market:form.quantity")}</legend>
        <div className={styles.fieldGrid}>
          {decimal("quantityCap", true)}
          {decimal("minimumQuantity")}
          {decimal("quantityStep")}
          <TextField id="f-quantityUnit" label={t("market:fields.quantityUnit")} optionalLabel={t("market:optional")} maxLength={30} value={values.quantityUnit} onChange={(event) => set("quantityUnit", event.target.value)} />
        </div>
      </fieldset>

      <fieldset className={styles.fieldset}>
        <legend>{t("market:form.price")}</legend>
        <div className={styles.fieldGrid}>
          {decimal("basePrice")}
          {decimal("priceStep")}
          {values.mode === "auction" ? decimal("maxPriceStep") : null}
          <TextField id="f-priceUnit" label={t("market:fields.priceUnit")} optionalLabel={t("market:optional")} maxLength={30} value={values.priceUnit} onChange={(event) => set("priceUnit", event.target.value)} />
        </div>
        {/* The two weights are one decision (they must add up to 100), so they share a row. */}
        <div className={styles.fieldGrid}>
          {decimal("priceWeight")}
          {decimal("quantityWeight")}
        </div>
        <p className={styles.note}>{t("market:form.weightsNote")}</p>
      </fieldset>

      <fieldset className={styles.fieldset}>
        <legend>{t("market:form.allocation")}</legend>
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
            error={fieldError("maxWinnerCount")}
            onChange={(event) => set("maxWinnerCount", event.target.value)}
          />
        </div>
        <CheckboxField id="f-fullCompletion" label={t("market:fields.fullCompletionRequired")} checked={values.fullCompletionRequired} onChange={(checked) => set("fullCompletionRequired", checked)} />
        <CheckboxField id="f-extension" label={t("market:form.extensionLabel")} checked={values.automaticExtensionEnabled} onChange={(checked) => set("automaticExtensionEnabled", checked)} />
      </fieldset>

      <fieldset className={styles.fieldset}>
        <legend>{t("market:form.schedule")}</legend>
        <div className={styles.fieldGrid}>
          {time("startTime")}
          {time("endTime")}
          {time("withdrawalDeadline")}
        </div>
        <p className={styles.note}>{t("market:form.scheduleNote")}</p>
      </fieldset>

      <div className={styles.actions}>
        <Button type="submit" loading={saving}>{t(draft ? "market:actions.saveDraft" : "market:actions.createDraft")}</Button>
      </div>
    </form>
  );
}
