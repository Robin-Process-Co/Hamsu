import type { ReactNode } from "react";
import { Field } from "../ui/Field";
import fieldStyles from "../ui/Field.module.css";
import styles from "./marketplace.module.css";

/** Labelled native select in the Admin field style. */
export function SelectField(props: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly { value: string; label: string }[];
  hint?: string;
  disabled?: boolean;
}) {
  return (
    <Field label={props.label} htmlFor={props.id} hint={props.hint}>
      <select
        id={props.id}
        className={fieldStyles.control}
        value={props.value}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.target.value)}
      >
        {props.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

export function CheckField(props: { label: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  return (
    <label className={styles.check}>
      <input type="checkbox" checked={props.checked} disabled={props.disabled} onChange={(event) => props.onChange(event.target.checked)} />
      <span>{props.label}</span>
    </label>
  );
}

/** A set of codes chosen from a catalog list. An empty set means "every active entry". */
export function CodeChecks(props: {
  legend: string;
  hint?: string;
  entries: readonly { code: string; labelFa: string; active: boolean }[];
  value: readonly string[];
  onChange: (value: string[]) => void;
}) {
  return (
    <fieldset className={styles.checks}>
      <legend>{props.legend}</legend>
      {props.entries.map((entry) => (
        <CheckField
          key={entry.code}
          label={`${entry.labelFa}${entry.active ? "" : " (غیرفعال)"}`}
          checked={props.value.includes(entry.code)}
          onChange={(checked) =>
            props.onChange(checked ? [...props.value, entry.code] : props.value.filter((code) => code !== entry.code))
          }
        />
      ))}
      {props.hint ? <p className={`${styles.muted} ${styles.wide}`} style={{ flexBasis: "100%", margin: 0 }}>{props.hint}</p> : null}
    </fieldset>
  );
}

export function StatusTag(props: { tone?: "ok" | "warn" | "bad"; children: ReactNode }) {
  const tone = props.tone === "ok" ? styles.tagOk : props.tone === "warn" ? styles.tagWarn : props.tone === "bad" ? styles.tagBad : "";
  return <span className={`${styles.tag} ${tone}`}>{props.children}</span>;
}
