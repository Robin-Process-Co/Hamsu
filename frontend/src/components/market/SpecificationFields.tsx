import { useRouter } from "next/router";
import { useTranslation } from "next-i18next/pages";
import { TextAreaField, TextField } from "@/components/ui/TextField";
import { labelOf } from "@/lib/market/catalog";
import type { MarketDocument, SpecificationAttribute } from "@/lib/market/types";
import { Check, DayField, SelectField } from "./MarketFields";
import styles from "./market.module.css";

type Props = {
  /** Prefix of the input ids; also the group the values belong to. */
  idPrefix: string;
  attributes: SpecificationAttribute[];
  values: Record<string, unknown>;
  /** Problem code per attribute key, shown under its input. */
  problems: Record<string, string>;
  onChange: (key: string, value: unknown) => void;
  /** Clean documents that a document-reference attribute may point to. */
  documents?: MarketDocument[];
};

/**
 * Inputs for typed attributes of a category template (Decision D-146): one control per data
 * type, with the unit, help text and limits the template defines. Nothing here is hard-coded
 * per product.
 */
export function SpecificationFields({ idPrefix, attributes, values, problems, onChange, documents }: Props) {
  const { t } = useTranslation("market");
  const { locale = "fa" } = useRouter();
  const tag = (a: SpecificationAttribute) => t(a.required ? "market:required" : "market:optional");
  const help = (a: SpecificationAttribute) => {
    const parts = [locale === "fa" ? a.helpFa : a.helpEn];
    if (a.minValue !== null || a.maxValue !== null) {
      parts.push(t("market:spec.bounds", { min: a.minValue ?? "…", max: a.maxValue ?? "…" }));
    }
    return parts.filter(Boolean).join(" ") || undefined;
  };
  const error = (a: SpecificationAttribute) => {
    const code = problems[a.key];
    return code ? t(`market:problems.${code}`, { defaultValue: t("market:form.invalidValue") }) : undefined;
  };
  const withUnit = (a: SpecificationAttribute) => `${labelOf(a, locale)}${a.unitLabel ? ` (${a.unitLabel})` : ""}`;

  return (
    <div className={styles.fieldGrid}>
      {attributes.map((a) => {
        const id = `${idPrefix}-${a.key}`;
        const value = values[a.key];
        switch (a.dataType) {
          case "long_text":
            return (
              <div key={a.key} className={styles.fieldWide}>
                <TextAreaField
                  id={id}
                  label={withUnit(a)}
                  helpText={help(a)}
                  {...(a.required ? { required: true, requiredLabel: t("market:required") } : { optionalLabel: t("market:optional") })}
                  error={error(a)}
                  maxLength={a.maxLength ?? 4000}
                  value={typeof value === "string" ? value : ""}
                  onChange={(event) => onChange(a.key, event.target.value)}
                />
              </div>
            );
          case "numeric_range": {
            const range = (value && typeof value === "object" && !Array.isArray(value) ? value : {}) as { min?: string; max?: string };
            return (
              <fieldset key={a.key} className={styles.rangeField}>
                <legend>{withUnit(a)} <span className={styles.fieldTag}>{tag(a)}</span></legend>
                <div className={styles.rangeRow}>
                  <TextField id={`${id}-min`} label={t("market:spec.from")} inputMode="decimal" autoComplete="off" isolateLtr value={range.min ?? ""} onChange={(event) => onChange(a.key, { ...range, min: event.target.value })} />
                  <TextField id={`${id}-max`} label={t("market:spec.to")} inputMode="decimal" autoComplete="off" isolateLtr value={range.max ?? ""} onChange={(event) => onChange(a.key, { ...range, max: event.target.value })} />
                </div>
                {help(a) ? <small>{help(a)}</small> : null}
                {error(a) ? <p className={styles.fieldError} role="alert">{error(a)}</p> : null}
              </fieldset>
            );
          }
          case "single_select":
            return (
              <SelectField key={a.key} id={id} label={withUnit(a)} tag={tag(a)} help={help(a)} error={error(a)} placeholder={t("market:form.choose")} value={typeof value === "string" ? value : ""} onChange={(next) => onChange(a.key, next)} options={(a.options ?? []).map((o) => ({ value: o.value, label: labelOf(o, locale) }))} />
            );
          case "multi_select": {
            const chosen = Array.isArray(value) ? (value as string[]) : [];
            return (
              <fieldset key={a.key} className={`${styles.rangeField} ${styles.fieldWide}`}>
                <legend>{withUnit(a)} <span className={styles.fieldTag}>{tag(a)}</span></legend>
                <div className={styles.checkRow}>
                  {(a.options ?? []).map((o) => (
                    <Check key={o.value} id={`${id}-${o.value}`} label={labelOf(o, locale)} checked={chosen.includes(o.value)} onChange={(checked) => onChange(a.key, checked ? [...chosen, o.value] : chosen.filter((v) => v !== o.value))} />
                  ))}
                </div>
                {help(a) ? <small>{help(a)}</small> : null}
                {error(a) ? <p className={styles.fieldError} role="alert">{error(a)}</p> : null}
              </fieldset>
            );
          }
          case "boolean":
            return (
              <SelectField
                key={a.key}
                id={id}
                label={withUnit(a)}
                tag={tag(a)}
                help={help(a)}
                error={error(a)}
                placeholder={t("market:spec.notStated")}
                value={value === true ? "yes" : value === false ? "no" : ""}
                onChange={(next) => onChange(a.key, next === "" ? "" : next === "yes")}
                options={[{ value: "yes", label: t("market:yes") }, { value: "no", label: t("market:no") }]}
              />
            );
          case "date":
            return <DayField key={a.key} id={id} label={withUnit(a)} required={a.required} error={error(a)} value={typeof value === "string" ? value : ""} onChange={(iso) => onChange(a.key, iso)} />;
          case "document_reference": {
            const clean = (documents ?? []).filter((d) => d.kind === "opportunity" && d.scanStatus === "clean");
            return (
              <SelectField
                key={a.key}
                id={id}
                label={withUnit(a)}
                tag={tag(a)}
                help={clean.length === 0 ? t("market:spec.documentFirst") : help(a)}
                error={error(a)}
                placeholder={t("market:form.choose")}
                disabled={clean.length === 0}
                value={typeof value === "string" ? value : ""}
                onChange={(next) => onChange(a.key, next)}
                options={clean.map((d) => ({ value: d.documentId, label: d.title || d.filename || d.documentId }))}
              />
            );
          }
          default:
            return (
              <TextField
                key={a.key}
                id={id}
                label={withUnit(a)}
                helpText={help(a)}
                {...(a.required ? { required: true, requiredLabel: t("market:required") } : { optionalLabel: t("market:optional") })}
                inputMode={a.dataType === "short_text" ? undefined : a.dataType === "integer" ? "numeric" : "decimal"}
                isolateLtr={a.dataType !== "short_text"}
                autoComplete="off"
                maxLength={a.dataType === "short_text" ? a.maxLength ?? 200 : undefined}
                value={typeof value === "string" ? value : ""}
                error={error(a)}
                onChange={(event) => onChange(a.key, event.target.value)}
              />
            );
        }
      })}
    </div>
  );
}
